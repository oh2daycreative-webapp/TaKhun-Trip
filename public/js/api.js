"use strict";

(function createPublicApiClient(global) {
  const DEFAULT_TIMEOUT_MS = 12000;

  class PublicApiError extends Error {
    constructor(code, message = "API request failed.") {
      super(message);
      this.name = "PublicApiError";
      this.code = code;
    }
  }

  function apiBaseUrl() {
    let config = global.APP_CONFIG;
    try {
      if (typeof APP_CONFIG !== "undefined") config = APP_CONFIG;
    } catch (_error) { /* Use the window property when no global lexical binding exists. */ }
    return String(config?.API_URL || "").trim();
  }

  function buildUrl(action, params = {}) {
    const base = apiBaseUrl();
    if (!base) throw new PublicApiError("CONFIG_ERROR");
    let url;
    try {
      url = new URL(base, global.location?.href);
    } catch (_error) {
      throw new PublicApiError("CONFIG_ERROR");
    }
    url.searchParams.set("action", String(action || ""));
    Object.entries(params || {}).forEach(([key, value]) => {
      if (value === undefined || value === null || value === "") return;
      url.searchParams.set(String(key), String(value));
    });
    return url;
  }

  function validateEnvelope(result) {
    if (!result || Array.isArray(result) || typeof result !== "object" || typeof result.ok !== "boolean") {
      throw new PublicApiError("MALFORMED_RESPONSE");
    }
    if (result.ok && (result.data === undefined || result.data === null || typeof result.data !== "object")) {
      throw new PublicApiError("MALFORMED_RESPONSE");
    }
    if (!result.ok) {
      const serverCode = typeof result.error?.code === "string" && result.error.code ? result.error.code : "API_ERROR";
      throw new PublicApiError(serverCode);
    }
    return result.data;
  }

  async function requestJson(url, requestOptions = {}, timeoutMs = DEFAULT_TIMEOUT_MS, includeEnvelope = false) {
    const controller = typeof global.AbortController === "function" ? new global.AbortController() : null;
    const timeout = controller ? global.setTimeout(() => controller.abort(), timeoutMs) : null;
    let response;
    try {
      const fetchOptions = { ...requestOptions };
      if (controller) fetchOptions.signal = controller.signal;
      response = await global.fetch(url.toString(), fetchOptions);
    } catch (error) {
      if (error?.name === "AbortError") throw new PublicApiError("TIMEOUT");
      throw new PublicApiError("NETWORK_ERROR");
    } finally {
      if (timeout !== null) global.clearTimeout(timeout);
    }
    if (!response?.ok) throw new PublicApiError("HTTP_ERROR");
    let result;
    try {
      result = await response.json();
    } catch (_error) {
      throw new PublicApiError("MALFORMED_RESPONSE");
    }
    const data = validateEnvelope(result);
    return includeEnvelope ? result : data;
  }

  async function get(action, params = {}, options = {}) {
    const base = apiBaseUrl();
    if (!base) {
      if (typeof options.mock !== "function") throw new PublicApiError("CONFIG_ERROR");
      return options.mock(params);
    }
    const url = buildUrl(action, params);
    return requestJson(url, {}, Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS, options.includeEnvelope === true);
  }

  async function post(action, payload = {}, options = {}) {
    const base = apiBaseUrl();
    if (!base) {
      if (typeof options.mock !== "function") throw new PublicApiError("CONFIG_ERROR");
      return options.mock(payload);
    }
    let url;
    try { url = new URL(base, global.location?.href); }
    catch (_error) { throw new PublicApiError("CONFIG_ERROR"); }
    return requestJson(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: String(action || ""), payload })
    }, Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS);
  }

  function getSettings(options = {}) {
    return get("getSettings", {}, options);
  }

  function getHomeData(params = {}, options = {}) {
    const lang = params?.lang === "en" ? "en" : "th";
    return get("getHomeData", { lang }, { ...options, includeEnvelope: true });
  }

  function getCategories(params = {}, options = {}) {
    const allowed = {};
    for (const key of ["type", "lang"]) {
      if (params?.[key] !== undefined) allowed[key] = params[key];
    }
    return get("getCategories", allowed, options);
  }

  function getRoutes(params = {}, options = {}) {
    return get("getRoutes", params, options);
  }

  function getRouteDetail(routeId, params = {}, options = {}) {
    return get("getRouteDetail", { ...params, route_id: routeId }, options);
  }

  function getPlaces(params = {}, options = {}) {
    const allowed = { lang: params?.lang === "en" ? "en" : "th" };
    for (const key of ["district", "category", "route_group", "keyword", "featured", "main_route", "page", "page_size"]) {
      if (params?.[key] !== undefined) allowed[key] = params[key];
    }
    return get("getPlaces", allowed, options);
  }

  function getPlaceDetail(placeId, params = {}, options = {}) {
    return get("getPlaceDetail", { ...params, place_id: placeId }, options);
  }

  function getTripTemplates(params = {}, options = {}) {
    return get("getTripTemplates", params, options);
  }

  function getProducts(params = {}, options = {}) {
    return get("getProducts", params, options);
  }

  function getProductDetail(productId, params = {}, options = {}) {
    return get("getProductDetail", { ...params, product_id: productId }, options);
  }

  function getEvents(params = {}, options = {}) {
    return get("getEvents", params, options);
  }

  function getEventDetail(eventId, params = {}, options = {}) {
    return get("getEventDetail", { ...params, event_id: eventId }, options);
  }

  function getGallery(params = {}, options = {}) {
    const allowed = {};
    for (const key of ["category", "media_type", "related_place_id", "lang"]) {
      if (params?.[key] !== undefined) allowed[key] = params[key];
    }
    return get("getGallery", allowed, options);
  }

  // Uploaded place photos (task 13): without a place id the published covers of every place, with one the cover and
  // gallery of that place. The page never waits on it (media.js upgrades images when it answers),
  // so the limit is long: a cold Apps Script can take more than 4 s, and giving up then left the placeholder up.
  const UPLOADS_TIMEOUT_MS = 15000;
  function getPlaceUploads(placeId, options = {}) {
    const params = placeId ? { place_id: placeId } : {};
    return get("getPlaceUploads", params, { ...options, timeoutMs: UPLOADS_TIMEOUT_MS });
  }

  // Uploaded route photos (phase 2a task 9): the same two modes as getPlaceUploads, for routes.
  function getRouteUploads(routeId, options = {}) {
    const params = routeId ? { route_id: routeId } : {};
    return get("getRouteUploads", params, { ...options, timeoutMs: UPLOADS_TIMEOUT_MS });
  }

  // Uploaded product photos (D36): the same two modes, for products.
  function getProductUploads(productId, options = {}) {
    const params = productId ? { product_id: productId } : {};
    return get("getProductUploads", params, { ...options, timeoutMs: UPLOADS_TIMEOUT_MS });
  }

  // Uploaded event photos (D37): the same two modes, for events.
  function getEventUploads(eventId, options = {}) {
    const params = eventId ? { event_id: eventId } : {};
    return get("getEventUploads", params, { ...options, timeoutMs: UPLOADS_TIMEOUT_MS });
  }

  // Uploaded gallery photos (D38): { covers: { <media_id>: photo } }.
  function getGalleryUploads(mediaId, options = {}) {
    const params = mediaId ? { media_id: mediaId } : {};
    return get("getGalleryUploads", params, { ...options, timeoutMs: UPLOADS_TIMEOUT_MS });
  }

  // Hero photo and logo set in Admin > Settings (D35): { hero, logo }, null = the site's own picture.
  function getSiteImages(options = {}) {
    return get("getSiteImages", {}, options);
  }

  function getReviews(placeId, params = {}, options = {}) {
    const allowed = { place_id: placeId };
    for (const key of ["page", "page_size"]) if (params?.[key] !== undefined) allowed[key] = params[key];
    return get("getReviews", allowed, options);
  }

  function searchAll(params = {}, options = {}) {
    const allowed = { lang: params?.lang === "en" ? "en" : "th" };
    if (params?.keyword !== undefined) allowed.keyword = params.keyword;
    return get("searchAll", allowed, options);
  }

  function submitReview(payload = {}, options = {}) {
    const allowed = {};
    for (const key of ["place_id", "reviewer_name", "is_anonymous", "rating", "comment"]) {
      if (payload?.[key] !== undefined) allowed[key] = payload[key];
    }
    return post("submitReview", allowed, options);
  }

  global.TakhunApi = Object.freeze({
    get,
    post,
    getSettings,
    getHomeData,
    getCategories,
    getRoutes,
    getRouteDetail,
    getPlaces,
    getPlaceDetail,
    getTripTemplates,
    getProducts,
    getProductDetail,
    getEvents,
    getEventDetail,
    getGallery,
    getPlaceUploads,
    getRouteUploads,
    getProductUploads,
    getEventUploads,
    getGalleryUploads,
    getSiteImages,
    getReviews,
    searchAll,
    submitReview,
    buildUrl,
    validateEnvelope,
    PublicApiError
  });
})(window);
