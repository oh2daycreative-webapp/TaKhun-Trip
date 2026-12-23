// Public read of uploaded photos: places (spec v5.2 task 7, T6, T12, D6, D12, D20) and routes (spec v6.0 D31).
// GET ?action=getPlaceUploads
//   no place_id: { covers: { <place_id>: photo } }           covers of published places (cards, map, home)
//   place_id:    { place_id, cover: photo|null, gallery: [] } one published place (detail page)
// GET ?action=getRouteUploads (phase 2a)
//   no route_id: { covers: { <route_id>: photo } }           covers of published routes (cards, home, search)
//   route_id:    { route_id, cover: photo|null, gallery: [] } one published route (detail page)
// GET ?action=getProductUploads (phase 2b-1, D36) and getEventUploads (2b-2, D37): the same two modes with product_id
// or event_id. A product or event without a chosen main
// photo uses its first photo (firstIsCover), so one with photos never shows the placeholder.
// GET ?action=getGalleryUploads (2b-3, D38): the same with media_id; the list also has counts: { <media_id>: photos }.
// photo = { format, key_large, key_small, width, height, width_small, height_small, caption_th, caption_en }.
// Only file keys (the site builds URLs from its own MEDIA_ORIGIN) and only keys that pass the R2 allowlist for that
// item. A missing media_uploads sheet gives an empty result, so the site works exactly as before (C2). The
// getPlaceUploads answer is frozen byte for byte (scripts/test-media-upload-golden.js).
// Cache: answers live under a random generation id shared by places and routes; writers remove the id under their
// lock after a verified write (MediaUploadPublicService_invalidateUnderLock_), so a reader that loaded older data can
// only have cached it under a dead id. Cache errors never break the read. No top-level service calls: safe in any
// load order.

var MediaUploadPublicService_GENERATION_KEY_ = "media-uploads-public-generation-v1";
var MediaUploadPublicService_CACHE_PREFIX_ = "media-uploads-public";
var MediaUploadPublicService_TTL_SECONDS_ = 300;
var MediaUploadPublicService_PLACE_ID_PATTERN_ = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
// sheet + idColumn: where "published" is read; folder: the item's R2 key folder; idKey: answer field; scope: cache
// scope prefix (places keep "" so their cache keys are unchanged; ":" never occurs in an id, so scopes cannot collide).
var MediaUploadPublicService_PLACES_ = { type: "place", sheet: "places", idColumn: "place_id", folder: "places", idKey: "place_id", scope: "" };
var MediaUploadPublicService_ROUTES_ = { type: "route", sheet: "routes", idColumn: "route_id", folder: "routes", idKey: "route_id", scope: "route:" };
var MediaUploadPublicService_PRODUCTS_ = { type: "product", sheet: "products", idColumn: "product_id", folder: "products", idKey: "product_id", scope: "product:", firstIsCover: true };
var MediaUploadPublicService_EVENTS_ = { type: "event", sheet: "events", idColumn: "event_id", folder: "events", idKey: "event_id", scope: "event:", firstIsCover: true };
var MediaUploadPublicService_GALLERY_ = { type: "gallery", sheet: "gallery", idColumn: "media_id", folder: "gallery", idKey: "media_id", scope: "gallery:", coverIsFirst: true, withCounts: true };

function MediaUploadPublicService_cacheKey_(scope) {
  var cache = CacheService.getScriptCache();
  var generation = cache.get(MediaUploadPublicService_GENERATION_KEY_);
  if (typeof generation !== "string" || !/^[a-f0-9-]{36}$/.test(generation)) {
    generation = Utilities.getUuid();
    cache.put(MediaUploadPublicService_GENERATION_KEY_, generation, 21600);
  }
  return MediaUploadPublicService_CACHE_PREFIX_ + ":" + generation + ":" + scope;
}

// Writers call this under the script lock, after their write is verified. Never throws (worst case: data up to
// 300 s old).
function MediaUploadPublicService_invalidateUnderLock_() {
  try { CacheService.getScriptCache().remove(MediaUploadPublicService_GENERATION_KEY_); } catch (_cacheError) { /* stale <= TTL */ }
}

function MediaUploadPublicService_photo_(values) {
  var unescape = function (value) { return String(value === undefined || value === null ? "" : value).replace(/^'(?=[=+\-@])/, ""); };
  return {
    format: values.format, key_large: values.key_large, key_small: values.key_small,
    width: Number(values.width_large), height: Number(values.height_large),
    width_small: Number(values.width_small), height_small: Number(values.height_small),
    caption_th: unescape(values.caption_th), caption_en: unescape(values.caption_en)
  };
}

function MediaUploadPublicService_validRow_(values, kind) {
  var prefix = "uploads/" + (kind || MediaUploadPublicService_PLACES_).folder + "/" + String(values.entity_id).toLowerCase() + "/";
  var ok = [values.key_large, values.key_small].every(function (key) {
    try { R2SigV4_assertKey_(key); } catch (_keyError) { return false; }
    return key.indexOf(prefix) === 0;
  });
  return ok && (values.format === "webp" || values.format === "jpeg") &&
    [values.width_large, values.height_large, values.width_small, values.height_small].every(function (value) { return /^[1-9][0-9]{0,4}$/.test(String(value)); });
}

// Active, valid photo rows of published items of one kind, grouped by id and sorted by sort_order.
function MediaUploadPublicService_load_(kind) {
  kind = kind || MediaUploadPublicService_PLACES_;
  var published = Object.create(null);
  var uploads;
  try {
    SheetService_readTable_(kind.sheet, [kind.idColumn, "status"]).rows.forEach(function (entry) {
      if (entry.values.status === "published") published[entry.values[kind.idColumn]] = true;
    });
    uploads = SheetService_readTable_(MediaUploadSchema_SHEET_NAME_, MediaUploadSchema_HEADERS_).rows;
  } catch (_readError) {
    return Object.create(null);
  }
  var byId = Object.create(null);
  uploads.forEach(function (entry) {
    var values = entry.values;
    if (values.entity_type !== kind.type || values.status !== "active" || !published[values.entity_id] || !MediaUploadPublicService_validRow_(values, kind)) return;
    (byId[values.entity_id] = byId[values.entity_id] || []).push(entry);
  });
  Object.keys(byId).forEach(function (id) {
    byId[id].sort(function (left, right) {
      return (Number(left.values.sort_order) || 0) - (Number(right.values.sort_order) || 0) || left.sourceRowNumber - right.sourceRowNumber;
    });
  });
  return byId;
}

function MediaUploadPublicService_cover_(rows, kind) {
  if (kind.coverIsFirst) return rows[0]; // D38: the first photo is always the cover
  return rows.filter(function (entry) { return entry.values.is_cover === "true"; })[0] || (kind.firstIsCover ? rows[0] : undefined);
}

function MediaUploadPublicService_build_(placeId, kind) {
  kind = kind || MediaUploadPublicService_PLACES_;
  var byId = MediaUploadPublicService_load_(kind);
  if (placeId) {
    var rows = byId[placeId] || [];
    var cover = MediaUploadPublicService_cover_(rows, kind);
    var detail = {};
    detail[kind.idKey] = placeId;
    detail.cover = cover ? MediaUploadPublicService_photo_(cover.values) : null;
    detail.gallery = rows.map(function (entry) { return MediaUploadPublicService_photo_(entry.values); });
    return detail;
  }
  var covers = {};
  Object.keys(byId).forEach(function (id) {
    var cover = MediaUploadPublicService_cover_(byId[id], kind);
    if (cover) covers[id] = MediaUploadPublicService_photo_(cover.values);
  });
  if (!kind.withCounts) return { covers: covers };
  var counts = {};
  Object.keys(byId).forEach(function (id) { counts[id] = byId[id].length; });
  return { covers: covers, counts: counts };
}

function MediaUploadPublicService_read_(kind, raw) {
  if (raw && !MediaUploadPublicService_PLACE_ID_PATTERN_.test(raw)) {
    return { ok: false, error: { code: "VALIDATION_ERROR", message: "พารามิเตอร์ไม่ถูกต้อง" } };
  }
  var cache = null, key = null;
  try {
    cache = CacheService.getScriptCache();
    key = MediaUploadPublicService_cacheKey_(kind.scope + (raw || "*"));
    var cached = cache.get(key);
    if (cached) {
      var parsed = JSON.parse(cached);
      if (parsed && parsed.ok === true && parsed.data) return parsed;
    }
  } catch (_cacheReadError) {
    cache = null;
  }
  var response = { ok: true, data: MediaUploadPublicService_build_(raw, kind), message: "success" };
  try { if (cache && key) cache.put(key, JSON.stringify(response), MediaUploadPublicService_TTL_SECONDS_); } catch (_cacheWriteError) { /* uncached is fine */ }
  return response;
}

function getPlaceUploads_(parameters) {
  var raw = parameters && parameters.place_id !== undefined && parameters.place_id !== null ? String(parameters.place_id).trim() : "";
  return MediaUploadPublicService_read_(MediaUploadPublicService_PLACES_, raw);
}

function getRouteUploads_(parameters) {
  var raw = parameters && parameters.route_id !== undefined && parameters.route_id !== null ? String(parameters.route_id).trim() : "";
  return MediaUploadPublicService_read_(MediaUploadPublicService_ROUTES_, raw);
}

function getProductUploads_(parameters) {
  var raw = parameters && parameters.product_id !== undefined && parameters.product_id !== null ? String(parameters.product_id).trim() : "";
  return MediaUploadPublicService_read_(MediaUploadPublicService_PRODUCTS_, raw);
}

function getEventUploads_(parameters) {
  var raw = parameters && parameters.event_id !== undefined && parameters.event_id !== null ? String(parameters.event_id).trim() : "";
  return MediaUploadPublicService_read_(MediaUploadPublicService_EVENTS_, raw);
}

function getGalleryUploads_(parameters) {
  var raw = parameters && parameters.media_id !== undefined && parameters.media_id !== null ? String(parameters.media_id).trim() : "";
  return MediaUploadPublicService_read_(MediaUploadPublicService_GALLERY_, raw);
}
