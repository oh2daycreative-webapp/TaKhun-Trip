"use strict";

(function createAdminApiClient(global) {
  const CONTENT_TYPE = "text/plain;charset=utf-8";
  // Apps Script round trips include the /exec redirect and script-lock waits; a committed create was measured
  // at 11.6 s server time alone, so writes and session calls receive longer client budgets than reads.
  // A timeout still maps to TIMEOUT after exactly one fetch, which callers treat as "cannot confirm".
  const READ_TIMEOUT_MS = 12000;
  const SESSION_TIMEOUT_MS = 30000;
  const MUTATION_TIMEOUT_MS = 45000;
  // A near-limit photo took 20.5 s on home Wi-Fi (task 10); phones on mobile data need more room. A timeout is
  // reported as TIMEOUT ("ไม่แน่ใจผล") and the upload is never sent again automatically.
  const UPLOAD_TIMEOUT_MS = 90000;
  const SESSION_ACTIONS = Object.freeze(["adminLogin", "adminValidateSession", "adminLogout"]);
  const SAFE_MESSAGE = "Admin API request failed.";
  const BACKEND_ERROR_CODES = Object.freeze([
    "VALIDATION_ERROR",
    "UNAUTHORIZED",
    "RATE_LIMITED",
    "SERVER_ERROR",
    "FORBIDDEN",
    "NOT_FOUND",
    "CONFLICT",
    "CONTENT_LOCK"
    ,"WRITE_REJECTED"
    ,"SETTINGS_SCHEMA",
    "OUTCOME_UNKNOWN"
  ]);
  const ADMIN_ROLES = Object.freeze(["super_admin", "editor", "reviewer", "viewer"]);
  const ADMIN_ID_PATTERN = /^ADM-[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,63}$/;
  const TOKEN_PATTERN = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
  const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
  const PLACE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
  const MEDIA_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const PLACE_STATUSES = Object.freeze(["draft", "published", "archived"]);
  const DISPLAY_STATES = Object.freeze(["draft", "published", "published_with_draft", "archived"]);
  const PLACE_CATEGORIES = Object.freeze([
    "main_point", "community_tourism", "nature", "viewpoint", "lake", "activity", "food_cafe",
    "accommodation", "temple_culture", "product_shop", "waterfall", "cave", "service"
  ]);
  const CONTENT_KEYS = Object.freeze([
    "name_th", "name_en", "slug", "district", "province", "route_group", "category", "sub_category",
    "short_description_th", "short_description_en", "description_th", "description_en", "activities_th", "activities_en",
    "highlight_th", "highlight_en", "address_th", "address_en", "facilities_th", "facilities_en", "phone", "line_url",
    "facebook_url", "website_url", "google_maps_url", "latitude", "longitude", "coordinate_status", "open_time_th",
    "open_time_en", "fee_th", "fee_en", "tags", "recommended_duration", "best_time_th", "best_time_en",
    "nearby_place_ids", "is_featured", "is_main_route_point", "sort_order", "gallery_media_ids"
  ]);
  const TEXT_LIST_KEYS = Object.freeze(["tags", "nearby_place_ids"]);
  const URL_KEYS = Object.freeze(["line_url", "facebook_url", "website_url", "google_maps_url"]);
  const DEPENDENCY_GROUP_KEYS = Object.freeze([
    "routes", "nearby_places", "products", "events", "gallery", "trip_templates", "reviews"
  ]);
  const REVIEW_STATUSES = Object.freeze(["pending", "approved", "hidden", "deleted"]);
  const REVIEW_ACTIONS = Object.freeze(["adminGetReviews", "adminGetReviewDetail", "approveReview", "hideReview", "replyReview", "clearReviewReply", "deleteReview"]);
  const SETTINGS_KEYS = Object.freeze(["site_name","site_slogan_th","site_slogan_en","default_language","main_email","main_phone","facebook_url","line_url","logo_url","hero_image_url","reviews_enabled","events_enabled"]);

  class AdminApiError extends Error {
    constructor(code) {
      super(SAFE_MESSAGE);
      this.name = "AdminApiError";
      this.code = code;
      if (Object.prototype.hasOwnProperty.call(this, "stack")) delete this.stack;
    }
  }

  function safeError(code) {
    return new AdminApiError(code);
  }

  function exactKeys(value, expected) {
    if (!value || Array.isArray(value) || typeof value !== "object") return false;
    const actual = Object.keys(value).sort();
    const wanted = expected.slice().sort();
    return actual.length === wanted.length && actual.every((key, index) => key === wanted[index]);
  }

  function apiEndpoint() {
    let config = global.APP_CONFIG;
    try {
      if (typeof APP_CONFIG !== "undefined") config = APP_CONFIG;
    } catch (_configError) { /* Use the window property when no lexical binding exists. */ }
    const configured = String(config && config.API_URL || "").trim();
    if (!configured) throw safeError("CONFIG_ERROR");
    try {
      const endpoint = new URL(configured);
      if (endpoint.protocol !== "https:" && endpoint.protocol !== "http:") throw new Error("unsupported");
      if (endpoint.username || endpoint.password) throw new Error("credentials");
      return endpoint.toString();
    } catch (_urlError) {
      throw safeError("CONFIG_ERROR");
    }
  }

  function validTimestamp(value) {
    if (typeof value !== "string" || !TIMESTAMP_PATTERN.test(value)) return false;
    try {
      return new Date(value).toISOString() === value;
    } catch (_dateError) {
      return false;
    }
  }

  function validUnicodeLength(value, minimum, maximum) {
    if (typeof value !== "string" || value.length > maximum * 2 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) return false;
    let count = 0;
    for (let index = 0; index < value.length; index += 1) {
      const unit = value.charCodeAt(index);
      if (unit >= 0xD800 && unit <= 0xDBFF) {
        if (index + 1 >= value.length) return false;
        const next = value.charCodeAt(index + 1);
        if (next < 0xDC00 || next > 0xDFFF) return false;
        index += 1;
      } else if (unit >= 0xDC00 && unit <= 0xDFFF) {
        return false;
      }
      count += 1;
      if (count > maximum) return false;
    }
    return count >= minimum;
  }

  function validPlaceText(value, minimum, maximum) {
    return typeof value === "string" && value.length <= maximum && validUnicodeLength(value, minimum, maximum);
  }

  function safeAdmin(value) {
    if (!exactKeys(value, ["admin_id", "username", "display_name", "role"])) return null;
    if (typeof value.admin_id !== "string" || !ADMIN_ID_PATTERN.test(value.admin_id)) return null;
    if (typeof value.username !== "string" || !USERNAME_PATTERN.test(value.username)) return null;
    if (!validUnicodeLength(value.display_name, 1, 100)) return null;
    if (!ADMIN_ROLES.includes(value.role)) return null;
    return {
      admin_id: value.admin_id,
      username: value.username,
      display_name: value.display_name,
      role: value.role
    };
  }

  function validationError() {
    throw safeError("VALIDATION_ERROR");
  }

  function requireToken(token) {
    if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) validationError();
    return token;
  }

  function requestObject(value, allowed, required, allowMissing) {
    const source = (value === undefined || value === null) && allowMissing ? {} : value;
    if (!source || Array.isArray(source) || typeof source !== "object") validationError();
    const keys = Object.keys(source);
    if (keys.some((key) => !allowed.includes(key)) || required.some((key) => !keys.includes(key))) validationError();
    return source;
  }

  function validPlaceId(value) {
    return typeof value === "string" && value === value.trim() && PLACE_ID_PATTERN.test(value);
  }

  function requestInteger(value, maximum) {
    if ((typeof value !== "number" && typeof value !== "string") || !/^[1-9]\d*$/.test(String(value))) validationError();
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || (maximum !== null && parsed > maximum)) validationError();
    return value;
  }

  function safeRequestText(value, maximum) {
    if (!validPlaceText(value, 0, maximum) || value !== value.trim() && maximum <= 200) validationError();
    return value;
  }

  function validUrl(value) {
    if (value === "") return true;
    if (typeof value !== "string" || value !== value.trim() || value.length > 2048 ||
        /[\u0000-\u0020\u007F\\<>"']/.test(value)) return false;
    const parts = /^(https?):\/\/([^/?#]+)([/?#].*)?$/i.exec(value);
    if (!parts || parts[2].includes("@")) return false;
    const authority = /^([^:]+)(?::([0-9]{1,5}))?$/.exec(parts[2]);
    if (!authority) return false;
    const host = authority[1];
    const port = authority[2] || "";
    const label = "[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?";
    if (host.length > 253 || !(new RegExp(`^${label}(?:\\.${label})*$`)).test(host)) return false;
    return !port || Number(port) >= 1 && Number(port) <= 65535;
  }

  function validRequestList(value, identifiers) {
    if (!Array.isArray(value) || value.length > 100) return false;
    const seen = Object.create(null);
    return value.every((item) => {
      if (typeof item !== "string" || item !== item.trim() || !item || item.length > 200 || item.includes("|") ||
          /[\u0000-\u001F\u007F]/.test(item) ||
          (identifiers && !validPlaceId(item)) || Object.prototype.hasOwnProperty.call(seen, item)) return false;
      seen[item] = true;
      return true;
    });
  }

  function validContent(value, responseMode) {
    if (!exactKeys(value, CONTENT_KEYS)) return false;
    for (const key of CONTENT_KEYS) {
      const field = value[key];
      if (key === "tags") {
        if (!validRequestList(field, false)) return false;
      } else if (key === "nearby_place_ids") {
        if (!validRequestList(field, true)) return false;
      } else if (key === "gallery_media_ids") {
        if (responseMode) {
          if (!Array.isArray(field) || field.length > 50 || field.some((id) => typeof id !== "string" || !MEDIA_ID_PATTERN.test(id)) ||
              new Set(field).size !== field.length) return false;
        } else if (field !== "" && (!Array.isArray(field) || field.length < 1 || field.length > 50 ||
          field.some((id) => typeof id !== "string" || !MEDIA_ID_PATTERN.test(id)) || new Set(field).size !== field.length)) return false;
      } else if (key === "is_featured" || key === "is_main_route_point") {
        if (typeof field !== "boolean") return false;
      } else if (key === "latitude" || key === "longitude") {
        if (field !== "" && (typeof field !== "number" || !Number.isFinite(field))) return false;
      } else if (key === "sort_order") {
        if (field !== "" && (typeof field !== "number" || !Number.isSafeInteger(field) || field < 0)) return false;
      } else if (URL_KEYS.includes(key)) {
        if (!validUrl(field)) return false;
      } else if (!validPlaceText(field, 0, 20000)) return false;
    }
    if ((value.latitude === "") !== (value.longitude === "")) return false;
    if (value.latitude !== "" && (value.latitude < -90 || value.latitude > 90 || value.longitude < -180 || value.longitude > 180)) return false;
    if (value.category && !PLACE_CATEGORIES.includes(value.category)) return false;
    if (value.district && !["ban_ta_khun", "khiri_rat_nikhom", "phanom"].includes(value.district)) return false;
    if (value.route_group && !["main_point_1", "main_point_2", "main_point_3", "main_point_4", "nearby_khiri_rat_nikhom", "nearby_phanom"].includes(value.route_group)) return false;
    if (value.coordinate_status && !["verified", "pending_verify", "needs_survey", "no_coordinate", "approximate"].includes(value.coordinate_status)) return false;
    if (value.slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.slug)) return false;
    return true;
  }

  function listPayload(payload) {
    const source = requestObject(payload, ["keyword", "category", "status", "page", "page_size"], [], true);
    const result = {};
    if (Object.prototype.hasOwnProperty.call(source, "keyword")) result.keyword = safeRequestText(source.keyword, 200);
    if (Object.prototype.hasOwnProperty.call(source, "category")) {
      if (typeof source.category !== "string" || source.category && !PLACE_CATEGORIES.includes(source.category)) validationError();
      result.category = source.category;
    }
    if (Object.prototype.hasOwnProperty.call(source, "status")) {
      if (typeof source.status !== "string" || source.status && source.status !== "all" && !PLACE_STATUSES.includes(source.status)) validationError();
      result.status = source.status;
    }
    if (Object.prototype.hasOwnProperty.call(source, "page")) result.page = requestInteger(source.page, null);
    if (Object.prototype.hasOwnProperty.call(source, "page_size")) result.page_size = requestInteger(source.page_size, 100);
    return result;
  }

  function detailPayload(payload) {
    const source = requestObject(payload, ["place_id", "view"], ["place_id", "view"], false);
    if (!validPlaceId(source.place_id) || (source.view !== "working" && source.view !== "published")) validationError();
    return { place_id: source.place_id, view: source.view };
  }

  function mediaPayload(payload) {
    const source = requestObject(payload, ["place_id", "keyword", "role", "page", "page_size"], ["place_id"], false);
    if (!validPlaceId(source.place_id)) validationError();
    const result = { place_id: source.place_id };
    if (Object.prototype.hasOwnProperty.call(source, "keyword")) result.keyword = safeRequestText(source.keyword, 200);
    if (Object.prototype.hasOwnProperty.call(source, "role")) {
      if (!["all", "cover", "gallery"].includes(source.role)) validationError();
      result.role = source.role;
    }
    if (Object.prototype.hasOwnProperty.call(source, "page")) result.page = requestInteger(source.page, null);
    if (Object.prototype.hasOwnProperty.call(source, "page_size")) result.page_size = requestInteger(source.page_size, 100);
    return result;
  }

  function idPayload(payload) {
    const source = requestObject(payload, ["place_id"], ["place_id"], false);
    if (!validPlaceId(source.place_id)) validationError();
    return { place_id: source.place_id };
  }

  function contentPayload(payload, save) {
    const allowed = save ? ["place_id", "expected_version", "content"] : ["content"];
    const source = requestObject(payload, allowed, allowed, false);
    if (!validContent(source.content, false)) validationError();
    if (!save) return { content: source.content };
    if (!validPlaceId(source.place_id) || typeof source.expected_version !== "number" ||
        !Number.isSafeInteger(source.expected_version) || source.expected_version < 1) validationError();
    return { place_id: source.place_id, expected_version: source.expected_version, content: source.content };
  }

  function versionPayload(payload, archive) {
    const keys = archive ? ["place_id", "expected_version", "confirmed"] : ["place_id", "expected_version"];
    const source = requestObject(payload, keys, keys, false);
    if (!validPlaceId(source.place_id) || typeof source.expected_version !== "number" ||
        !Number.isSafeInteger(source.expected_version) || source.expected_version < 1 || (archive && source.confirmed !== true)) {
      validationError();
    }
    const result = { place_id: source.place_id, expected_version: source.expected_version };
    if (archive) result.confirmed = true;
    return result;
  }

  function placeholderMediaPath(value) {
    return typeof value === "string" && /^assets\/media\/placeholders\/(?:hero|cover|product|gallery)\.svg$/.test(value);
  }

  function generatedMediaPath(value) {
    return typeof value === "string" && /^assets\/media\/generated\/[a-z0-9/_-]+\.webp$/i.test(value);
  }

  function safeMediaItem(value, placeId, expectedRole) {
    if (!exactKeys(value, ["media_id", "entity_type", "entity_id", "role", "alt_th", "alt_en", "fallback", "outputs"]) ||
        typeof value.media_id !== "string" || !MEDIA_ID_PATTERN.test(value.media_id) || value.entity_type !== "place" ||
        !validPlaceId(value.entity_id) || (placeId && value.entity_id !== placeId) || !["cover", "gallery"].includes(value.role) ||
        (expectedRole && value.role !== expectedRole) ||
        value.role === "cover" && value.media_id !== `place-${value.entity_id.toLowerCase()}-cover` ||
        !validPlaceText(value.alt_th, 0, 500) || !validPlaceText(value.alt_en, 0, 500) || !placeholderMediaPath(value.fallback) ||
        !Array.isArray(value.outputs) || !value.outputs.length || value.outputs.length > 20) return null;
    const outputs = value.outputs.map((output) => {
      if (!exactKeys(output, ["width", "height", "path"]) || !Number.isSafeInteger(output.width) || output.width < 1 ||
          !Number.isSafeInteger(output.height) || output.height < 1 || !generatedMediaPath(output.path)) return null;
      return { width: output.width, height: output.height, path: output.path };
    });
    if (outputs.some((output) => !output)) return null;
    return {
      media_id: value.media_id, entity_type: value.entity_type, entity_id: value.entity_id, role: value.role,
      alt_th: value.alt_th, alt_en: value.alt_en, fallback: value.fallback, outputs
    };
  }

  function validPagination(data) {
    return Number.isSafeInteger(data.page) && data.page >= 1 && Number.isSafeInteger(data.page_size) && data.page_size >= 1 &&
      data.page_size <= 100 && Number.isSafeInteger(data.total) && data.total >= 0 && Number.isSafeInteger(data.total_pages) &&
      data.total_pages === (data.total ? Math.ceil(data.total / data.page_size) : 0) && data.items.length <= data.page_size;
  }

  function safeList(data) {
    if (!exactKeys(data, ["items", "page", "page_size", "total", "total_pages"]) || !Array.isArray(data.items) || !validPagination(data)) return null;
    const items = data.items.map((item) => {
      if (!exactKeys(item, ["place_id", "name_th", "name_en", "category", "area_summary", "status", "has_active_draft", "display_state", "cover", "created_at", "updated_at"]) ||
          !validPlaceId(item.place_id) || !validPlaceText(item.name_th, 0, 20000) || !validPlaceText(item.name_en, 0, 20000) ||
          typeof item.category !== "string" || item.category && !PLACE_CATEGORIES.includes(item.category) ||
          !exactKeys(item.area_summary, ["district", "province"]) || !validPlaceText(item.area_summary.district, 0, 20000) ||
          !validPlaceText(item.area_summary.province, 0, 20000) || !PLACE_STATUSES.includes(item.status) ||
          typeof item.has_active_draft !== "boolean" || item.status === "draft" && !item.has_active_draft ||
          !DISPLAY_STATES.includes(item.display_state) ||
          item.display_state !== (item.status === "published" && item.has_active_draft ? "published_with_draft" : item.status) ||
          !validTimestamp(item.created_at) || !validTimestamp(item.updated_at)) return null;
      const cover = item.cover === null ? null : safeMediaItem(item.cover, item.place_id, "cover");
      if (item.cover !== null && !cover) return null;
      return { ...item, area_summary: { ...item.area_summary }, cover };
    });
    return items.some((item) => !item) ? null : { items, page: data.page, page_size: data.page_size, total: data.total, total_pages: data.total_pages };
  }

  function safeDetail(data) {
    const keys = ["place_id", "status", "has_active_draft", "display_state", "entity_version", "working_version", "published_version", "content", "media", "capabilities", "created_at", "updated_at"];
    if (!exactKeys(data, keys) || !validPlaceId(data.place_id) || !PLACE_STATUSES.includes(data.status) ||
        typeof data.has_active_draft !== "boolean" || data.status === "draft" && !data.has_active_draft ||
        data.status === "published" && data.published_version === null ||
        data.display_state !== (data.status === "published" && data.has_active_draft ? "published_with_draft" : data.status) ||
        !Number.isSafeInteger(data.entity_version) || data.entity_version < 1 || !Number.isSafeInteger(data.working_version) || data.working_version < 1 ||
        data.working_version !== data.entity_version || (data.published_version !== null && (!Number.isSafeInteger(data.published_version) || data.published_version < 1 || data.published_version > data.entity_version)) ||
        !validContent(data.content, true) || !exactKeys(data.media, ["cover", "gallery"]) || !Array.isArray(data.media.gallery) || data.media.gallery.length > 50 ||
        !exactKeys(data.capabilities, ["can_write", "can_publish", "can_unpublish", "can_archive", "can_restore", "can_view_working", "can_view_published"]) ||
        Object.values(data.capabilities).some((value) => typeof value !== "boolean") || !validTimestamp(data.created_at) || !validTimestamp(data.updated_at)) return null;
    const canWrite = data.capabilities.can_write;
    if (data.capabilities.can_publish !== (canWrite && data.has_active_draft && data.status !== "archived") ||
        data.capabilities.can_unpublish !== (canWrite && data.status === "published") ||
        data.capabilities.can_archive !== (canWrite && data.status !== "archived") ||
        data.capabilities.can_restore !== (canWrite && data.status === "archived") ||
        data.capabilities.can_view_working !== true || data.capabilities.can_view_published !== (data.published_version !== null)) return null;
    const cover = data.media.cover === null ? null : safeMediaItem(data.media.cover, data.place_id, "cover");
    const gallery = data.media.gallery.map((item) => safeMediaItem(item, data.place_id, "gallery"));
    if ((data.media.cover !== null && !cover) || gallery.some((item) => !item)) return null;
    return { ...data, content: { ...data.content }, media: { cover, gallery }, capabilities: { ...data.capabilities } };
  }

  function safeMediaList(data, placeId, role) {
    if (!exactKeys(data, ["items", "page", "page_size", "total", "total_pages"]) || !Array.isArray(data.items) || !validPagination(data)) return null;
    const expectedRole = role === "cover" || role === "gallery" ? role : null;
    const items = data.items.map((item) => safeMediaItem(item, placeId, expectedRole));
    return items.some((item) => !item) ? null : { items, page: data.page, page_size: data.page_size, total: data.total, total_pages: data.total_pages };
  }

  function safeDependencyGroups(source) {
    if (!exactKeys(source, DEPENDENCY_GROUP_KEYS)) return null;
    const groups = {};
    for (const key of DEPENDENCY_GROUP_KEYS) {
      if (!Array.isArray(source[key]) || source[key].length > 10000) return null;
      let prior = "";
      groups[key] = source[key].map((item) => {
        if (!exactKeys(item, ["entity_id", "label"]) || !validPlaceId(item.entity_id) ||
            !validPlaceText(item.label, 1, 20000) || item.label !== item.label.trim() || item.entity_id <= prior) return null;
        prior = item.entity_id;
        return { entity_id: item.entity_id, label: item.label };
      });
      if (groups[key].some((item) => !item)) return null;
    }
    return groups;
  }

  function safeDependencies(data) {
    if (!exactKeys(data, ["place_id", "checked_at", "groups"]) || !validPlaceId(data.place_id) || !validTimestamp(data.checked_at)) return null;
    const groups = safeDependencyGroups(data.groups);
    if (!groups) return null;
    return { place_id: data.place_id, checked_at: data.checked_at, groups };
  }

  function safeWrite(data, action) {
    const keys = ["place_id", "status", "entity_version", "working_version", "published_version", "has_active_draft", "created_at", "updated_at"];
    if (!exactKeys(data, keys) || !validPlaceId(data.place_id) || !PLACE_STATUSES.includes(data.status) ||
        !Number.isSafeInteger(data.entity_version) || data.entity_version < 1 || data.working_version !== data.entity_version ||
        (data.published_version !== null && (!Number.isSafeInteger(data.published_version) || data.published_version < 1 || data.published_version > data.entity_version)) ||
        typeof data.has_active_draft !== "boolean" || !validTimestamp(data.created_at) || !validTimestamp(data.updated_at)) return null;
    const expected = {
      adminCreatePlace: ["draft", true], adminPublishPlace: ["published", false], adminUnpublishPlace: ["draft", true],
      adminArchivePlace: ["archived", null], adminRestorePlace: ["draft", true]
    }[action];
    if (expected && (data.status !== expected[0] || expected[1] !== null && data.has_active_draft !== expected[1])) return null;
    if (action === "adminCreatePlace" && (data.entity_version !== 1 || data.published_version !== null) ||
        action === "adminSavePlaceDraft" && ((!data.has_active_draft || data.status !== "draft" && data.status !== "published") ||
          data.status === "published" && (data.published_version === null || data.published_version >= data.entity_version)) ||
        action === "adminPublishPlace" && data.published_version === null ||
        action === "adminUnpublishPlace" && (data.published_version === null || data.published_version >= data.entity_version)) return null;
    return { ...data };
  }

  function safeArchiveWrite(data) {
    const writeKeys = ["place_id", "status", "entity_version", "working_version", "published_version", "has_active_draft", "created_at", "updated_at"];
    if (!exactKeys(data, [...writeKeys, "dependencies"])) return null;
    const write = safeWrite(Object.fromEntries(writeKeys.map((key) => [key, data[key]])), "adminArchivePlace");
    const dependencies = safeDependencyGroups(data.dependencies);
    return write && dependencies ? { ...write, dependencies } : null;
  }

  function safeDashboard(data) {
    const countKeys = ["total_places", "total_routes", "total_products", "total_events", "pending_reviews", "total_gallery"];
    if (!exactKeys(data, [...countKeys, "warnings"]) || !Array.isArray(data.warnings)) return null;
    if (countKeys.some((key) => !Number.isSafeInteger(data[key]) || data[key] < 0)) return null;
    const domains = ["places", "routes", "products", "events", "reviews", "gallery"];
    let prior = -1;
    const warnings = [];
    for (const warning of data.warnings) {
      if (!exactKeys(warning, ["domain", "code", "skipped_count"]) || warning.code !== "SKIPPED_INVALID_OR_DUPLICATE_ROWS" ||
          !Number.isSafeInteger(warning.skipped_count) || warning.skipped_count < 1) return null;
      const position = domains.indexOf(warning.domain);
      if (position <= prior) return null;
      prior = position;
      warnings.push({ domain:warning.domain, code:warning.code, skipped_count:warning.skipped_count });
    }
    return Object.fromEntries(countKeys.map((key) => [key, data[key]]).concat([["warnings", warnings]]));
  }

  function validateSuccess(body, data) {
    const action = body.action;
    if (action === "adminGetSettings" || action === "updateSettings") {
      const settings = safeSettings(data && data.settings, false);
      const expected = action === "adminGetSettings" ? ["settings", "revision"] : ["settings", "revision", "changed", "audit_status"];
      if (!exactKeys(data, expected) || !settings || !validRevision(data.revision)) throw safeError("MALFORMED_RESPONSE");
      if (action === "updateSettings" && (typeof data.changed !== "boolean" || data.changed && !["recorded","unconfirmed"].includes(data.audit_status) || !data.changed && data.audit_status !== "not_applicable")) throw safeError("MALFORMED_RESPONSE");
      return action === "adminGetSettings" ? { settings, revision:data.revision } : { settings, revision:data.revision, changed:data.changed, audit_status:data.audit_status };
    }
    if (action === "adminGetDashboard") {
      const dashboard = safeDashboard(data);
      if (!dashboard) throw safeError("MALFORMED_RESPONSE");
      return dashboard;
    }
    if (REVIEW_ACTIONS.includes(action)) {
      const reviewed = safeReviewResponse(data, body);
      if (!reviewed) throw safeError("MALFORMED_RESPONSE");
      return reviewed;
    }
    const domain = contentDomain(action);
    if (domain) {
      const validated = domain === ROUTE_DOMAIN ? safeRouteResponse(data, body) : domain === GALLERY_DOMAIN ? safeGalleryResponse(data, body) : safeContentResponse(data, body, domain);
      if (!validated) throw safeError("MALFORMED_RESPONSE");
      return validated;
    }
    if (action === "adminLogin") {
      if (!exactKeys(data, ["admin", "token", "expires_at"])) throw safeError("MALFORMED_RESPONSE");
      const admin = safeAdmin(data.admin);
      if (!admin || typeof data.token !== "string" || !TOKEN_PATTERN.test(data.token) || !validTimestamp(data.expires_at)) {
        throw safeError("MALFORMED_RESPONSE");
      }
      return { admin, token: data.token, expires_at: data.expires_at };
    }
    if (action === "adminValidateSession") {
      if (!exactKeys(data, ["admin", "expires_at"])) throw safeError("MALFORMED_RESPONSE");
      const admin = safeAdmin(data.admin);
      if (!admin || !validTimestamp(data.expires_at)) throw safeError("MALFORMED_RESPONSE");
      return { admin, expires_at: data.expires_at };
    }
    if (action === "adminLogout" && exactKeys(data, [])) return {};
    if (UPLOAD_ACTIONS.includes(action)) {
      const uploads = safeUploadResponse(action, data, body.payload);
      if (!uploads) throw safeError("MALFORMED_RESPONSE");
      return uploads;
    }
    let validated = null;
    if (action === "adminGetPlaces") validated = safeList(data);
    else if (action === "adminGetPlaceDetail") validated = safeDetail(data);
    else if (action === "adminGetPlaceMediaOptions") validated = safeMediaList(data, body.payload.place_id, body.payload.role);
    else if (action === "adminGetGalleryMediaOptions") validated = safeGalleryMediaList(data);
    else if (action === "adminInspectPlaceDependencies") validated = safeDependencies(data);
    else if (action === "adminArchivePlace") validated = safeArchiveWrite(data);
    else if (["adminCreatePlace", "adminSavePlaceDraft", "adminPublishPlace", "adminUnpublishPlace", "adminRestorePlace"].includes(action)) {
      validated = safeWrite(data, action);
    }
    if (validated) return validated;
    throw safeError("MALFORMED_RESPONSE");
  }

  function parseEnvelope(body, rawText) {
    let result;
    try {
      result = JSON.parse(rawText);
    } catch (_parseError) {
      throw safeError("MALFORMED_RESPONSE");
    }
    if (!result || Array.isArray(result) || typeof result !== "object" || typeof result.ok !== "boolean") {
      throw safeError("MALFORMED_RESPONSE");
    }
    if (result.ok && UPLOAD_ACTIONS.includes(body.action)) {
      // MediaUploadService answers {ok, data} without "message" (seen live on staging, task 11); accept both shapes.
      if (!(exactKeys(result, ["ok", "data"]) || exactKeys(result, ["ok", "data", "message"]) && typeof result.message === "string")) throw safeError("MALFORMED_RESPONSE");
      return validateSuccess(body, result.data);
    }
    if (result.ok) {
      if (!exactKeys(result, ["ok", "data", "message"]) || typeof result.message !== "string" ||
          ["adminGetDashboard", "adminGetSettings", "updateSettings"].includes(body.action) && result.message !== "success") {
        throw safeError("MALFORMED_RESPONSE");
      }
      return validateSuccess(body, result.data);
    }
    const domain = contentDomain(body.action);
    const reviewAction = REVIEW_ACTIONS.includes(body.action);
    if (body.action === "updateSettings" && result.error && result.error.code === "OUTCOME_UNKNOWN") {
      if (!exactKeys(result, ["ok", "error"]) || !exactKeys(result.error, ["code", "message", "retryable"]) || typeof result.error.message !== "string" || result.error.retryable !== false) throw safeError("MALFORMED_RESPONSE");
      const error = safeError("OUTCOME_UNKNOWN"); error.retryable = false; throw error;
    }
    if (reviewAction && result.error && result.error.code === "OUTCOME_UNKNOWN") {
      if (!exactKeys(result, ["ok", "error"]) || !exactKeys(result.error, ["code", "message", "retryable", "review_id"]) ||
          typeof result.error.message !== "string" || result.error.retryable !== false || !validContentId(result.error.review_id) ||
          body.action.startsWith("adminGet") || body.payload.review_id !== result.error.review_id) throw safeError("MALFORMED_RESPONSE");
      const error = safeError("OUTCOME_UNKNOWN");
      error.retryable = false;
      error.review_id = result.error.review_id;
      throw error;
    }
    if (domain && result.error && result.error.code === "OUTCOME_UNKNOWN") {
      if (!exactKeys(result, ["ok", "error"]) || !exactKeys(result.error, ["code", "message", "retryable", domain.id]) ||
          typeof result.error.message !== "string" || result.error.retryable !== false || !validContentId(result.error[domain.id]) ||
          !/^(create|update|delete)/.test(body.action) || body.payload[domain.id] && body.payload[domain.id] !== result.error[domain.id]) throw safeError("MALFORMED_RESPONSE");
      const error = safeError("OUTCOME_UNKNOWN");
      error.retryable = false;
      error[domain.id] = result.error[domain.id];
      throw error;
    }
    if (UPLOAD_ACTIONS.includes(body.action)) throw uploadError(result, body.action);
    if (!exactKeys(result, ["ok", "error"]) || !exactKeys(result.error, ["code", "message"]) ||
        typeof result.error.code !== "string" || !result.error.code || typeof result.error.message !== "string") {
      throw safeError("MALFORMED_RESPONSE");
    }
    if (reviewAction && result.error.code === "INVALID_TRANSITION") throw safeError("INVALID_TRANSITION");
    // F-13: this client only sends known actions, so UNKNOWN_ACTION means the Apps Script echo redirect bounced
    // back to /exec as a body-less request. The POST itself may already have run on the server.
    if (result.error.code === "UNKNOWN_ACTION") throw safeError("REDIRECT_BOUNCE");
    const code = BACKEND_ERROR_CODES.includes(result.error.code) || domain && ["INVALID_TRANSITION", "DUPLICATE_ID"].includes(result.error.code) ? result.error.code : "SERVER_ERROR";
    throw safeError(code);
  }

  // Unknown actions receive the longest budget so a new write can never inherit the short read timeout.
  function requestTimeoutMs(action) {
    if (action === "adminUploadPlaceImage" || action === "adminUploadRouteImage" || action === "adminUploadProductImage" || action === "adminUploadEventImage" || action === "adminUploadGalleryImage" || action === "adminSetSiteImage") return UPLOAD_TIMEOUT_MS;
    if (SESSION_ACTIONS.includes(action)) return SESSION_TIMEOUT_MS;
    if (typeof action === "string" && (action.startsWith("adminGet") || action === "adminInspectPlaceDependencies")) return READ_TIMEOUT_MS;
    return MUTATION_TIMEOUT_MS;
  }

  // F-13: a read is side-effect free, so a redirect bounce gets exactly one more attempt. A write is never
  // repeated: the caller receives REDIRECT_BOUNCE and must treat the outcome as unconfirmed.
  function isReadAction(action) {
    return action === "adminValidateSession" || requestTimeoutMs(action) === READ_TIMEOUT_MS;
  }

  async function request(body) {
    try {
      return await requestOnce(body);
    } catch (error) {
      if (!error || error.code !== "REDIRECT_BOUNCE" || !isReadAction(body.action)) throw error;
      return requestOnce(body);
    }
  }

  async function requestOnce(body) {
    const endpoint = apiEndpoint();
    const controller = typeof global.AbortController === "function" ? new global.AbortController() : null;
    const timer = controller ? global.setTimeout(() => controller.abort(), requestTimeoutMs(body.action)) : null;
    const options = {
      method: "POST",
      headers: { "Content-Type": CONTENT_TYPE },
      body: JSON.stringify(body)
    };
    if (controller) options.signal = controller.signal;
    try {
      let response;
      try {
        response = await global.fetch(endpoint, options);
      } catch (error) {
        if (error && error.name === "AbortError") throw safeError("TIMEOUT");
        throw safeError("NETWORK_ERROR");
      }
      if (!response || response.ok !== true) throw safeError("HTTP_ERROR");
      let rawText;
      try {
        rawText = await response.text();
      } catch (error) {
        if (error && error.name === "AbortError") throw safeError("TIMEOUT");
        throw safeError("MALFORMED_RESPONSE");
      }
      return parseEnvelope(body, rawText);
    } finally {
      if (timer !== null) global.clearTimeout(timer);
    }
  }

  function login(username, password) {
    return request({ action: "adminLogin", payload: { username, password } });
  }

  function validateSession(token) {
    return request({ action: "adminValidateSession", token });
  }

  function logout(token) {
    return request({ action: "adminLogout", token });
  }

  function getDashboard(token) {
    return request({ action:"adminGetDashboard", token:requireToken(token) });
  }

  function validSettingsPhone(value) {
    if (value === "") return true;
    if (typeof value !== "string" || value !== value.trim() || !/^[+0-9 .()\-]+$/.test(value) || (value.match(/\(/g)||[]).length !== (value.match(/\)/g)||[]).length) return false;
    return /^(?:0[2-7]\d{7}|0[689]\d{8}|\+66[2-7]\d{7}|\+66[689]\d{8})$/.test(value.replace(/[ .()\-]/g,""));
  }

  function safeSettings(value, requestMode) {
    if (!exactKeys(value, SETTINGS_KEYS)) return null;
    const result = {};
    for (const key of SETTINGS_KEYS) {
      const field = value[key];
      if (["reviews_enabled","events_enabled"].includes(key)) { if (typeof field !== "boolean") return null; result[key]=field; continue; }
      const maximum = key === "site_name" ? 120 : ["site_slogan_th","site_slogan_en"].includes(key) ? 300 : key === "main_email" ? 254 : key === "main_phone" ? 40 : 2048;
      const minimum = ["site_name","site_slogan_th"].includes(key) ? 1 : 0;
      if (!validUnicodeLength(field, minimum, maximum) || field !== field.trim() || requestMode && (/^[=+\-@]/.test(field) || /^'[=+\-@]/.test(field)) && key !== "main_phone") return null;
      result[key]=field;
    }
    if (!["th","en"].includes(result.default_language) || !validSettingsPhone(result.main_phone)) return null;
    if (result.main_email && !/^[\x21-\x7E]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])$/.test(result.main_email)) return null;
    for (const key of ["facebook_url","line_url","logo_url","hero_image_url"]) if (!validUrl(result[key])) return null;
    return result;
  }

  function settingsPayload(payload) {
    const source=requestObject(payload,["expected_revision","settings"],["expected_revision","settings"],false);
    if(!validRevision(source.expected_revision))validationError();
    const settings=safeSettings(source.settings,true);if(!settings)validationError();
    return{expected_revision:source.expected_revision,settings};
  }

  function getSettings(token) { return request({ action:"adminGetSettings", token:requireToken(token) }); }
  function updateSettings(token,payload) { return request({ action:"updateSettings", token:requireToken(token), payload:settingsPayload(payload) }); }

  function placeRequest(action, token, payload) {
    return request({ action, token: requireToken(token), payload });
  }

  function getPlaces(token, payload) { return placeRequest("adminGetPlaces", token, listPayload(payload)); }
  function getPlaceDetail(token, payload) { return placeRequest("adminGetPlaceDetail", token, detailPayload(payload)); }
  function getPlaceMediaOptions(token, payload) { return placeRequest("adminGetPlaceMediaOptions", token, mediaPayload(payload)); }
  function inspectPlaceDependencies(token, payload) { return placeRequest("adminInspectPlaceDependencies", token, idPayload(payload)); }
  function createPlace(token, payload) { return placeRequest("adminCreatePlace", token, contentPayload(payload, false)); }
  function savePlaceDraft(token, payload) { return placeRequest("adminSavePlaceDraft", token, contentPayload(payload, true)); }
  function publishPlace(token, payload) { return placeRequest("adminPublishPlace", token, versionPayload(payload, false)); }
  function unpublishPlace(token, payload) { return placeRequest("adminUnpublishPlace", token, versionPayload(payload, false)); }
  function archivePlace(token, payload) { return placeRequest("adminArchivePlace", token, versionPayload(payload, true)); }
  function restorePlace(token, payload) { return placeRequest("adminRestorePlace", token, versionPayload(payload, false)); }

  const PRODUCT_DOMAIN = Object.freeze({ id: "product_id", title: "name_th", category: "category",
    fields: "name_th name_en category producer_name related_place_id district description_th description_en price_range phone contact_url google_maps_url latitude longitude image_url tags is_featured sort_order".split(" "),
    required: ["name_th", "description_th", "category"], categories: "food souvenir herbal honey handicraft fruit community_activity tourism_service accommodation transport".split(" ") });
  const EVENT_DOMAIN = Object.freeze({ id: "event_id", title: "title_th", category: "event_type",
    fields: "title_th title_en event_type event_date start_time end_time location_th location_en related_place_id description_th description_en image_url contact_name contact_phone register_url google_maps_url latitude longitude is_featured".split(" "),
    required: ["title_th", "description_th", "location_th", "event_type", "event_date"], categories: "launch festival community_market learning seasonal otop tourism other".split(" ") });
  const ROUTE_DOMAIN = Object.freeze({ id: "route_id" });
  const GALLERY_DOMAIN = Object.freeze({ id: "media_id" });
  const CONTENT_STATUSES = ["draft", "published", "hidden", "archived", "deleted"];
  function contentDomain(action) {
    if (["adminGetProducts", "adminGetProductDetail", "createProduct", "updateProduct", "deleteProduct"].includes(action)) return PRODUCT_DOMAIN;
    if (["adminGetEvents", "adminGetEventDetail", "createEvent", "updateEvent", "deleteEvent"].includes(action)) return EVENT_DOMAIN;
    if (["adminGetRoutes", "adminGetRouteDetail", "createRoute", "updateRoute", "deleteRoute"].includes(action)) return ROUTE_DOMAIN;
    if (["adminGetGallery", "adminGetGalleryDetail", "createGalleryItem", "updateGalleryItem", "deleteGalleryItem"].includes(action)) return GALLERY_DOMAIN;
    return null;
  }
  function validContentTimestamp(value) {
    if (value === "" || validTimestamp(value)) return true;
    const match = /^(\d{4})-(\d{2})-(\d{2}) ([01]\d|2[0-3]):([0-5]\d):([0-5]\d)$/.exec(value);
    if (!match || match[1] === "0000") return false;
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    const days = [31, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1];
  }
  function validContentId(value) { return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(value); }
  function validRevision(value) { return typeof value === "string" && /^r1-[a-f0-9]{64}$/.test(value); }
  function contentText(value, maximum = 20000) {
    if (!validPlaceText(value, 0, maximum) || /^[=+@\-']/.test(value.trim())) validationError();
    return value.trim();
  }
  function contentUrl(value) {
    const text = contentText(value, 2048);
    if (!text) return text;
    if (!validUrl(text) || /\s|%(?:0[0-9a-f]|1[0-9a-f]|7f)/i.test(text)) validationError();
    const host = /^https?:\/\/([^/?#]+)/i.exec(text)[1].replace(/:[0-9]+$/, "");
    const labels = host.split(".");
    if (labels.length < 2 || (/^[0-9.]+$/.test(host) ? labels.length !== 4 || labels.some(label => !/^(?:0|[1-9][0-9]{0,2})$/.test(label) || Number(label) > 255) : !/^[a-z]/i.test(labels[labels.length - 1]))) validationError();
    return text;
  }
  function contentFields(source, domain, complete) {
    const result = {};
    for (const key of domain.fields) {
      if (!Object.prototype.hasOwnProperty.call(source, key)) {
        if (complete) result[key] = key === "is_featured" ? false : "";
        continue;
      }
      const value = source[key];
      if (key === "is_featured") { if (typeof value !== "boolean") validationError(); result[key] = value; }
      else if (["latitude", "longitude", "sort_order"].includes(key)) {
        if (value !== "" && (typeof value !== "number" || !Number.isFinite(value) ||
          (key === "sort_order" ? !Number.isSafeInteger(value) || value < 0 : Math.abs(value) > (key === "latitude" ? 90 : 180)))) validationError();
        result[key] = value;
      } else result[key] = key.endsWith("_url") ? contentUrl(value) : contentText(value);
      if (domain.required.includes(key) && !result[key]) validationError();
      if (key === domain.category && !domain.categories.includes(result[key])) validationError();
      if (key === "district" && !["", "ban_ta_khun", "khiri_rat_nikhom", "phanom"].includes(result[key])) validationError();
      if (key === "related_place_id" && result[key] && !validContentId(result[key])) validationError();
      if (key === "event_date") {
        const date = result[key];
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith("0000") || !validTimestamp(date + "T00:00:00.000Z")) validationError();
      }
      if (["start_time", "end_time"].includes(key) && result[key] && !/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(result[key])) validationError();
      if (key === "tags" && result[key]) {
        const tags = result[key].split("|").map(tag => contentText(tag, 200));
        if (tags.length > 100 || tags.some((tag, index) => !tag || tags.indexOf(tag) !== index)) validationError();
        result[key] = tags.join("|");
      }
    }
    if (complete && domain.required.some(key => !result[key])) validationError();
    if ("latitude" in result && "longitude" in result && (result.latitude === "") !== (result.longitude === "")) validationError();
    if ("start_time" in result && "end_time" in result && result.end_time && (!result.start_time || result.end_time <= result.start_time)) validationError();
    return result;
  }
  function contentRequestPayload(payload, domain, operation) {
    if (operation === "list") {
      const source = requestObject(payload === undefined ? {} : payload, ["keyword", "status", "page", "page_size", domain.category], [], false), result = {};
      for (const key of Object.keys(source)) {
        const value = source[key];
        if (["page", "page_size"].includes(key)) { if (!Number.isSafeInteger(value) || value < 1 || value > (key === "page" ? 1000000 : 100)) validationError(); result[key] = value; }
        else { result[key] = contentText(value, key === "keyword" ? 200 : 20000); if (key === "status" && result[key] && !CONTENT_STATUSES.includes(result[key]) || key === domain.category && result[key] && !domain.categories.includes(result[key])) validationError(); }
      }
      return result;
    }
    const keys = operation === "detail" ? [domain.id] : operation === "delete" ? [domain.id, "expected_revision"] : operation === "create" ? domain.fields : [domain.id, "expected_revision", "status", ...domain.fields];
    const required = operation === "create" ? domain.required : operation === "detail" ? [domain.id] : [domain.id, "expected_revision"];
    const source = requestObject(payload, keys, required, false), result = {};
    if (operation !== "create") { if (!validContentId(source[domain.id])) validationError(); result[domain.id] = source[domain.id]; }
    if (["update", "delete"].includes(operation)) { if (!validRevision(source.expected_revision)) validationError(); result.expected_revision = source.expected_revision; }
    if (operation === "update" && Object.keys(source).length < 3) validationError();
    if (Object.prototype.hasOwnProperty.call(source, "status")) { if (!CONTENT_STATUSES.includes(source.status)) validationError(); result.status = source.status; }
    if (["create", "update"].includes(operation)) {
      contentFields(source, domain, operation === "create");
      Object.assign(result, contentFields(source, domain, false));
    }
    return result;
  }
  function safeContentResponse(data, body, domain) {
    if (body.action === "adminGetProducts" || body.action === "adminGetEvents") {
      if (!exactKeys(data, ["items", "page", "page_size", "total", "total_pages"]) || !Array.isArray(data.items) || !validPagination(data) || data.page > 1000000) return null;
      const items = data.items.map(item => safeContentRecord(item, domain, false, false));
      if (items.some(item => !item) || new Set(items.map(item => item[domain.id])).size !== items.length) return null;
      return { items, total: data.total, page: data.page, page_size: data.page_size, total_pages: data.total_pages };
    }
    const detail = body.action.includes("Detail"), result = safeContentRecord(data, domain, detail, !detail);
    if (!result || body.payload[domain.id] && result[domain.id] !== body.payload[domain.id]) return null;
    if (body.action.startsWith("create") && result.status !== "draft" || body.action.startsWith("delete") && result.status !== "deleted" || body.payload.status && result.status !== body.payload.status) return null;
    return result;
  }
  function safeContentRecord(data, domain, detail, mutation) {
    const keys = [domain.id, "status", "revision", "created_at", "updated_at", ...(detail ? ["content"] : [domain.title, domain.category]), ...(mutation ? ["audit_status"] : [])];
    if (!exactKeys(data, keys) || !validContentId(data[domain.id]) || !CONTENT_STATUSES.includes(data.status) || !validRevision(data.revision) ||
        ![data.created_at, data.updated_at].every(validContentTimestamp) || mutation && !["recorded", "unconfirmed"].includes(data.audit_status)) return null;
    // Stored legacy content can be invalid for publishing. Preserve safely typed values for repair.
    if (detail) {
      if (!exactKeys(data.content, domain.fields)) return null;
      for (const key of domain.fields) {
        const value = data.content[key];
        if (key === "is_featured" ? typeof value !== "boolean" : ["latitude", "longitude", "sort_order"].includes(key) ? value !== "" && (typeof value !== "number" || !Number.isFinite(value)) : !validPlaceText(value, 0, 20000)) return null;
      }
      return { ...data, content: { ...data.content } };
    }
    if (!validPlaceText(data[domain.title], 0, 20000) || !validPlaceText(data[domain.category], 0, 20000)) return null;
    return { ...data };
  }
  const ROUTE_CONTENT_FIELDS = "name_th name_en slug short_description_th short_description_en description_th description_en duration travel_style cover_image_url map_focus_lat map_focus_lng is_featured sort_order".split(" ");
  const ROUTE_REQUIRED_FIELDS = ["name_th", "short_description_th", "description_th"];
  const ROUTE_STOP_FIELDS = "route_place_id place_id day_number stop_order start_time end_time note_th note_en status".split(" ");
  function routeContent(source, responseMode) {
    if (!exactKeys(source, ROUTE_CONTENT_FIELDS)) {
      if (responseMode) return null;
      validationError();
    }
    const result = {};
    for (const key of ROUTE_CONTENT_FIELDS) {
      const value = source[key];
      if (key === "is_featured") {
        if (responseMode && value === "") result[key] = false;
        else {
          if (typeof value !== "boolean") { if (responseMode) return null; validationError(); }
          result[key] = value;
        }
      } else if (["map_focus_lat", "map_focus_lng", "sort_order"].includes(key)) {
        if (value !== "" && (typeof value !== "number" || !Number.isFinite(value))) { if (responseMode) return null; validationError(); }
        if (!responseMode && value !== "" && (key === "sort_order" ? !Number.isSafeInteger(value) || value < 0 : Math.abs(value) > (key === "map_focus_lat" ? 90 : 180))) validationError();
        result[key] = value;
      } else if (responseMode) {
        if (!validPlaceText(value, 0, 20000)) return null;
        result[key] = value;
      } else {
        result[key] = key === "cover_image_url" ? contentUrl(value) : contentText(value, key === "slug" ? 200 : key === "travel_style" ? 500 : 20000);
      }
    }
    if (!responseMode) {
      if (ROUTE_REQUIRED_FIELDS.some(key => !result[key])) validationError();
      if ((result.map_focus_lat === "") !== (result.map_focus_lng === "")) validationError();
      if (result.slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(result.slug)) validationError();
      if (result.travel_style) {
        const styles = result.travel_style.split("|");
        if (styles.some((style, index) => !/^[a-z0-9]+(?:_[a-z0-9]+)*$/.test(style) || styles.indexOf(style) !== index)) validationError();
        result.travel_style = styles.join("|");
      }
    }
    return result;
  }
  function routeStops(source, routeStatus, responseMode) {
    if (!Array.isArray(source) || source.length > 100) { if (responseMode) return null; validationError(); }
    const placeIds = new Set(), relationIds = new Set(), result = [];
    for (let index = 0; index < source.length; index += 1) {
      const stop = source[index];
      if (!stop || Array.isArray(stop) || typeof stop !== "object" || Object.keys(stop).some(key => !ROUTE_STOP_FIELDS.includes(key)) ||
          !Object.prototype.hasOwnProperty.call(stop, "place_id")) { if (responseMode) return null; validationError(); }
      if (responseMode && !exactKeys(stop, ROUTE_STOP_FIELDS)) return null;
      const relationId = Object.prototype.hasOwnProperty.call(stop, "route_place_id") ? stop.route_place_id : "";
      if (relationId !== "" && !validContentId(relationId) || !validContentId(stop.place_id) || placeIds.has(stop.place_id) || relationId && relationIds.has(relationId)) {
        if (responseMode) return null; validationError();
      }
      const dayNumber = Object.prototype.hasOwnProperty.call(stop, "day_number") ? stop.day_number : "";
      const suppliedOrder = Object.prototype.hasOwnProperty.call(stop, "stop_order") ? stop.stop_order : index + 1;
      if (dayNumber !== "" && (!Number.isSafeInteger(dayNumber) || dayNumber < 1) || !Number.isSafeInteger(suppliedOrder) || suppliedOrder !== index + 1) {
        if (responseMode) return null; validationError();
      }
      const startTime = Object.prototype.hasOwnProperty.call(stop, "start_time") ? stop.start_time : "";
      const endTime = Object.prototype.hasOwnProperty.call(stop, "end_time") ? stop.end_time : "";
      if (typeof startTime !== "string" || startTime && !/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(startTime) ||
          typeof endTime !== "string" || endTime && !/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(endTime) || endTime && (!startTime || endTime <= startTime)) {
        if (responseMode) return null; validationError();
      }
      const status = Object.prototype.hasOwnProperty.call(stop, "status") ? stop.status : undefined;
      if (status !== undefined && (!CONTENT_STATUSES.includes(status) || routeStatus && status !== routeStatus)) { if (responseMode) return null; validationError(); }
      const normalized = { ...stop, route_place_id: relationId, day_number: dayNumber, stop_order: index + 1, start_time: startTime, end_time: endTime };
      for (const key of ["note_th", "note_en"]) {
        const value = Object.prototype.hasOwnProperty.call(stop, key) ? stop[key] : "";
        if (responseMode ? !validPlaceText(value, 0, 20000) : false) return null;
        normalized[key] = responseMode ? value : contentText(value);
      }
      if (responseMode) normalized.status = status;
      placeIds.add(stop.place_id);
      if (relationId) relationIds.add(relationId);
      result.push(normalized);
    }
    return result;
  }
  function routeRequestPayload(payload, operation) {
    if (operation === "list") {
      const source = requestObject(payload === undefined ? {} : payload, ["keyword", "status", "page", "page_size"], [], false), result = {};
      for (const key of Object.keys(source)) {
        const value = source[key];
        if (key === "page" || key === "page_size") {
          if (!Number.isSafeInteger(value) || value < 1 || value > (key === "page" ? 1000000 : 100)) validationError();
          result[key] = value;
        } else {
          result[key] = contentText(value, key === "keyword" ? 200 : 20000);
          if (key === "status" && result[key] && !CONTENT_STATUSES.includes(result[key])) validationError();
        }
      }
      return result;
    }
    const allowed = operation === "detail" ? ["route_id"] : operation === "delete" ? ["route_id", "expected_revision"] : operation === "create" ? ["content", "stops", "status"] : ["route_id", "expected_revision", "content", "stops", "status"];
    const required = operation === "detail" ? ["route_id"] : operation === "delete" ? ["route_id", "expected_revision"] : operation === "create" ? ["content"] : ["route_id", "expected_revision"];
    const source = requestObject(payload, allowed, required, false), result = {};
    if (operation !== "create") { if (!validContentId(source.route_id)) validationError(); result.route_id = source.route_id; }
    if (operation === "detail") return result;
    if (operation === "delete" || operation === "update") { if (!validRevision(source.expected_revision)) validationError(); result.expected_revision = source.expected_revision; }
    if (operation === "update" && !["content", "stops", "status"].some(key => Object.prototype.hasOwnProperty.call(source, key))) validationError();
    if (Object.prototype.hasOwnProperty.call(source, "status")) {
      if (!CONTENT_STATUSES.includes(source.status) || operation === "create" && !["draft", "published"].includes(source.status)) validationError();
      result.status = source.status;
    }
    if (Object.prototype.hasOwnProperty.call(source, "content")) result.content = routeContent(source.content, false);
    if (operation === "create" || Object.prototype.hasOwnProperty.call(source, "stops")) result.stops = routeStops(Object.prototype.hasOwnProperty.call(source, "stops") ? source.stops : [], operation === "create" ? source.status || "draft" : source.status || "", false);
    return result;
  }
  function safeRouteRecord(data, detail, mutation) {
    const keys = ["route_id", "status", "revision", "created_at", "updated_at", ...(detail ? ["content", "stops"] : ["name_th", "travel_style"]), ...(mutation ? ["audit_status"] : [])];
    if (!exactKeys(data, keys) || !validContentId(data.route_id) || !CONTENT_STATUSES.includes(data.status) || !validRevision(data.revision) ||
        ![data.created_at, data.updated_at].every(validContentTimestamp) || mutation && !["recorded", "unconfirmed"].includes(data.audit_status)) return null;
    if (!detail) return validPlaceText(data.name_th, 0, 20000) && validPlaceText(data.travel_style, 0, 20000) ? { ...data } : null;
    const content = routeContent(data.content, true), stops = routeStops(data.stops, data.status, true);
    return content && stops ? { ...data, content, stops } : null;
  }
  function safeRouteResponse(data, body) {
    if (body.action === "adminGetRoutes") {
      if (!exactKeys(data, ["items", "page", "page_size", "total", "total_pages"]) || !Array.isArray(data.items) || !validPagination(data) || data.page > 1000000) return null;
      const items = data.items.map(item => safeRouteRecord(item, false, false));
      if (items.some(item => !item) || new Set(items.map(item => item.route_id)).size !== items.length) return null;
      return { items, page: data.page, page_size: data.page_size, total: data.total, total_pages: data.total_pages };
    }
    const detail = body.action === "adminGetRouteDetail", result = safeRouteRecord(data, detail, !detail);
    if (!result || body.payload.route_id && result.route_id !== body.payload.route_id) return null;
    if (body.action === "createRoute" && result.status !== (body.payload.status || "draft") || body.action === "deleteRoute" && result.status !== "deleted" || body.action === "updateRoute" && body.payload.status && result.status !== body.payload.status) return null;
    return result;
  }
  const GALLERY_FIELDS = "title_th title_en category related_place_id caption_th caption_en credit sort_order".split(" ");
  const GALLERY_STORED_FIELDS = [...GALLERY_FIELDS, "image_url", "thumbnail_url", "video_url", "media_type"];
  const GALLERY_CATEGORIES = "dam_lake mountain_nature community_life food_fruit activity_tradition".split(" ");
  function galleryText(value, maximum = 20000) {
    const text = contentText(value, maximum);
    if (/<\/?[A-Za-z][^>]*>/.test(text)) validationError();
    return text;
  }
  function galleryRequestPayload(payload, operation) {
    if (operation === "list") {
      const source = requestObject(payload === undefined ? {} : payload, ["keyword", "category", "status", "media_type", "page", "page_size"], [], false), result = {};
      for (const key of Object.keys(source)) {
        if (["page", "page_size"].includes(key)) { if (!Number.isSafeInteger(source[key]) || source[key] < 1 || source[key] > (key === "page" ? 1000000 : 100)) validationError(); result[key] = source[key]; }
        else { result[key] = galleryText(source[key], key === "keyword" ? 200 : 20000); if (key === "category" && result[key] && !GALLERY_CATEGORIES.includes(result[key]) || key === "status" && result[key] && !CONTENT_STATUSES.includes(result[key]) || key === "media_type" && result[key] && !["image", "video"].includes(result[key])) validationError(); }
      }
      return result;
    }
    const allowed = operation === "detail" ? ["media_id"] : operation === "delete" ? ["media_id", "expected_revision"] : operation === "create" ? ["media_id", ...GALLERY_FIELDS] : ["media_id", "expected_revision", "status", ...GALLERY_FIELDS];
    const required = operation === "create" ? allowed : operation === "detail" ? ["media_id"] : ["media_id", "expected_revision"];
    const source = requestObject(payload, allowed, required, false), result = {};
    if (!validContentId(source.media_id) || operation === "create" && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(source.media_id)) validationError();
    result.media_id = source.media_id;
    if (["update", "delete"].includes(operation)) { if (!validRevision(source.expected_revision)) validationError(); result.expected_revision = source.expected_revision; }
    if (operation === "update" && Object.keys(source).length < 3) validationError();
    if (Object.prototype.hasOwnProperty.call(source, "status")) { if (!CONTENT_STATUSES.includes(source.status)) validationError(); result.status = source.status; }
    for (const key of GALLERY_FIELDS) if (Object.prototype.hasOwnProperty.call(source, key)) {
      if (key === "sort_order") { if (source[key] !== "" && (!Number.isSafeInteger(source[key]) || source[key] < 0)) validationError(); result[key] = source[key]; }
      else { result[key] = galleryText(source[key]); if (key === "category" && !GALLERY_CATEGORIES.includes(result[key]) || key === "related_place_id" && result[key] && !validContentId(result[key])) validationError(); }
    }
    if (operation === "create" && (!result.title_th || !result.category)) validationError();
    return result;
  }
  function galleryMediaPayload(payload) {
    const source = requestObject(payload === undefined ? {} : payload, ["keyword", "page", "page_size"], [], false), result = {};
    for (const key of Object.keys(source)) {
      if (key === "page" || key === "page_size") { if (!Number.isSafeInteger(source[key]) || source[key] < 1 || source[key] > (key === "page" ? 1000000 : 100)) validationError(); result[key] = source[key]; }
      else result.keyword = galleryText(source.keyword, 200);
    }
    return result;
  }
  function safeGalleryRecord(data, detail, mutation) {
    const keys = ["media_id", "title_th", "media_type", "category", "status", "revision", "created_at", "updated_at", "media_state", ...(detail ? ["content"] : []), ...(mutation ? ["audit_status"] : [])];
    if (!exactKeys(data, keys) || !validContentId(data.media_id) || !validPlaceText(data.title_th, 0, 20000) || !validPlaceText(data.category, 0, 20000) || !["image", "video"].includes(data.media_type) || !["approved_image", "legacy_video"].includes(data.media_state) || (data.media_type === "image") !== (data.media_state === "approved_image") || !CONTENT_STATUSES.includes(data.status) || !validRevision(data.revision) || ![data.created_at, data.updated_at].every(validContentTimestamp) || mutation && !["recorded", "unconfirmed"].includes(data.audit_status)) return null;
    if (detail) {
      if (!exactKeys(data.content, GALLERY_STORED_FIELDS)) return null;
      for (const key of GALLERY_STORED_FIELDS) if (key === "sort_order" ? data.content[key] !== "" && !Number.isSafeInteger(data.content[key]) : !validPlaceText(data.content[key], 0, 20000)) return null;
      if (data.title_th !== data.content.title_th || data.category !== data.content.category || data.media_type !== data.content.media_type) return null;
      return { ...data, content: { ...data.content } };
    }
    return { ...data };
  }
  function safeGalleryResponse(data, body) {
    if (body.action === "adminGetGallery") {
      if (!exactKeys(data, ["items", "page", "page_size", "total", "total_pages"]) || !Array.isArray(data.items) || !validPagination(data)) return null;
      const items = data.items.map(item => safeGalleryRecord(item, false, false));
      return items.some(item => !item) || new Set(items.map(item => item.media_id)).size !== items.length ? null : { items, page: data.page, page_size: data.page_size, total: data.total, total_pages: data.total_pages };
    }
    const detail = body.action === "adminGetGalleryDetail", result = safeGalleryRecord(data, detail, !detail);
    if (!result || body.payload.media_id && result.media_id !== body.payload.media_id || body.action === "createGalleryItem" && (result.status !== "draft" || result.media_type !== "image") || body.action === "deleteGalleryItem" && result.status !== "deleted" || body.action === "updateGalleryItem" && body.payload.status && result.status !== body.payload.status) return null;
    return result;
  }
  function safeGalleryMediaItem(value) {
    if (!exactKeys(value, ["media_id", "entity_type", "entity_id", "role", "alt_th", "alt_en", "fallback", "outputs"]) || !validContentId(value.media_id) || value.entity_type !== "gallery" || value.role !== "gallery" || !validContentId(value.entity_id) || !validPlaceText(value.alt_th, 0, 500) || !validPlaceText(value.alt_en, 0, 500) || !placeholderMediaPath(value.fallback) || !Array.isArray(value.outputs) || !value.outputs.length || value.outputs.length > 20) return null;
    const outputs = value.outputs.map(output => exactKeys(output, ["width", "height", "path"]) && Number.isSafeInteger(output.width) && output.width > 0 && Number.isSafeInteger(output.height) && output.height > 0 && generatedMediaPath(output.path) ? { ...output } : null);
    return outputs.some(output => !output) ? null : { ...value, outputs };
  }
  function safeGalleryMediaList(data) {
    if (!exactKeys(data, ["items", "page", "page_size", "total", "total_pages"]) || !Array.isArray(data.items) || !validPagination(data)) return null;
    const items = data.items.map(safeGalleryMediaItem);
    return items.some(item => !item) ? null : { items, page: data.page, page_size: data.page_size, total: data.total, total_pages: data.total_pages };
  }
  function reviewListPayload(payload) {
    const source = requestObject(payload === undefined ? {} : payload, ["keyword", "status", "place_id", "page", "page_size"], [], false), result = {};
    for (const key of Object.keys(source)) {
      if (key === "keyword") result.keyword = safeRequestText(source.keyword, 200);
      else if (key === "status") { if (source.status !== "" && !REVIEW_STATUSES.includes(source.status)) validationError(); result.status = source.status; }
      else if (key === "place_id") { if (source.place_id !== "" && !validContentId(source.place_id)) validationError(); result.place_id = source.place_id; }
      else { if (!Number.isSafeInteger(source[key]) || source[key] < 1 || source[key] > (key === "page" ? 1000000 : 100)) validationError(); result[key] = source[key]; }
    }
    return result;
  }
  function reviewMutationPayload(payload, operation) {
    const allowed = ["review_id", "expected_revision", ...(operation === "reply" ? ["admin_reply"] : [])];
    const source = requestObject(payload, allowed, allowed, false);
    if (!validContentId(source.review_id) || !validRevision(source.expected_revision)) validationError();
    const result = { review_id: source.review_id, expected_revision: source.expected_revision };
    if (operation === "reply") { if (!validUnicodeLength(source.admin_reply, 1, 2000) || /^'[=+\-@]/.test(source.admin_reply)) validationError(); result.admin_reply = source.admin_reply; }
    return result;
  }
  function safeReviewRecord(data, mutation) {
    const keys = ["review_id", "place_id", "reviewer_name", "is_anonymous", "rating", "comment", "admin_reply", "status", "created_at", "updated_at", "approved_at", "approved_by", "revision", ...(mutation ? ["audit_status"] : [])];
    if (!exactKeys(data, keys) || !validContentId(data.review_id) || !validContentId(data.place_id) || !validUnicodeLength(data.reviewer_name, 0, 20000) || typeof data.is_anonymous !== "boolean" || !Number.isSafeInteger(data.rating) || data.rating < 1 || data.rating > 5 || !validUnicodeLength(data.comment, 1, 20000) || !validUnicodeLength(data.admin_reply, 0, 2000) || !REVIEW_STATUSES.includes(data.status) || !validContentTimestamp(data.created_at) || !validContentTimestamp(data.updated_at) || !validContentTimestamp(data.approved_at) || !validUnicodeLength(data.approved_by, 0, 200) || !validRevision(data.revision) || mutation && !["recorded", "unconfirmed"].includes(data.audit_status)) return null;
    return { ...data };
  }
  function safeReviewResponse(data, body) {
    if (body.action === "adminGetReviews") {
      if (!exactKeys(data, ["items", "page", "page_size", "total", "total_pages", "warning"]) || !Array.isArray(data.items) || !validPagination(data)) return null;
      const items = data.items.map(item => safeReviewRecord(item, false));
      const warning = data.warning === null ? null : exactKeys(data.warning, ["code", "skipped_count"]) && data.warning.code === "SKIPPED_INVALID_REVIEWS" && Number.isSafeInteger(data.warning.skipped_count) && data.warning.skipped_count > 0 ? { ...data.warning } : undefined;
      return items.some(item => !item) || new Set(items.map(item => item.review_id)).size !== items.length || warning === undefined ? null : { items, page:data.page, page_size:data.page_size, total:data.total, total_pages:data.total_pages, warning };
    }
    const mutation = !body.action.startsWith("adminGet"), result = safeReviewRecord(data, mutation);
    if (!result || result.review_id !== body.payload.review_id) return null;
    const expected = { approveReview:"approved", hideReview:"hidden", deleteReview:"deleted" }[body.action];
    if (expected && result.status !== expected || body.action === "replyReview" && result.admin_reply !== body.payload.admin_reply || body.action === "clearReviewReply" && result.admin_reply !== "") return null;
    return result;
  }
  function getProducts(token, payload) { return placeRequest("adminGetProducts", token, contentRequestPayload(payload, PRODUCT_DOMAIN, "list")); }
  function getProductDetail(token, payload) { return placeRequest("adminGetProductDetail", token, contentRequestPayload(payload, PRODUCT_DOMAIN, "detail")); }
  function createProduct(token, payload) { return placeRequest("createProduct", token, contentRequestPayload(payload, PRODUCT_DOMAIN, "create")); }
  function updateProduct(token, payload) { return placeRequest("updateProduct", token, contentRequestPayload(payload, PRODUCT_DOMAIN, "update")); }
  function deleteProduct(token, payload) { return placeRequest("deleteProduct", token, contentRequestPayload(payload, PRODUCT_DOMAIN, "delete")); }
  function getEvents(token, payload) { return placeRequest("adminGetEvents", token, contentRequestPayload(payload, EVENT_DOMAIN, "list")); }
  function getEventDetail(token, payload) { return placeRequest("adminGetEventDetail", token, contentRequestPayload(payload, EVENT_DOMAIN, "detail")); }
  function createEvent(token, payload) { return placeRequest("createEvent", token, contentRequestPayload(payload, EVENT_DOMAIN, "create")); }
  function updateEvent(token, payload) { return placeRequest("updateEvent", token, contentRequestPayload(payload, EVENT_DOMAIN, "update")); }
  function deleteEvent(token, payload) { return placeRequest("deleteEvent", token, contentRequestPayload(payload, EVENT_DOMAIN, "delete")); }
  function getRoutes(token, payload) { return placeRequest("adminGetRoutes", token, routeRequestPayload(payload, "list")); }
  function getRouteDetail(token, payload) { return placeRequest("adminGetRouteDetail", token, routeRequestPayload(payload, "detail")); }
  function createRoute(token, payload) { return placeRequest("createRoute", token, routeRequestPayload(payload, "create")); }
  function updateRoute(token, payload) { return placeRequest("updateRoute", token, routeRequestPayload(payload, "update")); }
  function deleteRoute(token, payload) { return placeRequest("deleteRoute", token, routeRequestPayload(payload, "delete")); }
  function getGallery(token, payload) { return placeRequest("adminGetGallery", token, galleryRequestPayload(payload, "list")); }
  function getGalleryDetail(token, payload) { return placeRequest("adminGetGalleryDetail", token, galleryRequestPayload(payload, "detail")); }
  function getGalleryMediaOptions(token, payload) { return placeRequest("adminGetGalleryMediaOptions", token, galleryMediaPayload(payload)); }
  function createGalleryItem(token, payload) { return placeRequest("createGalleryItem", token, galleryRequestPayload(payload, "create")); }
  function updateGalleryItem(token, payload) { return placeRequest("updateGalleryItem", token, galleryRequestPayload(payload, "update")); }
  function deleteGalleryItem(token, payload) { return placeRequest("deleteGalleryItem", token, galleryRequestPayload(payload, "delete")); }
  function getReviews(token, payload) { return placeRequest("adminGetReviews", token, reviewListPayload(payload)); }
  function getReviewDetail(token, payload) { const source=requestObject(payload,["review_id"],["review_id"],false);if(!validContentId(source.review_id))validationError();return placeRequest("adminGetReviewDetail",token,{review_id:source.review_id}); }
  function approveReview(token, payload) { return placeRequest("approveReview", token, reviewMutationPayload(payload, "moderate")); }
  function hideReview(token, payload) { return placeRequest("hideReview", token, reviewMutationPayload(payload, "moderate")); }
  function replyReview(token, payload) { return placeRequest("replyReview", token, reviewMutationPayload(payload, "reply")); }
  function clearReviewReply(token, payload) { return placeRequest("clearReviewReply", token, reviewMutationPayload(payload, "clear")); }
  function deleteReview(token, payload) { return placeRequest("deleteReview", token, reviewMutationPayload(payload, "delete")); }

  // ---- place photo uploads (task 11; server: MediaUploadService.gs) ----

  // Route photo uploads (phase 2a task 6; server: the route actions in MediaUploadService.gs) share every rule; only
  // the id field, the key folder, the per-item limit name and the per-item limit error differ (entity descriptors).
  const PLACE_UPLOADS = Object.freeze({ idKey: "place_id", folder: "places", limitKey: "per_place", limitCode: "LIMIT_PLACE", validId: (value) => validPlaceId(value) });
  const ROUTE_UPLOADS = Object.freeze({ idKey: "route_id", folder: "routes", limitKey: "per_route", limitCode: "LIMIT_ROUTE", validId: (value) => validContentId(value) });
  const PRODUCT_UPLOADS = Object.freeze({ idKey: "product_id", folder: "products", limitKey: "per_product", limitCode: "LIMIT_PRODUCT", validId: (value) => validContentId(value) }); // D36
  const EVENT_UPLOADS = Object.freeze({ idKey: "event_id", folder: "events", limitKey: "per_event", limitCode: "LIMIT_EVENT", validId: (value) => validContentId(value) }); // D37
  const GALLERY_UPLOADS = Object.freeze({ idKey: "media_id", folder: "gallery", limitKey: "per_gallery", limitCode: "LIMIT_GALLERY", validId: (value) => validContentId(value) }); // D38
  const UPLOAD_ACTION_KINDS = Object.freeze({
    adminGetPlaceUploads: ["list", PLACE_UPLOADS], adminUploadPlaceImage: ["upload", PLACE_UPLOADS], adminDeletePlaceUpload: ["delete", PLACE_UPLOADS],
    adminRetryPlaceUploadDeletes: ["pending", PLACE_UPLOADS], adminSavePlaceUploads: ["save", PLACE_UPLOADS], adminTestMediaStorage: ["probe", null],
    adminGetRouteUploads: ["list", ROUTE_UPLOADS], adminUploadRouteImage: ["upload", ROUTE_UPLOADS], adminDeleteRouteUpload: ["delete", ROUTE_UPLOADS],
    adminRetryRouteUploadDeletes: ["pending", ROUTE_UPLOADS], adminSaveRouteUploads: ["save", ROUTE_UPLOADS],
    adminGetProductUploads: ["list", PRODUCT_UPLOADS], adminUploadProductImage: ["upload", PRODUCT_UPLOADS], adminDeleteProductUpload: ["delete", PRODUCT_UPLOADS],
    adminRetryProductUploadDeletes: ["pending", PRODUCT_UPLOADS], adminSaveProductUploads: ["save", PRODUCT_UPLOADS],
    adminGetEventUploads: ["list", EVENT_UPLOADS], adminUploadEventImage: ["upload", EVENT_UPLOADS], adminDeleteEventUpload: ["delete", EVENT_UPLOADS],
    adminRetryEventUploadDeletes: ["pending", EVENT_UPLOADS], adminSaveEventUploads: ["save", EVENT_UPLOADS],
    adminGetGalleryUploads: ["list", GALLERY_UPLOADS], adminUploadGalleryImage: ["upload", GALLERY_UPLOADS], adminDeleteGalleryUpload: ["delete", GALLERY_UPLOADS],
    adminRetryGalleryUploadDeletes: ["pending", GALLERY_UPLOADS], adminSaveGalleryUploads: ["save", GALLERY_UPLOADS],
    adminGetGalleryOverview: ["galleryOverview", GALLERY_UPLOADS], adminReorderGallery: ["galleryOrder", GALLERY_UPLOADS],
    adminGetSiteImages: ["siteList", null], adminSetSiteImage: ["siteSet", null], adminClearSiteImage: ["siteClear", null], adminRetrySiteImageDeletes: ["pending", null]
  });
  const UPLOAD_ACTIONS = Object.freeze(Object.keys(UPLOAD_ACTION_KINDS));
  const UPLOAD_ERROR_CODES = Object.freeze(["VALIDATION_ERROR", "UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "CONFLICT", "UPLOAD_DISABLED", "LIMIT_DAILY", "STORAGE_ERROR", "BUSY", "OUTCOME_UNKNOWN", "SERVER_ERROR", "IMAGE_REJECTED"]);
  const IMAGE_REASONS = Object.freeze(["format", "exif", "width", "aspect", "size", "mismatch"]);
  const UPLOAD_ID_PATTERN = /^UPL-[A-Za-z0-9-]{1,64}$/;
  const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
  const AUDIT_STATUSES = Object.freeze(["recorded", "unconfirmed"]);
  const SAVE_CHANGES = Object.freeze(["MEDIA_REORDER", "MEDIA_SET_COVER", "MEDIA_CAPTION"]);
  const PROBE_STEPS = Object.freeze(["PUT", "EXISTS", "DELETE", "GONE"]);
  const MAX_PLACE_UPLOADS = 20;

  function uploadError(result, action) {
    const error = result && result.error;
    const reasonAllowed = error && error.code === "IMAGE_REJECTED";
    if (!exactKeys(result, ["ok", "error"]) || !(exactKeys(error, ["code", "message"]) || reasonAllowed && exactKeys(error, ["code", "message", "reason"])) ||
        typeof error.code !== "string" || typeof error.message !== "string") return safeError("MALFORMED_RESPONSE");
    if (error.code === "UNKNOWN_ACTION") return safeError("REDIRECT_BOUNCE");
    if (reasonAllowed && !IMAGE_REASONS.includes(error.reason)) return safeError("MALFORMED_RESPONSE");
    const entity = UPLOAD_ACTION_KINDS[action] && UPLOAD_ACTION_KINDS[action][1] || PLACE_UPLOADS;
    const failure = safeError(UPLOAD_ERROR_CODES.includes(error.code) || error.code === entity.limitCode ? error.code : "SERVER_ERROR");
    if (reasonAllowed) failure.reason = error.reason;
    return failure;
  }

  const nonNegativeInteger = (value) => Number.isSafeInteger(value) && value >= 0;
  const positiveInteger = (value) => Number.isSafeInteger(value) && value > 0;
  const caption = (value) => typeof value === "string" && validUnicodeLength(value, 0, 200);

  // Keys must be this item's: uploads/<places|routes|products|events|gallery>/<lower-case id>/<32 hex>-1600|800.<webp|jpg>, same stem.
  function safeUploadItem(value, ownerId, entity) {
    const keys = ["upload_id", entity.idKey, "sort_order", "is_cover", "format", "key_large", "key_small", "width_large", "height_large", "width_small", "height_small", "caption_th", "caption_en", "created_at"];
    if (typeof ownerId !== "string" || !exactKeys(value, keys) || typeof value.upload_id !== "string" || !UPLOAD_ID_PATTERN.test(value.upload_id) || value[entity.idKey] !== ownerId) return null;
    if (!nonNegativeInteger(value.sort_order) || typeof value.is_cover !== "boolean" || (value.format !== "webp" && value.format !== "jpeg")) return null;
    const extension = value.format === "jpeg" ? "jpg" : "webp";
    const prefix = "uploads/" + entity.folder + "/" + ownerId.toLowerCase() + "/";
    const large = new RegExp("^" + prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "([a-f0-9]{32})-1600\\." + extension + "$").exec(String(value.key_large));
    if (!large || value.key_small !== prefix + large[1] + "-800." + extension) return null;
    if (![value.width_large, value.height_large, value.width_small, value.height_small].every(positiveInteger)) return null;
    if (!caption(value.caption_th) || !caption(value.caption_en) || typeof value.created_at !== "string" || value.created_at.length > 40) return null;
    return Object.freeze(Object.assign({}, value));
  }

  // Site images (D35; server: SiteImageService.gs): one Hero photo and one logo mark, set on the Settings page.
  const SITE_SLOTS = Object.freeze(["hero", "logo"]);
  const SITE_EXTENSIONS = Object.freeze({ hero: Object.freeze({ webp: "webp", jpeg: "jpg" }), logo: Object.freeze({ png: "png" }) });

  function safeSiteImage(value, slot) {
    if (!SITE_SLOTS.includes(slot) || !exactKeys(value, ["upload_id", "slot", "format", "key_large", "key_small", "width_large", "height_large", "width_small", "height_small", "created_at"]) ||
        value.slot !== slot || typeof value.upload_id !== "string" || !UPLOAD_ID_PATTERN.test(value.upload_id) || !Object.hasOwn(SITE_EXTENSIONS[slot], String(value.format))) return null;
    const extension = SITE_EXTENSIONS[slot][value.format];
    const large = new RegExp("^uploads/site/" + slot + "/([a-f0-9]{32})-1600\\." + extension + "$").exec(String(value.key_large));
    if (!large || value.key_small !== "uploads/site/" + slot + "/" + large[1] + "-800." + extension) return null;
    if (![value.width_large, value.height_large, value.width_small, value.height_small].every(positiveInteger) || typeof value.created_at !== "string" || value.created_at.length > 40) return null;
    return Object.freeze(Object.assign({}, value));
  }

  function siteImageRequest(payload, withFiles) {
    const keys = withFiles ? ["slot", "format", "large_b64", "small_b64", "expected_id"] : ["slot", "expected_id"];
    const source = requestObject(payload, keys, keys, false);
    const idOk = typeof source.expected_id === "string" && UPLOAD_ID_PATTERN.test(source.expected_id) || withFiles && source.expected_id === null;
    if (!SITE_SLOTS.includes(source.slot) || !idOk) validationError();
    if (withFiles) {
      if (!Object.hasOwn(SITE_EXTENSIONS[source.slot], String(source.format))) validationError();
      for (const key of ["large_b64", "small_b64"]) if (typeof source[key] !== "string" || source[key].length % 4 !== 0 || !BASE64_PATTERN.test(source[key])) validationError();
    }
    return Object.fromEntries(keys.map((key) => [key, source[key]]));
  }

  function safeUploadItems(items, ownerId, entity) {
    if (!Array.isArray(items) || items.length > MAX_PLACE_UPLOADS) return null;
    const safe = items.map((entry) => safeUploadItem(entry, ownerId, entity));
    const ids = safe.map((entry) => entry && entry.upload_id);
    return safe.every(Boolean) && new Set(ids).size === ids.length ? safe : null;
  }

  function safeUploadResponse(action, data, payload) {
    const [kind, entity] = UPLOAD_ACTION_KINDS[action] || [];
    const ownerId = entity && payload && payload[entity.idKey];
    if (kind === "list") {
      if (!exactKeys(data, ["enabled", "can_write", "limits", "items", "delete_pending"]) || typeof data.enabled !== "boolean" || typeof data.can_write !== "boolean") return null;
      const limits = data.limits;
      if (!exactKeys(limits, [entity.limitKey, "daily_left", "max_bytes_large", "max_bytes_small"]) || !positiveInteger(limits[entity.limitKey]) || !nonNegativeInteger(limits.daily_left) ||
          !positiveInteger(limits.max_bytes_large) || !positiveInteger(limits.max_bytes_small) || !nonNegativeInteger(data.delete_pending)) return null;
      const items = safeUploadItems(data.items, ownerId, entity);
      return items && { enabled: data.enabled, can_write: data.can_write, limits: Object.assign({}, limits), items, delete_pending: data.delete_pending };
    }
    if (kind === "upload") {
      const duplicate = data && data.duplicate === true;
      const keys = duplicate ? ["item", "duplicate", "audit_status"] : ["item", "duplicate", "audit_status", "files_verified"];
      if (!exactKeys(data, keys) || typeof data.duplicate !== "boolean") return null;
      if (duplicate ? data.audit_status !== "not_needed" : !AUDIT_STATUSES.includes(data.audit_status) || typeof data.files_verified !== "boolean") return null;
      const item = safeUploadItem(data.item, ownerId, entity);
      return item && Object.assign({ item, duplicate: data.duplicate, audit_status: data.audit_status }, duplicate ? {} : { files_verified: data.files_verified });
    }
    if (kind === "galleryOverview") {
      if (!exactKeys(data, ["enabled", "can_write", "daily_left", "galleries", "published"]) || typeof data.enabled !== "boolean" || typeof data.can_write !== "boolean" ||
          !nonNegativeInteger(data.daily_left) || !Array.isArray(data.galleries) || !Array.isArray(data.published)) return null;
      const galleries = data.galleries.map((value) => {
        const cover = exactKeys(value, ["media_id", "count", "cover"]) && entity.validId(value.media_id) && positiveInteger(value.count) ? safeUploadItem(value.cover, value.media_id, entity) : null;
        return cover && { media_id: value.media_id, count: value.count, cover };
      });
      const published = data.published.map((value) => exactKeys(value, ["media_id", "title_th"]) && entity.validId(value.media_id) && typeof value.title_th === "string" ? { media_id: value.media_id, title_th: value.title_th } : null);
      return galleries.every(Boolean) && published.every(Boolean) ? { enabled: data.enabled, can_write: data.can_write, daily_left: data.daily_left, galleries, published } : null;
    }
    if (kind === "galleryOrder") {
      return exactKeys(data, ["count", "audit_status"]) && data.count === payload.order.length && AUDIT_STATUSES.includes(data.audit_status) ? { count: data.count, audit_status: data.audit_status } : null;
    }
    if (kind === "siteList") {
      if (!exactKeys(data, ["enabled", "can_write", "daily_left", "images", "delete_pending"]) || typeof data.enabled !== "boolean" || typeof data.can_write !== "boolean" ||
          !nonNegativeInteger(data.daily_left) || !nonNegativeInteger(data.delete_pending) || !exactKeys(data.images, SITE_SLOTS)) return null;
      const images = Object.fromEntries(SITE_SLOTS.map((slot) => [slot, data.images[slot] === null ? null : safeSiteImage(data.images[slot], slot)]));
      if (SITE_SLOTS.some((slot) => data.images[slot] !== null && !images[slot])) return null;
      return { enabled: data.enabled, can_write: data.can_write, daily_left: data.daily_left, images, delete_pending: data.delete_pending };
    }
    if (kind === "siteSet") {
      if (!exactKeys(data, ["item", "duplicate", "audit_status", "old_files_deleted"]) || typeof data.duplicate !== "boolean" || typeof data.old_files_deleted !== "boolean" ||
          (data.duplicate ? data.audit_status !== "not_needed" : !AUDIT_STATUSES.includes(data.audit_status))) return null;
      const item = safeSiteImage(data.item, payload && payload.slot);
      return item && { item, duplicate: data.duplicate, audit_status: data.audit_status, old_files_deleted: data.old_files_deleted };
    }
    if (kind === "siteClear") {
      return exactKeys(data, ["cleared", "audit_status", "old_files_deleted"]) && data.cleared === true && AUDIT_STATUSES.includes(data.audit_status) && typeof data.old_files_deleted === "boolean"
        ? { cleared: true, audit_status: data.audit_status, old_files_deleted: data.old_files_deleted } : null;
    }
    if (kind === "delete") {
      return exactKeys(data, ["deleted", "file_deleted", "audit_status"]) && data.deleted === true && typeof data.file_deleted === "boolean" && AUDIT_STATUSES.includes(data.audit_status)
        ? { deleted: true, file_deleted: data.file_deleted, audit_status: data.audit_status } : null;
    }
    if (kind === "pending") {
      return exactKeys(data, ["retried", "still_pending"]) && nonNegativeInteger(data.retried) && nonNegativeInteger(data.still_pending) && data.still_pending <= data.retried
        ? { retried: data.retried, still_pending: data.still_pending } : null;
    }
    if (kind === "save") {
      if (!exactKeys(data, ["items", "changed", "audit_status"]) || !Array.isArray(data.changed) || !data.changed.every((entry) => SAVE_CHANGES.includes(entry))) return null;
      if (data.changed.length ? !AUDIT_STATUSES.includes(data.audit_status) : data.audit_status !== "not_needed") return null;
      const items = safeUploadItems(data.items, ownerId, entity);
      return items && { items, changed: data.changed.slice(), audit_status: data.audit_status };
    }
    if (kind === "probe") {
      // events (task 15, 5 Nov): the last storage events, newest first; optional so an older backend still works.
      const hasEvents = exactKeys(data, ["ok", "steps", "events"]);
      if (!hasEvents && !exactKeys(data, ["ok", "steps"]) || typeof data.ok !== "boolean" || !Array.isArray(data.steps) || data.steps.length > PROBE_STEPS.length) return null;
      const events = hasEvents ? safeStorageEvents(data.events) : null;
      if (hasEvents && !events) return null;
      const steps = data.steps.map((step) => exactKeys(step, ["step", "status", "ok"]) && PROBE_STEPS.includes(step.step) && typeof step.ok === "boolean" &&
        (Number.isSafeInteger(step.status) && step.status >= 100 && step.status <= 599 || step.status === "CONFIG" || step.status === "NETWORK") ? { step: step.step, status: step.status, ok: step.ok } : null);
      return steps.every(Boolean) ? { ok: data.ok, steps, events } : null;
    }
    return null;
  }

  // Exactly { at, step, attempts, ok, ms } per event, at most 20: never a key, URL or anything else.
  function safeStorageEvents(value) {
    if (!Array.isArray(value) || value.length > 20) return null;
    const events = value.map((entry) => exactKeys(entry, ["at", "step", "attempts", "ok", "ms"]) &&
      typeof entry.at === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.at) && Number.isFinite(Date.parse(entry.at)) &&
      typeof entry.step === "string" && /^(?:PUT|DELETE|HEAD) (?:1600|800|health)$/.test(entry.step) &&
      typeof entry.attempts === "string" && /^(?:[1-5][0-9]{2}|network)(?:, (?:[1-5][0-9]{2}|network)){0,2}$/.test(entry.attempts) &&
      typeof entry.ok === "boolean" && Number.isSafeInteger(entry.ms) && entry.ms >= 0 && entry.ms <= 600000
      ? { at: entry.at, step: entry.step, attempts: entry.attempts, ok: entry.ok, ms: entry.ms } : null);
    return events.every(Boolean) ? events : null;
  }

  function uploadIdList(value) {
    if (!Array.isArray(value) || value.length > MAX_PLACE_UPLOADS || !value.every((id) => typeof id === "string" && UPLOAD_ID_PATTERN.test(id)) || new Set(value).size !== value.length) validationError();
    return value.slice();
  }

  function ownerOnly(payload, entity) {
    const source = requestObject(payload, [entity.idKey], [entity.idKey], false);
    if (!entity.validId(source[entity.idKey])) validationError();
    return { [entity.idKey]: source[entity.idKey] };
  }

  function uploadImageRequest(payload, entity) {
    const id = entity.idKey;
    const source = requestObject(payload, [id, "format", "large_b64", "small_b64", "caption_th", "caption_en"], [id, "format", "large_b64", "small_b64"], false);
    if (!entity.validId(source[id]) || (source.format !== "webp" && source.format !== "jpeg")) validationError();
    for (const key of ["large_b64", "small_b64"]) if (typeof source[key] !== "string" || source[key].length % 4 !== 0 || !BASE64_PATTERN.test(source[key])) validationError();
    for (const key of ["caption_th", "caption_en"]) if (source[key] !== undefined && !caption(source[key])) validationError();
    const request = { [id]: source[id], format: source.format, large_b64: source.large_b64, small_b64: source.small_b64 };
    if (source.caption_th !== undefined) request.caption_th = source.caption_th;
    if (source.caption_en !== undefined) request.caption_en = source.caption_en;
    return request;
  }

  function deleteUploadRequest(payload, entity) {
    const id = entity.idKey;
    const source = requestObject(payload, [id, "upload_id", "expected_ids"], [id, "upload_id", "expected_ids"], false);
    if (!entity.validId(source[id]) || typeof source.upload_id !== "string" || !UPLOAD_ID_PATTERN.test(source.upload_id)) validationError();
    return { [id]: source[id], upload_id: source.upload_id, expected_ids: uploadIdList(source.expected_ids) };
  }

  function saveUploadsRequest(payload, entity) {
    const id = entity.idKey;
    const source = requestObject(payload, [id, "expected_ids", "order", "cover_id", "captions"], [id, "expected_ids", "order", "cover_id", "captions"], false);
    if (!entity.validId(source[id])) validationError();
    const expected = uploadIdList(source.expected_ids), order = uploadIdList(source.order);
    if (order.length !== expected.length || !order.every((entry) => expected.includes(entry))) validationError();
    if (source.cover_id !== null && !order.includes(source.cover_id)) validationError();
    const captions = source.captions;
    if (!captions || Array.isArray(captions) || typeof captions !== "object") validationError();
    const safeCaptions = {};
    for (const uploadId of Object.keys(captions)) {
      const entry = captions[uploadId];
      if (!order.includes(uploadId) || !exactKeys(entry, ["th", "en"]) || !caption(entry.th) || !caption(entry.en)) validationError();
      safeCaptions[uploadId] = { th: entry.th, en: entry.en };
    }
    return { [id]: source[id], expected_ids: expected, order, cover_id: source.cover_id, captions: safeCaptions };
  }

  function getPlaceUploads(token, payload) { return placeRequest("adminGetPlaceUploads", token, ownerOnly(payload, PLACE_UPLOADS)); }
  function uploadPlaceImage(token, payload) { return placeRequest("adminUploadPlaceImage", token, uploadImageRequest(payload, PLACE_UPLOADS)); }
  function deletePlaceUpload(token, payload) { return placeRequest("adminDeletePlaceUpload", token, deleteUploadRequest(payload, PLACE_UPLOADS)); }
  function retryPlaceUploadDeletes(token, payload) { return placeRequest("adminRetryPlaceUploadDeletes", token, ownerOnly(payload, PLACE_UPLOADS)); }
  function savePlaceUploads(token, payload) { return placeRequest("adminSavePlaceUploads", token, saveUploadsRequest(payload, PLACE_UPLOADS)); }

  function getRouteUploads(token, payload) { return placeRequest("adminGetRouteUploads", token, ownerOnly(payload, ROUTE_UPLOADS)); }
  function uploadRouteImage(token, payload) { return placeRequest("adminUploadRouteImage", token, uploadImageRequest(payload, ROUTE_UPLOADS)); }
  function deleteRouteUpload(token, payload) { return placeRequest("adminDeleteRouteUpload", token, deleteUploadRequest(payload, ROUTE_UPLOADS)); }
  function retryRouteUploadDeletes(token, payload) { return placeRequest("adminRetryRouteUploadDeletes", token, ownerOnly(payload, ROUTE_UPLOADS)); }
  function saveRouteUploads(token, payload) { return placeRequest("adminSaveRouteUploads", token, saveUploadsRequest(payload, ROUTE_UPLOADS)); }

  function getProductUploads(token, payload) { return placeRequest("adminGetProductUploads", token, ownerOnly(payload, PRODUCT_UPLOADS)); }
  function uploadProductImage(token, payload) { return placeRequest("adminUploadProductImage", token, uploadImageRequest(payload, PRODUCT_UPLOADS)); }
  function deleteProductUpload(token, payload) { return placeRequest("adminDeleteProductUpload", token, deleteUploadRequest(payload, PRODUCT_UPLOADS)); }
  function retryProductUploadDeletes(token, payload) { return placeRequest("adminRetryProductUploadDeletes", token, ownerOnly(payload, PRODUCT_UPLOADS)); }
  function saveProductUploads(token, payload) { return placeRequest("adminSaveProductUploads", token, saveUploadsRequest(payload, PRODUCT_UPLOADS)); }
  function getEventUploads(token, payload) { return placeRequest("adminGetEventUploads", token, ownerOnly(payload, EVENT_UPLOADS)); }
  function uploadEventImage(token, payload) { return placeRequest("adminUploadEventImage", token, uploadImageRequest(payload, EVENT_UPLOADS)); }
  function deleteEventUpload(token, payload) { return placeRequest("adminDeleteEventUpload", token, deleteUploadRequest(payload, EVENT_UPLOADS)); }
  function retryEventUploadDeletes(token, payload) { return placeRequest("adminRetryEventUploadDeletes", token, ownerOnly(payload, EVENT_UPLOADS)); }
  function saveEventUploads(token, payload) { return placeRequest("adminSaveEventUploads", token, saveUploadsRequest(payload, EVENT_UPLOADS)); }

  function testMediaStorage(token) { return placeRequest("adminTestMediaStorage", token, {}); }

  // Galleries (D38): named sets of photos. The overview has every cover, the photo counts and the published order.
  function getGalleryOverview(token) { return placeRequest("adminGetGalleryOverview", token, {}); }
  function getGalleryUploads(token, payload) { return placeRequest("adminGetGalleryUploads", token, ownerOnly(payload, GALLERY_UPLOADS)); }
  function saveGalleryUploads(token, payload) { return placeRequest("adminSaveGalleryUploads", token, saveUploadsRequest(payload, GALLERY_UPLOADS)); }
  function uploadGalleryImage(token, payload) { return placeRequest("adminUploadGalleryImage", token, uploadImageRequest(payload, GALLERY_UPLOADS)); }
  function deleteGalleryUpload(token, payload) { return placeRequest("adminDeleteGalleryUpload", token, deleteUploadRequest(payload, GALLERY_UPLOADS)); }
  function retryGalleryUploadDeletes(token, payload) { return placeRequest("adminRetryGalleryUploadDeletes", token, ownerOnly(payload, GALLERY_UPLOADS)); }
  function reorderGallery(token, payload) {
    const source = requestObject(payload, ["expected", "order"], ["expected", "order"], false);
    for (const ids of [source.expected, source.order]) if (!Array.isArray(ids) || !ids.length || ids.length > 1000 || !ids.every(validContentId) || new Set(ids).size !== ids.length) validationError();
    if (source.expected.slice().sort().join() !== source.order.slice().sort().join()) validationError();
    return placeRequest("adminReorderGallery", token, { expected: source.expected.slice(), order: source.order.slice() });
  }

  function getSiteImages(token) { return placeRequest("adminGetSiteImages", token, {}); }
  function setSiteImage(token, payload) { return placeRequest("adminSetSiteImage", token, siteImageRequest(payload, true)); }
  function clearSiteImage(token, payload) { return placeRequest("adminClearSiteImage", token, siteImageRequest(payload, false)); }
  function retrySiteImageDeletes(token) { return placeRequest("adminRetrySiteImageDeletes", token, {}); }

  global.TakhunAdminApi = Object.freeze({
    login, validateSession, logout, getDashboard, getPlaces, getPlaceDetail, getPlaceMediaOptions, inspectPlaceDependencies,
    createPlace, savePlaceDraft, publishPlace, unpublishPlace, archivePlace, restorePlace,
    getProducts, getProductDetail, createProduct, updateProduct, deleteProduct,
    getEvents, getEventDetail, createEvent, updateEvent, deleteEvent,
    getRoutes, getRouteDetail, createRoute, updateRoute, deleteRoute,
    getGallery, getGalleryDetail, getGalleryMediaOptions, createGalleryItem, updateGalleryItem, deleteGalleryItem,
    getReviews, getReviewDetail, approveReview, hideReview, replyReview, clearReviewReply, deleteReview,
    getSettings, updateSettings,
    getPlaceUploads, uploadPlaceImage, deletePlaceUpload, retryPlaceUploadDeletes, savePlaceUploads, testMediaStorage,
    getRouteUploads, uploadRouteImage, deleteRouteUpload, retryRouteUploadDeletes, saveRouteUploads,
    getProductUploads, uploadProductImage, deleteProductUpload, retryProductUploadDeletes, saveProductUploads,
    getEventUploads, uploadEventImage, deleteEventUpload, retryEventUploadDeletes, saveEventUploads,
    getGalleryUploads, uploadGalleryImage, deleteGalleryUpload, retryGalleryUploadDeletes, saveGalleryUploads, getGalleryOverview, reorderGallery,
    getSiteImages, setSiteImage, clearSiteImage, retrySiteImageDeletes
  });
})(window);
