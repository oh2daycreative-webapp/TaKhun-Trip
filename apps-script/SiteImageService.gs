// Site images: the home page Hero photo and the logo mark, changed from the Settings page (spec v7.0 D35).
// Two fixed slots, one active photo each. Rows live in media_uploads (entity_type "site", entity_id "hero" | "logo"),
// so the daily limit, the audit log and the "never delete a file an active row uses" rule are the ones of place and
// route photos (MediaUploadService.gs). super_admin only, like saving the Settings form; every admin role may read.
// Replacing: PUT files (no lock) -> lock: append the new row, retire the old one(s), audit -> unlock -> delete old files.
// The newest active row of a slot is the one shown, so a failure between the two sheet writes still shows one photo.
// GET ?action=getSiteImages -> { hero: photo|null, logo: photo|null } (photo as in MediaUploadPublicService.gs).
// No top-level service calls: safe in any load order. R2 is never called while the script lock is held (T8).

var SiteImageService_ENTITY_ = { type: "site", folder: "site" };
var SiteImageService_SLOTS_ = ["hero", "logo"];
var SiteImageService_FORMATS_ = { hero: ["webp", "jpeg"], logo: ["png"] };
var SiteImageService_EXTENSIONS_ = { webp: "webp", jpeg: "jpg", png: "png" };
var SiteImageService_WRITE_ROLES_ = ["super_admin"];
var SiteImageService_MESSAGES_ = {
  NOT_FOUND: "ไม่พบรูปนี้",
  CONFLICT: "รูปนี้ถูกเปลี่ยนจากที่อื่นแล้ว กรุณาโหลดรูปล่าสุด"
};
// Logo files: "large" is the real width up to 512 px, "small" up to 160 px. Their key names keep the -1600 / -800
// suffixes that every other stored file uses (storage log, media Worker): they mean "large" and "small".
var SiteImageService_LOGO_ = { minWidth: 200, maxWidth: 512, smallWidth: 160, maxAspect: 4, maxLargeBytes: 600 * 1024, maxSmallBytes: 150 * 1024 };
var SiteImageService_PNG_CHUNKS_ = ["IHDR", "PLTE", "tRNS", "sRGB", "gAMA", "cHRM", "iCCP", "sBIT", "IDAT", "IEND"];

// ---- PNG byte check (logo) ----

// { width, height } or IMAGE_FORMAT / IMAGE_EXIF. Only still-image chunks: no EXIF, text, time or animation chunks.
function SiteImageService_png_(bytes) {
  if (!MediaImageCheck_isBytes_(bytes) || bytes.length < 57) throw new Error("IMAGE_FORMAT");
  var reader = MediaImageCheck_reader_(bytes);
  var signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (signature.some(function (value, index) { return reader.u8(index) !== value; })) throw new Error("IMAGE_FORMAT");
  function be32(offset) { return reader.be16(offset) * 65536 + reader.be16(offset + 2); }
  var offset = 8, size = null, data = false, type = "";
  while (offset < reader.length) {
    var length = be32(offset);
    type = reader.ascii(offset + 4, 4);
    var next = offset + 12 + length;
    if (next > reader.length) throw new Error("IMAGE_FORMAT");
    if (["eXIf", "tEXt", "iTXt", "zTXt", "tIME"].indexOf(type) !== -1) throw new Error("IMAGE_EXIF");
    if (SiteImageService_PNG_CHUNKS_.indexOf(type) === -1 || (type === "IHDR") !== (offset === 8)) throw new Error("IMAGE_FORMAT");
    if (type === "IHDR") {
      if (length !== 13) throw new Error("IMAGE_FORMAT");
      size = { width: be32(offset + 8), height: be32(offset + 12) };
    }
    if (type === "IDAT") data = true;
    offset = next;
    if (type === "IEND") break;
  }
  if (type !== "IEND" || offset !== reader.length || !data || !size || size.width < 1 || size.height < 1) throw new Error("IMAGE_FORMAT");
  return size;
}

function SiteImageService_checkLogo_(largeBytes, smallBytes) {
  var rule = SiteImageService_LOGO_;
  if (!MediaImageCheck_isBytes_(largeBytes) || !MediaImageCheck_isBytes_(smallBytes)) throw new Error("IMAGE_FORMAT");
  if (largeBytes.length > rule.maxLargeBytes || smallBytes.length > rule.maxSmallBytes) throw new Error("IMAGE_SIZE");
  var large = SiteImageService_png_(largeBytes);
  var small = SiteImageService_png_(smallBytes);
  if (large.width < rule.minWidth || large.width > rule.maxWidth || small.width !== rule.smallWidth) throw new Error("IMAGE_WIDTH");
  if (large.height > large.width * rule.maxAspect || large.width > large.height * rule.maxAspect) throw new Error("IMAGE_ASPECT");
  if (Math.abs(small.height - large.height * rule.smallWidth / large.width) > 1) throw new Error("IMAGE_MISMATCH");
  return {
    format: "png",
    large: { width: large.width, height: large.height, bytes: largeBytes.length },
    small: { width: small.width, height: small.height, bytes: smallBytes.length }
  };
}

// ---- helpers ----

function SiteImageService_keys_(slot, sha256, format) {
  var stem = "uploads/site/" + slot + "/" + sha256.slice(0, 32);
  var ext = SiteImageService_EXTENSIONS_[format];
  return { large: stem + "-1600." + ext, small: stem + "-800." + ext };
}

// Exactly these payload keys, a known slot, and expected_id = the photo the admin was looking at (null = none).
function SiteImageService_payload_(payload, keys) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
      Object.keys(payload).sort().join(",") !== keys.slice().sort().join(",")) throw new Error("VALIDATION_ERROR");
  if (keys.indexOf("slot") !== -1 && SiteImageService_SLOTS_.indexOf(payload.slot) === -1) throw new Error("VALIDATION_ERROR");
  if (keys.indexOf("expected_id") !== -1 && payload.expected_id !== null &&
      (typeof payload.expected_id !== "string" || !MediaUploadService_UPLOAD_ID_PATTERN_.test(payload.expected_id))) throw new Error("VALIDATION_ERROR");
  return payload;
}

function SiteImageService_siteRows_(table) {
  return table.rows.filter(function (entry) {
    return entry.values.entity_type === SiteImageService_ENTITY_.type && SiteImageService_SLOTS_.indexOf(entry.values.entity_id) !== -1;
  });
}

// Active rows of one slot, newest (the one shown) first.
function SiteImageService_active_(table, slot) {
  return SiteImageService_siteRows_(table).filter(function (entry) {
    return entry.values.entity_id === slot && entry.values.status === "active";
  }).sort(function (left, right) { return right.sourceRowNumber - left.sourceRowNumber; });
}

function SiteImageService_assertExpected_(active, expectedId) {
  if ((active.length ? active[0].values.upload_id : null) !== expectedId) throw new Error("CONFLICT");
}

function SiteImageService_item_(values) {
  return {
    upload_id: values.upload_id, slot: values.entity_id, format: values.format, key_large: values.key_large, key_small: values.key_small,
    width_large: Number(values.width_large), height_large: Number(values.height_large),
    width_small: Number(values.width_small), height_small: Number(values.height_small), created_at: values.created_at
  };
}

function SiteImageService_pending_(table) {
  return SiteImageService_siteRows_(table).filter(function (entry) {
    return entry.values.status === "deleted" && entry.values.object_state === "delete_pending";
  });
}

// Deletes the files of every retired site row that still has them. Returns how many are still waiting.
function SiteImageService_finishDeletes_() {
  var pending;
  try { pending = SiteImageService_pending_(MediaUploadService_uploadTable_()); } catch (_readError) { return { retried: 0, still_pending: 0, unread: true }; }
  var still = 0;
  pending.forEach(function (entry) {
    if (!MediaUploadService_finishFileDelete_(entry.values.upload_id, [entry.values.key_large, entry.values.key_small])) still += 1;
  });
  return { retried: pending.length, still_pending: still, unread: false };
}

function SiteImageService_retire_(entries, admin, nowIso) {
  entries.forEach(function (entry) {
    MediaUploadService_updateVerified_(entry.sourceRowNumber, entry.values.upload_id, {
      status: "deleted", object_state: "delete_pending", is_cover: "false",
      deleted_at: nowIso, deleted_by: admin.admin_id, updated_at: nowIso, updated_by: admin.admin_id
    });
  });
}

function SiteImageService_execute_(token, roles, operation) {
  return MediaUploadService_execute_(token, roles, operation, SiteImageService_MESSAGES_);
}

// ---- admin actions ----

function adminGetSiteImages_(token, payload) {
  return SiteImageService_execute_(token, MediaUploadService_READ_ROLES_, function (admin) {
    SiteImageService_payload_(payload, []);
    var table = MediaUploadService_uploadTable_();
    var settings = MediaUploadSchema_settings_();
    var images = {};
    SiteImageService_SLOTS_.forEach(function (slot) {
      var active = SiteImageService_active_(table, slot);
      images[slot] = active.length ? SiteImageService_item_(active[0].values) : null;
    });
    return {
      enabled: settings.enabled,
      can_write: SiteImageService_WRITE_ROLES_.indexOf(admin.role) !== -1,
      daily_left: Math.max(0, settings.dailyLimit - MediaUploadService_todayCount_(table, new Date().toISOString())),
      images: images,
      delete_pending: SiteImageService_pending_(table).length
    };
  });
}

// payload: { slot, format, large_b64, small_b64, expected_id }.
function adminSetSiteImage_(token, payload) {
  return SiteImageService_execute_(token, SiteImageService_WRITE_ROLES_, function (admin) {
    var input = SiteImageService_payload_(payload, ["slot", "format", "large_b64", "small_b64", "expected_id"]);
    var slot = input.slot;
    if (SiteImageService_FORMATS_[slot].indexOf(input.format) === -1 || typeof input.large_b64 !== "string" || !input.large_b64 ||
        typeof input.small_b64 !== "string" || !input.small_b64) throw new Error("VALIDATION_ERROR");
    if (input.large_b64.length > Math.ceil(MediaImageCheck_MAX_LARGE_BYTES_ / 3) * 4 ||
        input.small_b64.length > Math.ceil(MediaImageCheck_MAX_SMALL_BYTES_ / 3) * 4) throw new Error("IMAGE_SIZE");
    var settings = MediaUploadSchema_settings_();
    if (!settings.enabled) throw new Error("UPLOAD_DISABLED");
    var largeBytes = MediaUploadService_decode_(input.large_b64);
    var smallBytes = MediaUploadService_decode_(input.small_b64);
    var checked = slot === "logo" ? SiteImageService_checkLogo_(largeBytes, smallBytes) : MediaImageCheck_checkPair_(largeBytes, smallBytes, input.format);
    var sha256 = R2SigV4_sha256Hex_(largeBytes);
    var keys = SiteImageService_keys_(slot, sha256, input.format);
    var nowIso = new Date().toISOString();

    // null = go on; an entry = this very photo is already the one shown.
    var precheck = function (table) {
      var active = SiteImageService_active_(table, slot);
      SiteImageService_assertExpected_(active, input.expected_id);
      if (active.length && active[0].values.sha256 === sha256) return active[0];
      if (MediaUploadService_todayCount_(table, nowIso) >= settings.dailyLimit) throw new Error("LIMIT_DAILY");
      return null;
    };
    var same = precheck(MediaUploadService_uploadTable_());
    if (same) return { item: SiteImageService_item_(same.values), duplicate: true, audit_status: "not_needed", old_files_deleted: true };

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
        var raced = precheck(table);
        if (raced) return { item: SiteImageService_item_(raced.values), duplicate: true, audit_status: "not_needed" };
        var previous = SiteImageService_active_(table, slot);
        var record = {
          upload_id: "UPL-" + Utilities.getUuid(), entity_type: SiteImageService_ENTITY_.type, entity_id: slot, status: "active", object_state: "stored",
          is_cover: "true", sort_order: "1", format: input.format, sha256: sha256, key_large: keys.large, key_small: keys.small,
          width_large: String(checked.large.width), height_large: String(checked.large.height), bytes_large: String(checked.large.bytes),
          width_small: String(checked.small.width), height_small: String(checked.small.height), bytes_small: String(checked.small.bytes),
          caption_th: "", caption_en: "",
          created_at: nowIso, created_by: admin.admin_id, updated_at: nowIso, updated_by: admin.admin_id, deleted_at: "", deleted_by: ""
        };
        try {
          MediaUploadService_appendVerified_(MediaUploadSchema_SHEET_NAME_, MediaUploadSchema_HEADERS_, record, "upload_id");
          SiteImageService_retire_(previous, admin, nowIso);
        } finally {
          MediaUploadPublicService_invalidateUnderLock_(); // D6: live at once
        }
        var auditStatus = MediaUploadService_audit_(admin, "SITE_IMAGE_SET", slot, record.upload_id, nowIso, SiteImageService_ENTITY_);
        return { item: SiteImageService_item_(record), duplicate: false, audit_status: auditStatus };
      });
    } catch (error) {
      if (!error || error.message !== "OUTCOME_UNKNOWN") MediaUploadService_deleteUnreferenced_(stored, bytesByKey);
      throw error;
    }
    if (!result.duplicate) MediaUploadService_ensureStored_(bytesByKey);
    var cleanup = SiteImageService_finishDeletes_();
    result.old_files_deleted = !cleanup.unread && cleanup.still_pending === 0;
    return result;
  });
}

// payload: { slot, expected_id }. Back to the site's own picture. Works with the upload switch off (D11, C4).
function adminClearSiteImage_(token, payload) {
  return SiteImageService_execute_(token, SiteImageService_WRITE_ROLES_, function (admin) {
    var input = SiteImageService_payload_(payload, ["slot", "expected_id"]);
    if (input.expected_id === null) throw new Error("VALIDATION_ERROR");
    var nowIso = new Date().toISOString();
    var auditStatus = MediaUploadService_withLock_(function () {
      var active = SiteImageService_active_(MediaUploadService_uploadTable_(), input.slot);
      SiteImageService_assertExpected_(active, input.expected_id);
      try {
        SiteImageService_retire_(active, admin, nowIso);
      } finally {
        MediaUploadPublicService_invalidateUnderLock_();
      }
      return MediaUploadService_audit_(admin, "SITE_IMAGE_CLEAR", input.slot, input.expected_id, nowIso, SiteImageService_ENTITY_);
    });
    var cleanup = SiteImageService_finishDeletes_();
    return { cleared: true, audit_status: auditStatus, old_files_deleted: !cleanup.unread && cleanup.still_pending === 0 };
  });
}

function adminRetrySiteImageDeletes_(token, payload) {
  return SiteImageService_execute_(token, SiteImageService_WRITE_ROLES_, function () {
    SiteImageService_payload_(payload, []);
    var cleanup = SiteImageService_finishDeletes_();
    if (cleanup.unread) throw new Error("SERVER_ERROR");
    return { retried: cleanup.retried, still_pending: cleanup.still_pending };
  });
}

// ---- public read ----

function SiteImageService_validRow_(values) {
  var slot = values.entity_id;
  if (SiteImageService_FORMATS_[slot].indexOf(values.format) === -1) return false;
  if (!/^[a-f0-9]{64}$/.test(String(values.sha256))) return false;
  var keys = SiteImageService_keys_(slot, String(values.sha256), values.format);
  return values.key_large === keys.large && values.key_small === keys.small &&
    [values.width_large, values.height_large, values.width_small, values.height_small].every(function (value) { return /^[1-9][0-9]{0,4}$/.test(String(value)); });
}

// Same cache generation as place and route photos (":" never occurs in an id, so the scope cannot collide). An
// unreadable sheet means "no site images" (the site keeps its own pictures, C2) and is not cached.
function getSiteImages_(_parameters) {
  var cache = null, key = null;
  try {
    cache = CacheService.getScriptCache();
    key = MediaUploadPublicService_cacheKey_("site:*");
    var cached = cache.get(key);
    if (cached) {
      var parsed = JSON.parse(cached);
      if (parsed && parsed.ok === true && parsed.data) return parsed;
    }
  } catch (_cacheReadError) {
    cache = null;
  }
  var data = { hero: null, logo: null };
  try {
    var table = SheetService_readTable_(MediaUploadSchema_SHEET_NAME_, MediaUploadSchema_HEADERS_);
    SiteImageService_SLOTS_.forEach(function (slot) {
      var active = SiteImageService_active_(table, slot).filter(function (entry) { return SiteImageService_validRow_(entry.values); });
      if (active.length) data[slot] = MediaUploadPublicService_photo_(active[0].values);
    });
  } catch (_readError) {
    return { ok: true, data: { hero: null, logo: null }, message: "success" };
  }
  var response = { ok: true, data: data, message: "success" };
  try { if (cache && key) cache.put(key, JSON.stringify(response), MediaUploadPublicService_TTL_SECONDS_); } catch (_cacheWriteError) { /* uncached is fine */ }
  return response;
}
