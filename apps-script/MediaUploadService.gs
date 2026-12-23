// Admin photo uploads: places (spec v5.2, phase 1) and routes (spec v6.0 D31, phase 2a). One implementation; each
// kind of item is described by an entity descriptor (MediaUploadService_PLACE_ / MediaUploadService_ROUTE_). The place
// actions keep their names, payloads and responses (frozen by scripts/test-media-upload-golden.js).
// R2 is never called while the script lock is held (T8). No top-level service calls: safe in any load order.

var MediaUploadService_WRITE_ROLES_ = ["super_admin", "editor"];
// idKey: payload / response field; sheet + idColumn: where the item must exist; folder: R2 key folder; closed: statuses
// that refuse upload and save (read, delete and retry always work, C4); limitCode: the per-item limit error.
var MediaUploadService_PLACE_ = { type: "place", idKey: "place_id", sheet: "places", idColumn: "place_id", folder: "places", closed: ["archived"], limitCode: "LIMIT_PLACE", limitKey: "per_place" };
var MediaUploadService_ROUTE_ = { type: "route", idKey: "route_id", sheet: "routes", idColumn: "route_id", folder: "routes", closed: ["archived", "deleted"], limitCode: "LIMIT_ROUTE", limitKey: "per_route" };
// D36, D37: limit = active photos per product or event (places and routes use MediaUploadSchema_PER_PLACE_LIMIT_).
var MediaUploadService_PRODUCT_ = { type: "product", idKey: "product_id", sheet: "products", idColumn: "product_id", folder: "products", closed: ["archived", "deleted"], limitCode: "LIMIT_PRODUCT", limitKey: "per_product", limit: 10 };
var MediaUploadService_EVENT_ = { type: "event", idKey: "event_id", sheet: "events", idColumn: "event_id", folder: "events", closed: ["archived", "deleted"], limitCode: "LIMIT_EVENT", limitKey: "per_event", limit: 10 };
// D38: one gallery item shows one photo. The limit is 2 only so a new photo can be stored before the old one is removed.
var MediaUploadService_GALLERY_ = { type: "gallery", idKey: "media_id", sheet: "gallery", idColumn: "media_id", folder: "gallery", closed: ["archived", "deleted"], limitCode: "LIMIT_GALLERY", limitKey: "per_item", limit: 2 };
var MediaUploadService_PLACE_ID_PATTERN_ = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
var MediaUploadService_UPLOAD_KEYS_ = ["place_id", "format", "large_b64", "small_b64"];
var MediaUploadService_UPLOAD_OPTIONAL_KEYS_ = ["caption_th", "caption_en"];
var MediaUploadService_BANGKOK_OFFSET_MS_ = 7 * 60 * 60 * 1000;
var MediaUploadService_AUDIT_HEADERS_ = ["log_id", "admin_id", "action", "entity_type", "entity_id", "description", "created_at", "audit_id", "actor_admin_id", "occurred_at"];
var MediaUploadService_MESSAGES_ = {
  UNAUTHORIZED: "กรุณาเข้าสู่ระบบ",
  FORBIDDEN: "คุณไม่มีสิทธิ์ดำเนินการนี้",
  VALIDATION_ERROR: "ข้อมูลคำขอไม่ถูกต้อง",
  NOT_FOUND: "ไม่พบสถานที่หรือรูปนี้",
  CONFLICT: "รายการรูปถูกแก้ไขแล้ว กรุณาโหลดรายการล่าสุด",
  UPLOAD_DISABLED: "ปิดการอัปโหลดรูปอยู่ในขณะนี้",
  LIMIT_PLACE: "สถานที่นี้มีรูปครบ 20 รูปแล้ว ลบรูปเดิมก่อนจึงจะเพิ่มได้",
  LIMIT_DAILY: "วันนี้อัปโหลดรูปครบจำนวนที่กำหนดแล้ว กรุณาลองใหม่พรุ่งนี้",
  STORAGE_ERROR: "ไม่ได้บันทึกข้อมูล: เชื่อมต่อที่เก็บรูปไม่สำเร็จ",
  BUSY: "ไม่ได้บันทึกข้อมูล: ระบบกำลังบันทึกงานอื่น กรุณาลองใหม่อีกครั้ง",
  OUTCOME_UNKNOWN: "ไม่แน่ใจผล · กรุณาโหลดรายการรูปใหม่เพื่อตรวจ ไม่ต้องส่งซ้ำ",
  SERVER_ERROR: "เกิดข้อผิดพลาดของระบบ"
};
// Route answers use route wording; every other message is shared with places.
var MediaUploadService_ROUTE_MESSAGES_ = {
  NOT_FOUND: "ไม่พบเส้นทางหรือรูปนี้",
  LIMIT_ROUTE: "เส้นทางนี้มีรูปครบ 20 รูปแล้ว ลบรูปเดิมก่อนจึงจะเพิ่มได้"
};
var MediaUploadService_PRODUCT_MESSAGES_ = {
  NOT_FOUND: "ไม่พบสินค้าหรือรูปนี้",
  LIMIT_PRODUCT: "สินค้านี้มีรูปครบ 10 รูปแล้ว ลบรูปเดิมก่อนจึงจะเพิ่มได้"
};
var MediaUploadService_EVENT_MESSAGES_ = {
  NOT_FOUND: "ไม่พบกิจกรรมหรือรูปนี้",
  LIMIT_EVENT: "กิจกรรมนี้มีรูปครบ 10 รูปแล้ว ลบรูปเดิมก่อนจึงจะเพิ่มได้"
};
var MediaUploadService_GALLERY_MESSAGES_ = {
  NOT_FOUND: "ไม่พบรายการแกลเลอรีหรือรูปนี้",
  LIMIT_GALLERY: "รายการนี้มีรูปเก่าค้างอยู่ ลบรูปเก่าก่อนจึงจะเปลี่ยนรูปได้"
};
var MediaUploadService_IMAGE_REASONS_ = {
  IMAGE_FORMAT: ["format", "ไฟล์ต้องเป็นรูป WebP หรือ JPEG"],
  IMAGE_EXIF: ["exif", "รูปยังมีข้อมูลแฝง (EXIF/GPS) กรุณาเลือกรูปใหม่"],
  IMAGE_WIDTH: ["width", "รูปต้องกว้างอย่างน้อย 1000 px"],
  IMAGE_ASPECT: ["aspect", "รูปยาวหรือกว้างเกิน 4:1 กรุณาครอปรูปก่อนอัปโหลด"],
  IMAGE_SIZE: ["size", "ไฟล์รูปใหญ่เกินกำหนด"],
  IMAGE_MISMATCH: ["mismatch", "ไฟล์รูปไม่ตรงกัน กรุณาเลือกรูปใหม่"]
};

// ---- 5a helpers ----

// Keys for one photo: uploads/<places|routes|products|events|gallery>/<lower-case id>/<first 32 hex of SHA-256 of the large file>-(1600|800).<ext>.
function MediaUploadService_entityKeys_(entity, id, sha256, format) {
  var segment = String(id).toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(segment) || !/^[a-f0-9]{64}$/.test(sha256) || (format !== "webp" && format !== "jpeg")) {
    throw new Error("VALIDATION_ERROR");
  }
  var stem = "uploads/" + entity.folder + "/" + segment + "/" + sha256.slice(0, 32);
  var ext = format === "jpeg" ? "jpg" : "webp";
  return { large: stem + "-1600." + ext, small: stem + "-800." + ext };
}

function MediaUploadService_keys_(placeId, sha256, format) {
  return MediaUploadService_entityKeys_(MediaUploadService_PLACE_, placeId, sha256, format);
}

// Thailand has no daylight saving time: Bangkok day = UTC + 7 h.
function MediaUploadService_bangkokDay_(iso) {
  var time = Date.parse(iso);
  if (typeof iso !== "string" || !isFinite(time)) return "";
  return new Date(time + MediaUploadService_BANGKOK_OFFSET_MS_).toISOString().slice(0, 10);
}

function MediaUploadService_caption_(value) {
  if (value === undefined) return "";
  if (typeof value !== "string" || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) throw new Error("VALIDATION_ERROR");
  var text = value.trim();
  if (Array.from(text).length > MediaUploadSchema_CAPTION_MAX_) throw new Error("VALIDATION_ERROR");
  return text;
}

// Validates the upload payload shape. Base64 strings longer than the byte caps allow are refused here (IMAGE_SIZE),
// before any decoding.
function MediaUploadService_uploadPayload_(payload) {
  return MediaUploadService_entityUploadPayload_(MediaUploadService_PLACE_, payload);
}

// Same as above for any entity: the id field is entity.idKey. The result keeps that field name.
function MediaUploadService_entityUploadPayload_(entity, payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("VALIDATION_ERROR");
  var keys = Object.keys(payload);
  var required = [entity.idKey].concat(MediaUploadService_UPLOAD_KEYS_.slice(1));
  var allowed = required.concat(MediaUploadService_UPLOAD_OPTIONAL_KEYS_);
  if (keys.some(function (key) { return allowed.indexOf(key) === -1; }) ||
      required.some(function (key) { return keys.indexOf(key) === -1; })) {
    throw new Error("VALIDATION_ERROR");
  }
  var id = payload[entity.idKey];
  if (typeof id !== "string" || !MediaUploadService_PLACE_ID_PATTERN_.test(id) ||
      MediaUploadSchema_FORMATS_.indexOf(payload.format) === -1 ||
      typeof payload.large_b64 !== "string" || !payload.large_b64 || typeof payload.small_b64 !== "string" || !payload.small_b64) {
    throw new Error("VALIDATION_ERROR");
  }
  var captionTh = MediaUploadService_caption_(payload.caption_th);
  var captionEn = MediaUploadService_caption_(payload.caption_en);
  if (payload.large_b64.length > Math.ceil(MediaImageCheck_MAX_LARGE_BYTES_ / 3) * 4 ||
      payload.small_b64.length > Math.ceil(MediaImageCheck_MAX_SMALL_BYTES_ / 3) * 4) {
    throw new Error("IMAGE_SIZE");
  }
  var result = {};
  result[entity.idKey] = id;
  result.format = payload.format; result.large_b64 = payload.large_b64; result.small_b64 = payload.small_b64;
  result.caption_th = captionTh; result.caption_en = captionEn;
  return result;
}

// T5: text starting with = + - @ is written with a leading apostrophe; the sheet may consume it, so verification
// accepts either form.
function MediaUploadService_storedText_(value) {
  return /^[=+\-@]/.test(value) ? "'" + value : value;
}

function MediaUploadService_sameText_(actual, intended) {
  return actual === intended || (typeof actual === "string" && actual === "'" + intended && /^[=+\-@]/.test(intended));
}

// Makes sure the destination row exists and is plain text before a write. The owner-run sheet setup formats the
// sheet's initial 1000 rows @; row 1001+ does not exist until added, and added rows may not be @.
function MediaUploadService_prepareRow_(sheet, rowNumber, columns) {
  var maxRows = sheet.getMaxRows();
  if (rowNumber > maxRows) sheet.insertRowsAfter(maxRows, rowNumber - maxRows);
  var range = sheet.getRange(rowNumber, 1, 1, columns);
  var formats = range.getNumberFormats()[0];
  if (formats.some(function (format) { return format !== "@"; })) {
    range.setNumberFormat("@");
    if (range.getNumberFormats()[0].some(function (format) { return format !== "@"; })) throw new Error("MEDIA_UPLOADS_FORMAT");
  }
}

// ---- 5b: upload action ----

// overrides (optional): entity-specific messages (routes), consulted before the shared ones.
function MediaUploadService_response_(code, reason, overrides) {
  if (reason) {
    var image = MediaUploadService_IMAGE_REASONS_[reason];
    return { ok: false, error: { code: "IMAGE_REJECTED", reason: image[0], message: image[1] } };
  }
  var has = Object.prototype.hasOwnProperty;
  var extra = overrides || {};
  var known = has.call(extra, code) || has.call(MediaUploadService_MESSAGES_, code) ? code : "SERVER_ERROR";
  return { ok: false, error: { code: known, message: has.call(extra, known) ? extra[known] : MediaUploadService_MESSAGES_[known] } };
}

// Auth + write role, then the operation. Errors become fixed codes with Thai messages; nothing else leaks.
function MediaUploadService_executeWrite_(token, operation, overrides) {
  return MediaUploadService_execute_(token, MediaUploadService_WRITE_ROLES_, operation, overrides);
}

function MediaUploadService_execute_(token, roles, operation, overrides) {
  try {
    var admin = AuthService_requireAdmin_(token);
    if (!admin || roles.indexOf(admin.role) === -1) throw new Error("FORBIDDEN");
    return { ok: true, data: operation(admin) };
  } catch (error) {
    var code = error && typeof error.message === "string" ? error.message : "";
    if (Object.prototype.hasOwnProperty.call(MediaUploadService_IMAGE_REASONS_, code)) return MediaUploadService_response_("", code);
    return MediaUploadService_response_(code, "", overrides);
  }
}

function MediaUploadService_messagesFor_(entity) {
  if (entity === MediaUploadService_PRODUCT_) return MediaUploadService_PRODUCT_MESSAGES_;
  if (entity === MediaUploadService_EVENT_) return MediaUploadService_EVENT_MESSAGES_;
  if (entity === MediaUploadService_GALLERY_) return MediaUploadService_GALLERY_MESSAGES_;
  return entity === MediaUploadService_ROUTE_ ? MediaUploadService_ROUTE_MESSAGES_ : null;
}

function MediaUploadService_limitFor_(entity) {
  return entity.limit || MediaUploadSchema_PER_PLACE_LIMIT_;
}

function MediaUploadService_decode_(text) {
  try { return Utilities.base64Decode(text); } catch (_decodeError) { throw new Error("VALIDATION_ERROR"); }
}

function MediaUploadService_uploadTable_() {
  var table;
  try { table = SheetService_readTable_(MediaUploadSchema_SHEET_NAME_, MediaUploadSchema_HEADERS_); } catch (_tableError) { throw new Error("SERVER_ERROR"); }
  if (table.headers.length !== MediaUploadSchema_HEADERS_.length ||
      table.headers.some(function (header, index) { return header !== MediaUploadSchema_HEADERS_[index]; })) {
    throw new Error("SERVER_ERROR");
  }
  return table;
}

// Writes need an item that exists and is not closed (place: archived; route: archived or deleted); reads, deletes and
// retries (allowClosed) only need it to exist.
function MediaUploadService_requireEntity_(entity, id, allowClosed) {
  var table;
  try { table = SheetService_readTable_(entity.sheet, [entity.idColumn, "status"]); } catch (_entityError) { throw new Error("SERVER_ERROR"); }
  var match = table.rows.filter(function (entry) { return entry.values[entity.idColumn] === id; });
  if (match.length !== 1 || (!allowClosed && entity.closed.indexOf(String(match[0].values.status)) !== -1)) throw new Error("NOT_FOUND");
}

// {<idKey>} with exactly that key.
function MediaUploadService_idPayload_(entity, payload) {
  var id = payload && typeof payload === "object" && !Array.isArray(payload) ? payload[entity.idKey] : undefined;
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || Object.keys(payload).length !== 1 ||
      typeof id !== "string" || !MediaUploadService_PLACE_ID_PATTERN_.test(id)) {
    throw new Error("VALIDATION_ERROR");
  }
  return id;
}

// Active rows of one item. Rows of another entity_type (or a blank one) never match, so a route and a place with the
// same id never see each other's photos.
function MediaUploadService_activeFor_(entity, table, id) {
  return table.rows.filter(function (entry) {
    return entry.values.entity_type === entity.type && entry.values.entity_id === id && entry.values.status === "active";
  });
}

// Rows created on the Bangkok day of nowIso, of every entity type: one shared daily quota (D10, D31).
function MediaUploadService_todayCount_(table, nowIso) {
  var today = MediaUploadService_bangkokDay_(nowIso);
  return table.rows.filter(function (entry) { return MediaUploadService_bangkokDay_(String(entry.values.created_at)) === today; }).length;
}

// Returns the existing active row for the same photo (duplicate), or throws the per-item limit / LIMIT_DAILY.
function MediaUploadService_entityLimits_(entity, table, id, sha256, dailyLimit, nowIso) {
  var activeRows = MediaUploadService_activeFor_(entity, table, id);
  var duplicate = activeRows.filter(function (entry) { return entry.values.sha256 === sha256; })[0];
  if (duplicate) return duplicate;
  if (activeRows.length >= MediaUploadService_limitFor_(entity)) throw new Error(entity.limitCode);
  if (MediaUploadService_todayCount_(table, nowIso) >= dailyLimit) throw new Error("LIMIT_DAILY");
  return null;
}

function MediaUploadService_plainText_(value) {
  return String(value).replace(/^'(?=[=+\-@])/, "");
}

// The admin item; the id field is place_id for places (unchanged) or entity.idKey.
function MediaUploadService_item_(values, entity) {
  var item = { upload_id: values.upload_id };
  item[(entity || MediaUploadService_PLACE_).idKey] = values.entity_id;
  item.sort_order = Number(values.sort_order); item.is_cover = values.is_cover === "true";
  item.format = values.format; item.key_large = values.key_large; item.key_small = values.key_small;
  item.width_large = Number(values.width_large); item.height_large = Number(values.height_large);
  item.width_small = Number(values.width_small); item.height_small = Number(values.height_small);
  item.caption_th = MediaUploadService_plainText_(values.caption_th); item.caption_en = MediaUploadService_plainText_(values.caption_en);
  item.created_at = values.created_at;
  return item;
}

// Keys used by any active row (both sizes). Throws when media_uploads cannot be read.
function MediaUploadService_referencedKeys_() {
  var referenced = Object.create(null);
  MediaUploadService_uploadTable_().rows.forEach(function (entry) {
    if (entry.values.status !== "active") return;
    referenced[entry.values.key_large] = true;
    referenced[entry.values.key_small] = true;
  });
  return referenced;
}

// The ONLY way this service deletes files (cleanup, delete, retry). Outside the lock:
// 1) re-read media_uploads and skip every key an active row uses (if the sheet can't be read, delete nothing: D16);
// 2) delete the rest;
// 3) re-read again: if an active row now uses a deleted key and the caller still has its bytes, put the file back.
// Together with the writer's post-save check (MediaUploadService_ensureStored_) a racing upload never ends up
// pointing at a deleted file. Returns { deleted, skipped (still in use), failed }. Errors are swallowed (best effort).
function MediaUploadService_deleteUnreferenced_(keys, bytesByKey) {
  var referenced;
  try { referenced = MediaUploadService_referencedKeys_(); } catch (_readError) { return { deleted: [], skipped: [], failed: keys.slice() }; }
  var deleted = [], skipped = [], failed = [];
  keys.forEach(function (key) {
    if (referenced[key]) { skipped.push(key); return; }
    try { r2DeleteObject_(key); deleted.push(key); } catch (_deleteError) { failed.push(key); }
  });
  if (deleted.length && bytesByKey) {
    try {
      var after = MediaUploadService_referencedKeys_();
      deleted.forEach(function (key) {
        if (after[key] && bytesByKey[key]) {
          try { r2PutObject_(key, bytesByKey[key]); } catch (_restoreError) { /* the writer's post-save check also restores */ }
        }
      });
    } catch (_rereadError) { /* the writer's post-save check also restores */ }
  }
  return { deleted: deleted, skipped: skipped, failed: failed };
}

// Writer side, after its row is saved and the lock released: both files must exist (T15 check); a missing one
// (deleted by a racing cleanup) is uploaded again. Returns true when both are confirmed present.
function MediaUploadService_ensureStored_(bytesByKey) {
  try {
    Object.keys(bytesByKey).forEach(function (key) {
      if (!r2HeadObject_(key).exists) r2PutObject_(key, bytesByKey[key]);
    });
    return true;
  } catch (_checkError) {
    return false;
  }
}

function MediaUploadService_withLock_(operation) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(MediaUploadSchema_LOCK_TIMEOUT_MS_)) throw new Error("BUSY");
  try { return operation(); } finally { lock.releaseLock(); }
}

// Appends one row and verifies it by reading back (apostrophe-tolerant, T5). Any failure after the write attempt
// is OUTCOME_UNKNOWN.
function MediaUploadService_appendVerified_(sheetName, headers, record, idField) {
  var sheet = SheetService_getSheet_(sheetName);
  var rowNumber = sheet.getLastRow() + 1;
  MediaUploadService_prepareRow_(sheet, rowNumber, headers.length);
  var prepared = SheetService_prepareAppendDestination_(sheet, headers, headers);
  try {
    SheetService_appendObjectWithRow_(sheetName, headers, record, prepared);
    SpreadsheetApp.flush();
    var matches = SheetService_readTable_(sheetName, headers).rows.filter(function (entry) { return entry.values[idField] === record[idField]; });
    if (matches.length !== 1 || matches[0].sourceRowNumber !== rowNumber) throw new Error("VERIFY");
    headers.forEach(function (field) {
      var intended = Object.prototype.hasOwnProperty.call(record, field) ? MediaUploadService_plainText_(record[field]) : "";
      if (!MediaUploadService_sameText_(String(matches[0].values[field]), intended)) throw new Error("VERIFY");
    });
  } catch (_writeError) {
    throw new Error("OUTCOME_UNKNOWN");
  }
  return rowNumber;
}

// entity (optional): place when omitted; the audit row's entity_type is entity.type.
function MediaUploadService_audit_(admin, action, placeId, description, occurredAt, entity) {
  try {
    var table = SheetService_readTable_("activity_logs", MediaUploadService_AUDIT_HEADERS_);
    var auditId = Utilities.getUuid();
    if (table.rows.some(function (entry) { return entry.values.audit_id === auditId || entry.values.log_id === auditId; })) return "unconfirmed";
    var record = {
      log_id: auditId, admin_id: admin.admin_id, action: action, entity_type: (entity || MediaUploadService_PLACE_).type, entity_id: placeId,
      description: description, created_at: occurredAt, audit_id: auditId, actor_admin_id: admin.admin_id, occurred_at: occurredAt
    };
    MediaUploadService_appendVerified_("activity_logs", table.headers, record, "audit_id");
    return "recorded";
  } catch (_auditError) {
    return "unconfirmed";
  }
}

// adminUploadPlaceImage_: one photo (two sizes) per request (spec T2, T3, T8, D1, D6, D9-D13, D16-D18, D23).
// Order: checks -> PUT both files (no lock) -> lock: re-check, append + verify row, audit -> unlock.
function adminUploadPlaceImage_(token, payload) {
  return MediaUploadService_uploadImage_(MediaUploadService_PLACE_, token, payload);
}

function MediaUploadService_uploadImage_(entity, token, payload) {
  return MediaUploadService_executeWrite_(token, function (admin) {
    var input = MediaUploadService_entityUploadPayload_(entity, payload);
    var id = input[entity.idKey];
    var settings = MediaUploadSchema_settings_();
    if (!settings.enabled) throw new Error("UPLOAD_DISABLED");
    var largeBytes = MediaUploadService_decode_(input.large_b64);
    var smallBytes = MediaUploadService_decode_(input.small_b64);
    var checked = MediaImageCheck_checkPair_(largeBytes, smallBytes, input.format);
    MediaUploadService_requireEntity_(entity, id, false);
    var sha256 = R2SigV4_sha256Hex_(largeBytes);
    var keys = MediaUploadService_entityKeys_(entity, id, sha256, input.format);
    var nowIso = new Date().toISOString();
    var duplicate = MediaUploadService_entityLimits_(entity, MediaUploadService_uploadTable_(), id, sha256, settings.dailyLimit, nowIso);
    if (duplicate) return { item: MediaUploadService_item_(duplicate.values, entity), duplicate: true, audit_status: "not_needed" };

    var bytesByKey = {};
    bytesByKey[keys.large] = largeBytes;
    bytesByKey[keys.small] = smallBytes;
    var stored = [];
    try {
      r2PutObject_(keys.large, largeBytes);
      stored.push(keys.large);
      r2PutObject_(keys.small, smallBytes);
      stored.push(keys.small);
    } catch (_storageError) {
      MediaUploadService_deleteUnreferenced_(stored, bytesByKey);
      throw new Error("STORAGE_ERROR");
    }

    var result;
    try {
      result = MediaUploadService_withLock_(function () {
        var table = MediaUploadService_uploadTable_();
        var raced = MediaUploadService_entityLimits_(entity, table, id, sha256, settings.dailyLimit, nowIso);
        if (raced) return { item: MediaUploadService_item_(raced.values, entity), duplicate: true, audit_status: "not_needed" };
        var sortOrder = MediaUploadService_activeFor_(entity, table, id).reduce(function (max, entry) {
          return Math.max(max, Number(entry.values.sort_order) || 0);
        }, 0) + 1;
        var record = {
          upload_id: "UPL-" + Utilities.getUuid(), entity_type: entity.type, entity_id: id, status: "active", object_state: "stored",
          is_cover: "false", sort_order: String(sortOrder), format: input.format, sha256: sha256, key_large: keys.large, key_small: keys.small,
          width_large: String(checked.large.width), height_large: String(checked.large.height), bytes_large: String(checked.large.bytes),
          width_small: String(checked.small.width), height_small: String(checked.small.height), bytes_small: String(checked.small.bytes),
          caption_th: MediaUploadService_storedText_(input.caption_th), caption_en: MediaUploadService_storedText_(input.caption_en),
          created_at: nowIso, created_by: admin.admin_id, updated_at: nowIso, updated_by: admin.admin_id, deleted_at: "", deleted_by: ""
        };
        try {
          MediaUploadService_appendVerified_(MediaUploadSchema_SHEET_NAME_, MediaUploadSchema_HEADERS_, record, "upload_id");
        } finally {
          MediaUploadPublicService_invalidateUnderLock_(); // D6: the public read shows the change at once
        }
        var auditStatus = MediaUploadService_audit_(admin, "MEDIA_UPLOAD", id, record.upload_id, nowIso, entity);
        return { item: MediaUploadService_item_(record, entity), duplicate: false, audit_status: auditStatus };
      });
    } catch (error) {
      // Only OUTCOME_UNKNOWN can mean a row was written; in every other case remove this request's files again
      // (outside the lock, skipping keys an active row uses).
      if (!error || error.message !== "OUTCOME_UNKNOWN") MediaUploadService_deleteUnreferenced_(stored, bytesByKey);
      throw error;
    }
    if (!result.duplicate) result.files_verified = MediaUploadService_ensureStored_(bytesByKey);
    return result;
  }, MediaUploadService_messagesFor_(entity));
}

// ---- task 6a: read ----

var MediaUploadService_READ_ROLES_ = ["super_admin", "editor", "reviewer", "viewer"];

// entity (optional): place when omitted.
function MediaUploadService_sortedActive_(table, placeId, entity) {
  return MediaUploadService_activeFor_(entity || MediaUploadService_PLACE_, table, placeId).slice().sort(function (left, right) {
    return (Number(left.values.sort_order) || 0) - (Number(right.values.sort_order) || 0) || left.sourceRowNumber - right.sourceRowNumber;
  });
}

// adminGetPlaceUploads_: the place's active photos in order, the switch state and the limits. Read-only, no R2.
function adminGetPlaceUploads_(token, payload) {
  return MediaUploadService_getUploads_(MediaUploadService_PLACE_, token, payload);
}

function MediaUploadService_getUploads_(entity, token, payload) {
  return MediaUploadService_execute_(token, MediaUploadService_READ_ROLES_, function (admin) {
    var id = MediaUploadService_idPayload_(entity, payload);
    MediaUploadService_requireEntity_(entity, id, true);
    var table = MediaUploadService_uploadTable_();
    var settings = MediaUploadSchema_settings_();
    var todayCount = MediaUploadService_todayCount_(table, new Date().toISOString());
    var limits = {};
    limits[entity.limitKey] = MediaUploadService_limitFor_(entity);
    limits.daily_left = Math.max(0, settings.dailyLimit - todayCount);
    limits.max_bytes_large = MediaImageCheck_MAX_LARGE_BYTES_;
    limits.max_bytes_small = MediaImageCheck_MAX_SMALL_BYTES_;
    return {
      enabled: settings.enabled,
      can_write: MediaUploadService_WRITE_ROLES_.indexOf(admin.role) !== -1,
      limits: limits,
      items: MediaUploadService_sortedActive_(table, id, entity).map(function (entry) { return MediaUploadService_item_(entry.values, entity); }),
      delete_pending: table.rows.filter(function (entry) {
        return entry.values.entity_type === entity.type && entry.values.entity_id === id && entry.values.object_state === "delete_pending";
      }).length
    };
  }, MediaUploadService_messagesFor_(entity));
}

// ---- task 6b: delete ----

var MediaUploadService_UPLOAD_ID_PATTERN_ = /^UPL-[A-Za-z0-9-]{1,64}$/;

// expected_ids: the active photo ids (in order) the admin was looking at; any difference is CONFLICT.
function MediaUploadService_expectedIds_(value) {
  if (!Array.isArray(value) || value.length > MediaUploadSchema_PER_PLACE_LIMIT_) throw new Error("VALIDATION_ERROR");
  var seen = Object.create(null);
  value.forEach(function (id) {
    if (typeof id !== "string" || !MediaUploadService_UPLOAD_ID_PATTERN_.test(id) || seen[id]) throw new Error("VALIDATION_ERROR");
    seen[id] = true;
  });
  return value.slice();
}

function MediaUploadService_assertExpected_(activeRows, expectedIds) {
  var current = activeRows.map(function (entry) { return entry.values.upload_id; });
  if (current.length !== expectedIds.length || current.some(function (id, index) { return id !== expectedIds[index]; })) {
    throw new Error("CONFLICT");
  }
}

// Changes some fields of one media_uploads row (only that row) and verifies by reading back. Any failure once the
// write has started is OUTCOME_UNKNOWN.
function MediaUploadService_updateVerified_(rowNumber, uploadId, patch) {
  var sheet = SheetService_getSheet_(MediaUploadSchema_SHEET_NAME_);
  MediaUploadService_prepareRow_(sheet, rowNumber, MediaUploadSchema_HEADERS_.length);
  try {
    SheetService_replaceObjectAtRow_(MediaUploadSchema_SHEET_NAME_, rowNumber, patch);
    SpreadsheetApp.flush();
    var matches = MediaUploadService_uploadTable_().rows.filter(function (entry) { return entry.values.upload_id === uploadId; });
    if (matches.length !== 1 || matches[0].sourceRowNumber !== rowNumber) throw new Error("VERIFY");
    Object.keys(patch).forEach(function (field) {
      if (!MediaUploadService_sameText_(String(matches[0].values[field]), MediaUploadService_plainText_(patch[field]))) throw new Error("VERIFY");
    });
  } catch (_updateError) {
    throw new Error("OUTCOME_UNKNOWN");
  }
}

// After a delete: removes the row's files (safe helper) and, when both are gone or still used by another active
// row, marks object_state "deleted" under the lock. Returns true when the file part is finished.
function MediaUploadService_finishFileDelete_(uploadId, keys) {
  var outcome = MediaUploadService_deleteUnreferenced_(keys, null);
  if (outcome.failed.length) return false;
  try {
    MediaUploadService_withLock_(function () {
      var match = MediaUploadService_uploadTable_().rows.filter(function (entry) { return entry.values.upload_id === uploadId; })[0];
      if (!match || match.values.status !== "deleted" || match.values.object_state !== "delete_pending") throw new Error("STATE");
      MediaUploadService_updateVerified_(match.sourceRowNumber, uploadId, { object_state: "deleted" });
    });
    return true;
  } catch (_finishError) {
    return false;
  }
}

// adminDeletePlaceUpload_: removes a photo from the site at once (row first, D3/T8), then its files.
// Allowed with the upload switch off (D11) and for archived places (C4: removal requests must always work).
function adminDeletePlaceUpload_(token, payload) {
  return MediaUploadService_deleteUpload_(MediaUploadService_PLACE_, token, payload);
}

function MediaUploadService_deleteUpload_(entity, token, payload) {
  return MediaUploadService_executeWrite_(token, function (admin) {
    var expectedKeys = ["expected_ids", entity.idKey, "upload_id"].sort().join(",");
    if (!payload || typeof payload !== "object" || Array.isArray(payload) || Object.keys(payload).sort().join(",") !== expectedKeys ||
        typeof payload[entity.idKey] !== "string" || !MediaUploadService_PLACE_ID_PATTERN_.test(payload[entity.idKey]) ||
        typeof payload.upload_id !== "string" || !MediaUploadService_UPLOAD_ID_PATTERN_.test(payload.upload_id)) {
      throw new Error("VALIDATION_ERROR");
    }
    var placeId = payload[entity.idKey];
    var uploadId = payload.upload_id;
    var expectedIds = MediaUploadService_expectedIds_(payload.expected_ids);
    MediaUploadService_requireEntity_(entity, placeId, true);
    var nowIso = new Date().toISOString();
    var keys = MediaUploadService_withLock_(function () {
      var activeRows = MediaUploadService_sortedActive_(MediaUploadService_uploadTable_(), placeId, entity);
      MediaUploadService_assertExpected_(activeRows, expectedIds);
      var target = activeRows.filter(function (entry) { return entry.values.upload_id === uploadId; })[0];
      if (!target) throw new Error("NOT_FOUND");
      try {
        MediaUploadService_updateVerified_(target.sourceRowNumber, uploadId, {
          status: "deleted", object_state: "delete_pending", is_cover: "false",
          deleted_at: nowIso, deleted_by: admin.admin_id, updated_at: nowIso, updated_by: admin.admin_id
        });
      } finally {
        MediaUploadPublicService_invalidateUnderLock_(); // the photo leaves the public site at once
      }
      return { large: target.values.key_large, small: target.values.key_small, audit: MediaUploadService_audit_(admin, "MEDIA_DELETE", placeId, uploadId, nowIso, entity) };
    });
    var fileDeleted = MediaUploadService_finishFileDelete_(uploadId, [keys.large, keys.small]);
    return { deleted: true, file_deleted: fileDeleted, audit_status: keys.audit };
  }, MediaUploadService_messagesFor_(entity));
}

// adminRetryPlaceUploadDeletes_: finishes the file part of this place's delete_pending rows (no scheduled job, C7).
// The photos already left the site and their deletes were audited, so no new audit row is written here.
function adminRetryPlaceUploadDeletes_(token, payload) {
  return MediaUploadService_retryDeletes_(MediaUploadService_PLACE_, token, payload);
}

function MediaUploadService_retryDeletes_(entity, token, payload) {
  return MediaUploadService_executeWrite_(token, function () {
    var placeId = MediaUploadService_idPayload_(entity, payload);
    MediaUploadService_requireEntity_(entity, placeId, true);
    var pendingRows = MediaUploadService_uploadTable_().rows.filter(function (entry) {
      return entry.values.entity_type === entity.type && entry.values.entity_id === placeId &&
        entry.values.status === "deleted" && entry.values.object_state === "delete_pending";
    });
    var stillPending = 0;
    pendingRows.forEach(function (entry) {
      if (!MediaUploadService_finishFileDelete_(entry.values.upload_id, [entry.values.key_large, entry.values.key_small])) stillPending += 1;
    });
    return { retried: pendingRows.length, still_pending: stillPending };
  }, MediaUploadService_messagesFor_(entity));
}

// ---- task 6c: save order, cover and captions ----

// payload: { place_id, expected_ids, order (a permutation of expected_ids), cover_id (one of order, or null),
//            captions: { <upload_id in order>: { th, en } } }.
function MediaUploadService_savePayload_(payload, entity) {
  var idKey = (entity || MediaUploadService_PLACE_).idKey;
  if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
      Object.keys(payload).sort().join(",") !== ["captions", "cover_id", "expected_ids", "order", idKey].sort().join(",") ||
      typeof payload[idKey] !== "string" || !MediaUploadService_PLACE_ID_PATTERN_.test(payload[idKey])) {
    throw new Error("VALIDATION_ERROR");
  }
  var expectedIds = MediaUploadService_expectedIds_(payload.expected_ids);
  var order = MediaUploadService_expectedIds_(payload.order);
  if (order.length !== expectedIds.length || order.some(function (id) { return expectedIds.indexOf(id) === -1; })) throw new Error("VALIDATION_ERROR");
  if (payload.cover_id !== null && (typeof payload.cover_id !== "string" || order.indexOf(payload.cover_id) === -1)) throw new Error("VALIDATION_ERROR");
  var source = payload.captions;
  if (!source || typeof source !== "object" || Array.isArray(source)) throw new Error("VALIDATION_ERROR");
  var captions = {};
  Object.keys(source).forEach(function (id) {
    var entry = source[id];
    if (order.indexOf(id) === -1 || !entry || typeof entry !== "object" || Array.isArray(entry) || Object.keys(entry).sort().join(",") !== "en,th") {
      throw new Error("VALIDATION_ERROR");
    }
    captions[id] = { th: MediaUploadService_caption_(entry.th), en: MediaUploadService_caption_(entry.en) };
  });
  // place_id holds the item id for every entity (internal field; the payload used entity.idKey).
  return { place_id: payload[idKey], expected_ids: expectedIds, order: order, cover_id: payload.cover_id, captions: captions };
}

// adminSavePlaceUploads_: one save for order (D6: live at once), cover (T6) and captions (D13). Allowed with the
// upload switch off (D11). Only rows that change are written (each verified); one audit row per kind of change.
function adminSavePlaceUploads_(token, payload) {
  return MediaUploadService_saveUploads_(MediaUploadService_PLACE_, token, payload);
}

function MediaUploadService_saveUploads_(entity, token, payload) {
  return MediaUploadService_executeWrite_(token, function (admin) {
    var input = MediaUploadService_savePayload_(payload, entity);
    MediaUploadService_requireEntity_(entity, input.place_id, false);
    var nowIso = new Date().toISOString();
    return MediaUploadService_withLock_(function () {
      var activeRows = MediaUploadService_sortedActive_(MediaUploadService_uploadTable_(), input.place_id, entity);
      MediaUploadService_assertExpected_(activeRows, input.expected_ids);
      var byId = {};
      activeRows.forEach(function (entry) { byId[entry.values.upload_id] = entry; });
      var oldCover = activeRows.filter(function (entry) { return entry.values.is_cover === "true"; }).map(function (entry) { return entry.values.upload_id; });
      var reordered = false, coverChanged = false, captioned = false, wrote = false;
      try {
      input.order.forEach(function (id, index) {
        var values = byId[id].values;
        var patch = {};
        if (String(values.sort_order) !== String(index + 1)) { patch.sort_order = String(index + 1); reordered = true; }
        var isCover = id === input.cover_id ? "true" : "false";
        if ((values.is_cover === "true") !== (isCover === "true")) { patch.is_cover = isCover; coverChanged = true; }
        var caption = input.captions[id];
        if (caption) {
          if (MediaUploadService_plainText_(values.caption_th) !== caption.th) { patch.caption_th = MediaUploadService_storedText_(caption.th); captioned = true; }
          if (MediaUploadService_plainText_(values.caption_en) !== caption.en) { patch.caption_en = MediaUploadService_storedText_(caption.en); captioned = true; }
        }
        if (!Object.keys(patch).length) return;
        patch.updated_at = nowIso;
        patch.updated_by = admin.admin_id;
        wrote = true;
        MediaUploadService_updateVerified_(byId[id].sourceRowNumber, id, patch);
      });
      } finally {
        if (wrote) MediaUploadPublicService_invalidateUnderLock_(); // D6: new order / cover / captions live at once
      }
      var changed = [], auditStatus = "not_needed";
      var record = function (action, description) {
        changed.push(action);
        var status = MediaUploadService_audit_(admin, action, input.place_id, description, nowIso, entity);
        auditStatus = auditStatus === "unconfirmed" || status === "unconfirmed" ? "unconfirmed" : "recorded";
      };
      if (reordered) record("MEDIA_REORDER", input.order.join(","));
      if (coverChanged || (oldCover.length > 1)) record("MEDIA_SET_COVER", input.cover_id || "none");
      if (captioned) record("MEDIA_CAPTION", Object.keys(input.captions).join(","));
      var items = MediaUploadService_sortedActive_(MediaUploadService_uploadTable_(), input.place_id, entity).map(function (entry) { return MediaUploadService_item_(entry.values, entity); });
      return { items: items, changed: changed, audit_status: auditStatus };
    });
  }, MediaUploadService_messagesFor_(entity));
}

// ---- phase 2a: route photos (spec v6.0 D31; same rules as places, route_id in place of place_id) ----
// Upload and save need a route that is draft, published or hidden (owner Q4: hidden like draft); read, delete and
// retry work for any existing route row, archived and deleted included (C4). The daily limit is shared with places.

function adminGetRouteUploads_(token, payload) {
  return MediaUploadService_getUploads_(MediaUploadService_ROUTE_, token, payload);
}

function adminUploadRouteImage_(token, payload) {
  return MediaUploadService_uploadImage_(MediaUploadService_ROUTE_, token, payload);
}

function adminSaveRouteUploads_(token, payload) {
  return MediaUploadService_saveUploads_(MediaUploadService_ROUTE_, token, payload);
}

function adminDeleteRouteUpload_(token, payload) {
  return MediaUploadService_deleteUpload_(MediaUploadService_ROUTE_, token, payload);
}

function adminRetryRouteUploadDeletes_(token, payload) {
  return MediaUploadService_retryDeletes_(MediaUploadService_ROUTE_, token, payload);
}

// ---- phase 2b-1: product photos (spec D36; same rules as routes, product_id, 10 per product) ----

function adminGetProductUploads_(token, payload) {
  return MediaUploadService_getUploads_(MediaUploadService_PRODUCT_, token, payload);
}

function adminUploadProductImage_(token, payload) {
  return MediaUploadService_uploadImage_(MediaUploadService_PRODUCT_, token, payload);
}

function adminSaveProductUploads_(token, payload) {
  return MediaUploadService_saveUploads_(MediaUploadService_PRODUCT_, token, payload);
}

function adminDeleteProductUpload_(token, payload) {
  return MediaUploadService_deleteUpload_(MediaUploadService_PRODUCT_, token, payload);
}

function adminRetryProductUploadDeletes_(token, payload) {
  return MediaUploadService_retryDeletes_(MediaUploadService_PRODUCT_, token, payload);
}

// ---- phase 2b-2: event photos (spec D37; same rules as products, event_id) ----

function adminGetEventUploads_(token, payload) {
  return MediaUploadService_getUploads_(MediaUploadService_EVENT_, token, payload);
}

function adminUploadEventImage_(token, payload) {
  return MediaUploadService_uploadImage_(MediaUploadService_EVENT_, token, payload);
}

function adminSaveEventUploads_(token, payload) {
  return MediaUploadService_saveUploads_(MediaUploadService_EVENT_, token, payload);
}

function adminDeleteEventUpload_(token, payload) {
  return MediaUploadService_deleteUpload_(MediaUploadService_EVENT_, token, payload);
}

function adminRetryEventUploadDeletes_(token, payload) {
  return MediaUploadService_retryDeletes_(MediaUploadService_EVENT_, token, payload);
}

// ---- phase 2b-3: gallery photos (spec D38; one photo per item, media_id; captions and order live in the gallery sheet) ----

// True when the item has an uploaded photo (AdminGalleryService asks before publishing).
function MediaUploadService_hasGalleryPhoto_(mediaId) {
  return MediaUploadService_activeFor_(MediaUploadService_GALLERY_, MediaUploadService_uploadTable_(), mediaId).length > 0;
}

function MediaUploadService_emptyPayload_(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || Object.keys(payload).length) throw new Error("VALIDATION_ERROR");
}

// Published items in the order the site shows them (GalleryService_sort_: sort_order, then sheet order).
function MediaUploadService_publishedGallery_(table) {
  return table.rows.filter(function (entry) { return entry.values.status === "published"; }).sort(function (left, right) {
    var a = GalleryService_numericSort_(left.values.sort_order), b = GalleryService_numericSort_(right.values.sort_order);
    return (a === b ? 0 : a < b ? -1 : 1) || left.sourceRowNumber - right.sourceRowNumber;
  });
}

// Every gallery photo in one answer (list thumbnails, editor and order page): photos of each item, oldest first.
function adminGetGalleryUploads_(token, payload) {
  return MediaUploadService_execute_(token, MediaUploadService_READ_ROLES_, function (admin) {
    MediaUploadService_emptyPayload_(payload);
    var entity = MediaUploadService_GALLERY_;
    var table = MediaUploadService_uploadTable_();
    var settings = MediaUploadSchema_settings_();
    var rows = table.rows.filter(function (entry) { return entry.values.entity_type === entity.type; });
    var gallery;
    try { gallery = SheetService_readTable_(entity.sheet, [entity.idColumn, "status", "sort_order", "title_th"]); } catch (_galleryError) { throw new Error("SERVER_ERROR"); }
    return {
      enabled: settings.enabled,
      can_write: MediaUploadService_WRITE_ROLES_.indexOf(admin.role) !== -1,
      daily_left: Math.max(0, settings.dailyLimit - MediaUploadService_todayCount_(table, new Date().toISOString())),
      items: rows.filter(function (entry) { return entry.values.status === "active"; }).sort(function (left, right) {
        return (Number(left.values.sort_order) || 0) - (Number(right.values.sort_order) || 0) || left.sourceRowNumber - right.sourceRowNumber;
      }).map(function (entry) { return MediaUploadService_item_(entry.values, entity); }),
      published: MediaUploadService_publishedGallery_(gallery).map(function (entry) { return { media_id: entry.values.media_id, title_th: String(entry.values.title_th || "") }; }),
      delete_pending: rows.filter(function (entry) { return entry.values.object_state === "delete_pending"; }).length
    };
  }, MediaUploadService_GALLERY_MESSAGES_);
}

function adminUploadGalleryImage_(token, payload) {
  return MediaUploadService_uploadImage_(MediaUploadService_GALLERY_, token, payload);
}

function adminDeleteGalleryUpload_(token, payload) {
  return MediaUploadService_deleteUpload_(MediaUploadService_GALLERY_, token, payload);
}

// Finishes the file part of every gallery delete that is still pending.
function adminRetryGalleryUploadDeletes_(token, payload) {
  return MediaUploadService_executeWrite_(token, function () {
    MediaUploadService_emptyPayload_(payload);
    var pendingRows = MediaUploadService_uploadTable_().rows.filter(function (entry) {
      return entry.values.entity_type === MediaUploadService_GALLERY_.type && entry.values.status === "deleted" && entry.values.object_state === "delete_pending";
    });
    var stillPending = 0;
    pendingRows.forEach(function (entry) {
      if (!MediaUploadService_finishFileDelete_(entry.values.upload_id, [entry.values.key_large, entry.values.key_small])) stillPending += 1;
    });
    return { retried: pendingRows.length, still_pending: stillPending };
  }, MediaUploadService_GALLERY_MESSAGES_);
}

var MediaUploadService_GALLERY_ORDER_MAX_ = 1000;

function MediaUploadService_galleryIds_(value) {
  if (!Array.isArray(value) || !value.length || value.length > MediaUploadService_GALLERY_ORDER_MAX_) throw new Error("VALIDATION_ERROR");
  var seen = Object.create(null);
  value.forEach(function (id) {
    if (typeof id !== "string" || !MediaUploadService_PLACE_ID_PATTERN_.test(id) || seen[id]) throw new Error("VALIDATION_ERROR");
    seen[id] = true;
  });
  return value.slice();
}

// adminReorderGallery_: { expected, order } = every published media_id, as the admin saw them and as they should be.
// Numbers them 1..n. Only the sort_order column is written, in one call, so a save is never half done; other items
// keep their value. Anything published, hidden or moved in the meantime is CONFLICT and nothing is written.
function adminReorderGallery_(token, payload) {
  return MediaUploadService_executeWrite_(token, function (admin) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload) || Object.keys(payload).sort().join(",") !== "expected,order") throw new Error("VALIDATION_ERROR");
    var expected = MediaUploadService_galleryIds_(payload.expected);
    var order = MediaUploadService_galleryIds_(payload.order);
    if (expected.slice().sort().join(",") !== order.slice().sort().join(",")) throw new Error("VALIDATION_ERROR");
    return MediaUploadService_withLock_(function () {
      var table = AdminGalleryService_table_();
      var current = MediaUploadService_publishedGallery_(table).map(function (entry) { return entry.values.media_id; });
      if (current.join(",") !== expected.join(",")) throw new Error("CONFLICT");
      var position = Object.create(null);
      order.forEach(function (id, index) { position[id] = index + 1; });
      var sheet = SheetService_getSheet_("gallery");
      var range = sheet.getRange(2, table.headers.indexOf("sort_order") + 1, sheet.getLastRow() - 1, 1);
      if (range.getFormulas().some(function (line) { return line[0]; })) throw new Error("SERVER_ERROR");
      var values = range.getValues();
      table.rows.forEach(function (entry) {
        if (position[entry.values.media_id]) values[entry.sourceRowNumber - 2][0] = position[entry.values.media_id];
      });
      ContentCacheService_invalidateUnderLock_();
      try {
        // A plain-text cell would store the number as text, which the gallery editor refuses.
        if (range.getNumberFormats().some(function (line) { return line[0] === "@"; })) range.setNumberFormat("0");
        range.setValues(values);
        SpreadsheetApp.flush();
        AdminGalleryService_table_().rows.forEach(function (entry) {
          var wanted = position[entry.values.media_id];
          if (wanted && entry.values.sort_order !== wanted) throw new Error("VERIFY");
        });
      } catch (_orderError) {
        throw new Error("OUTCOME_UNKNOWN");
      }
      return { count: order.length, audit_status: MediaUploadService_audit_(admin, "GALLERY_REORDER", order[0], String(order.length) + " items", new Date().toISOString(), MediaUploadService_GALLERY_) };
    });
  }, MediaUploadService_GALLERY_MESSAGES_);
}

// ---- task 8: connection test (T11, criterion 13) ----

var MediaUploadService_PROBE_WEBP_B64_ = "UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=="; // 1x1 lossless WebP (phase 0)

// One step of the probe: { step, status: HTTP code | "CONFIG" | "NETWORK", ok }.
function MediaUploadService_probeStep_(name, method, key, body, expected) {
  var status;
  try { status = R2SigV4_send_(method, key, body).status; }
  catch (error) { status = error && error.message === "R2_CONFIG" ? "CONFIG" : "NETWORK"; }
  return { step: name, status: status, ok: expected.indexOf(status) !== -1 };
}

// adminTestMediaStorage_: super_admin only; ignores the upload switch. Writes, checks and deletes a tiny file under
// a fresh uploads/healthcheck/<64 hex>.webp key (one per run, so two runs never collide). The clean-up steps always
// run. Returns step names and statuses only: never the key, R2 settings or signatures. No lock, no sheet write.
// Also returns the recent storage events (R2SigV4_recentEvents_, newest first; read after this run's own steps).
function adminTestMediaStorage_(token, payload) {
  return MediaUploadService_execute_(token, ["super_admin"], function () {
    if (payload !== undefined && (!payload || typeof payload !== "object" || Array.isArray(payload) || Object.keys(payload).length)) {
      throw new Error("VALIDATION_ERROR");
    }
    var key = "uploads/healthcheck/" + R2SigV4_sha256Hex_(Utilities.getUuid()) + ".webp";
    var steps = [];
    try {
      steps.push(MediaUploadService_probeStep_("PUT", "PUT", key, Utilities.base64Decode(MediaUploadService_PROBE_WEBP_B64_), [200]));
      steps.push(MediaUploadService_probeStep_("EXISTS", "HEAD", key, null, [206, 200]));
    } finally {
      steps.push(MediaUploadService_probeStep_("DELETE", "DELETE", key, null, [204, 200]));
      steps.push(MediaUploadService_probeStep_("GONE", "HEAD", key, null, [404]));
    }
    return { ok: steps.every(function (step) { return step.ok; }), steps: steps, events: R2SigV4_recentEvents_() };
  });
}
