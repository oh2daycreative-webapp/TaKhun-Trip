"use strict";

// Admin uploaded photos (spec v5.2, task 11; routes: spec v6.0 D31, phase 2a task 7; products: D36, TakhunAdminProductUploads; events: D37, TakhunAdminEventUploads; galleries: D38, TakhunAdminGalleryUploads). One component for places
// (TakhunAdminPlaceUploads) and routes (TakhunAdminRouteUploads); a small adapter holds what differs (id field, API
// methods, wording, key folder). Separate from the draft form: uploads, order, cover, captions and deletes are live at
// once (D6, D20). Shown only to super_admin/editor (server can_write). One action at a time; photos upload one by one
// with a status each. An unsure result ("ไม่แน่ใจผล") reloads the list and is never sent again automatically; if the
// reloaded list does not show the result yet, it is checked again after 5 s and 20 s (F-32). Upload is hidden when the
// switch is off (D11) or the place/route is closed; delete stays.
(function createAdminPlaceUploads(global) {
  const IMAGE_REASON_MESSAGES = Object.freeze({
    format: "ไฟล์ต้องเป็นรูป WebP หรือ JPEG",
    exif: "รูปยังมีข้อมูลแฝง (EXIF/GPS) กรุณาเลือกรูปใหม่",
    width: "รูปต้องกว้างอย่างน้อย 1000 px",
    aspect: "รูปยาวหรือกว้างเกิน 4:1 กรุณาครอปรูปก่อนอัปโหลด",
    size: "ไฟล์รูปใหญ่เกินกำหนด",
    mismatch: "ไฟล์รูปไม่ตรงกัน กรุณาเลือกรูปใหม่"
  });
  const ERROR_MESSAGES = Object.freeze({
    UPLOAD_DISABLED: "ปิดการอัปโหลดรูปอยู่ในขณะนี้",
    LIMIT_PLACE: "สถานที่นี้มีรูปครบ 20 รูปแล้ว ลบรูปเดิมก่อนจึงจะเพิ่มได้",
    LIMIT_DAILY: "วันนี้อัปโหลดรูปครบจำนวนที่กำหนดแล้ว กรุณาลองใหม่พรุ่งนี้",
    STORAGE_ERROR: "ไม่ได้บันทึกข้อมูล: เชื่อมต่อที่เก็บรูปไม่สำเร็จ",
    BUSY: "ไม่ได้บันทึกข้อมูล: ระบบกำลังบันทึกงานอื่น กรุณาลองใหม่อีกครั้ง",
    CONFLICT: "รายการรูปถูกแก้ไขจากที่อื่น กรุณาโหลดรายการล่าสุด",
    NOT_FOUND: "ไม่พบสถานที่หรือรูปนี้ กรุณาโหลดรายการใหม่",
    FORBIDDEN: "คุณไม่มีสิทธิ์จัดการรูปของสถานที่นี้",
    UNAUTHORIZED: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่",
    VALIDATION_ERROR: "ข้อมูลไม่ถูกต้อง กรุณาโหลดหน้าใหม่"
  });
  const DEFAULT_ERROR = "เกิดข้อผิดพลาดของระบบ กรุณาลองใหม่";
  const UNCERTAIN = Object.freeze(["TIMEOUT", "NETWORK_ERROR", "HTTP_ERROR", "MALFORMED_RESPONSE", "REDIRECT_BOUNCE", "OUTCOME_UNKNOWN"]);
  const UNCERTAIN_UPLOAD = "ไม่แน่ใจผล · โหลดรายการรูปใหม่แล้ว ถ้ารูปยังไม่ขึ้นในรายการ เลือกรูปเดิมอีกครั้งได้ ระบบจะไม่สร้างรูปซ้ำ (ระบบไม่ส่งซ้ำเอง)";
  const UNCERTAIN_CHANGE = "ไม่แน่ใจผล · โหลดรายการรูปใหม่แล้ว กรุณาตรวจรายการก่อนทำต่อ (ระบบไม่ส่งซ้ำเอง)";
  const AUDIT_WARNING = "บันทึกแล้ว แต่ยืนยันบันทึกประวัติ (activity log) ไม่ได้ กรุณาแจ้งผู้ดูแลระบบ";
  const FILES_WARNING = "บันทึกรูปแล้ว แต่ตรวจยืนยันไฟล์ในที่เก็บรูปไม่ได้ กรุณาเปิดดูรูปนี้บนเว็บ";
  const STATUS = Object.freeze({
    queued: "รอคิว", resizing: "กำลังย่อรูป", uploading: "กำลังอัปโหลด", done: "อัปโหลดแล้ว", duplicate: "มีรูปนี้อยู่แล้ว",
    failed: "ไม่สำเร็จ", uncertain: "ไม่แน่ใจผล", skipped: "ยังไม่ได้ส่ง"
  });
  const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif";
  // F-32: after an unsure result whose effect the reloaded list does not show yet, check again 5 s and 20 s later.
  const RECHECK_DELAYS = Object.freeze([5000, 15000]);
  const RECHECK_WAIT = "กำลังตรวจผลอีกครั้ง กรุณารอสักครู่";
  const RECHECK_GIVE_UP = "ยังไม่เห็นผล · รอประมาณ 1 นาทีแล้วกด 'โหลดรายการล่าสุด' ก่อนลองอีกครั้ง";
  const RECHECK_DONE = Object.freeze({ delete: "ตรวจแล้ว: ลบรูปสำเร็จ", upload: "ตรวจแล้ว: อัปโหลดรูปสำเร็จ", save: "ตรวจแล้ว: บันทึกลำดับ รูปปก และคำบรรยายสำเร็จ" });
  const { LIMIT_PLACE: _placeLimit, ...SHARED_ERROR_MESSAGES } = ERROR_MESSAGES;
  const ROUTE_ERROR_MESSAGES = Object.freeze(Object.assign({}, SHARED_ERROR_MESSAGES, {
    LIMIT_ROUTE: "เส้นทางนี้มีรูปครบ 20 รูปแล้ว ลบรูปเดิมก่อนจึงจะเพิ่มได้",
    NOT_FOUND: "ไม่พบเส้นทางหรือรูปนี้ กรุณาโหลดรายการใหม่",
    FORBIDDEN: "คุณไม่มีสิทธิ์จัดการรูปของเส้นทางนี้"
  }));
  const PRODUCT_ERROR_MESSAGES = Object.freeze(Object.assign({}, SHARED_ERROR_MESSAGES, {
    LIMIT_PRODUCT: "สินค้านี้มีรูปครบ 10 รูปแล้ว ลบรูปเดิมก่อนจึงจะเพิ่มได้",
    NOT_FOUND: "ไม่พบสินค้าหรือรูปนี้ กรุณาโหลดรายการใหม่",
    FORBIDDEN: "คุณไม่มีสิทธิ์จัดการรูปของสินค้านี้"
  }));
  const EVENT_ERROR_MESSAGES = Object.freeze(Object.assign({}, SHARED_ERROR_MESSAGES, {
    LIMIT_EVENT: "กิจกรรมนี้มีรูปครบ 10 รูปแล้ว ลบรูปเดิมก่อนจึงจะเพิ่มได้",
    NOT_FOUND: "ไม่พบกิจกรรมหรือรูปนี้ กรุณาโหลดรายการใหม่",
    FORBIDDEN: "คุณไม่มีสิทธิ์จัดการรูปของกิจกรรมนี้"
  }));
  const GALLERY_ERROR_MESSAGES = Object.freeze(Object.assign({}, SHARED_ERROR_MESSAGES, {
    LIMIT_GALLERY: "แกลเลอรีนี้มีรูปครบ 20 รูปแล้ว ลบรูปเดิมก่อนจึงจะเพิ่มได้",
    NOT_FOUND: "ไม่พบแกลเลอรีหรือรูปนี้ กรุณาโหลดรายการใหม่",
    FORBIDDEN: "คุณไม่มีสิทธิ์จัดการรูปของแกลเลอรีนี้"
  }));
  // What differs between places, routes, products and events. Everything else is one implementation.
  const PLACE_KIND = Object.freeze({
    option: "placeId", idKey: "place_id", limitKey: "per_place", log: "[place uploads]", messages: ERROR_MESSAGES,
    list: "getPlaceUploads", upload: "uploadPlaceImage", remove: "deletePlaceUpload", retry: "retryPlaceUploadDeletes", save: "savePlaceUploads",
    keyPattern: /^uploads\/places\/[a-z0-9][a-z0-9-]{0,63}\/[a-f0-9]{32}-(?:800|1600)\.(?:webp|jpg)$/,
    closedNotice: "สถานที่นี้เก็บถาวรแล้ว อัปโหลดและแก้ลำดับไม่ได้ แต่ลบรูปได้", roomFull: "เกินจำนวนสูงสุด 20 รูปต่อสถานที่"
  });
  const ROUTE_KIND = Object.freeze({
    option: "routeId", idKey: "route_id", limitKey: "per_route", log: "[route uploads]", messages: ROUTE_ERROR_MESSAGES,
    list: "getRouteUploads", upload: "uploadRouteImage", remove: "deleteRouteUpload", retry: "retryRouteUploadDeletes", save: "saveRouteUploads",
    keyPattern: /^uploads\/routes\/[a-z0-9][a-z0-9-]{0,63}\/[a-f0-9]{32}-(?:800|1600)\.(?:webp|jpg)$/,
    closedNotice: "เส้นทางนี้เก็บถาวรหรือถูกลบแล้ว อัปโหลดและแก้ลำดับไม่ได้ แต่ลบรูปได้", roomFull: "เกินจำนวนสูงสุด 20 รูปต่อเส้นทาง"
  });
  // D36: 10 photos, "รูปหลัก" instead of "รูปปก"; without a chosen one the site uses the first photo.
  const PRODUCT_KIND = Object.freeze({
    option: "productId", idKey: "product_id", limitKey: "per_product", log: "[product uploads]", messages: PRODUCT_ERROR_MESSAGES,
    list: "getProductUploads", upload: "uploadProductImage", remove: "deleteProductUpload", retry: "retryProductUploadDeletes", save: "saveProductUploads",
    keyPattern: /^uploads\/products\/[a-z0-9][a-z0-9-]{0,63}\/[a-f0-9]{32}-(?:800|1600)\.(?:webp|jpg)$/,
    closedNotice: "สินค้านี้เก็บถาวรหรือถูกลบแล้ว อัปโหลดและแก้ลำดับไม่ได้ แต่ลบรูปได้", roomFull: "เกินจำนวนสูงสุด 10 รูปต่อสินค้า",
    title: "รูปภาพสินค้า", max: 10, cover: "รูปหลัก", noCover: "ไม่เลือกรูปหลัก (เว็บใช้รูปลำดับแรก)"
  });
  const EVENT_KIND = Object.freeze({
    option: "eventId", idKey: "event_id", limitKey: "per_event", log: "[event uploads]", messages: EVENT_ERROR_MESSAGES,
    list: "getEventUploads", upload: "uploadEventImage", remove: "deleteEventUpload", retry: "retryEventUploadDeletes", save: "saveEventUploads",
    keyPattern: /^uploads\/events\/[a-z0-9][a-z0-9-]{0,63}\/[a-f0-9]{32}-(?:800|1600)\.(?:webp|jpg)$/,
    closedNotice: "กิจกรรมนี้เก็บถาวรหรือถูกลบแล้ว อัปโหลดและแก้ลำดับไม่ได้ แต่ลบรูปได้", roomFull: "เกินจำนวนสูงสุด 10 รูปต่อกิจกรรม",
    title: "รูปภาพกิจกรรม", max: 10, cover: "รูปหลัก", noCover: "ไม่เลือกรูปหลัก (เว็บใช้รูปลำดับแรก)"
  });

  const GALLERY_KIND = Object.freeze({
    option: "mediaId", idKey: "media_id", limitKey: "per_gallery", log: "[gallery uploads]", messages: GALLERY_ERROR_MESSAGES,
    list: "getGalleryUploads", upload: "uploadGalleryImage", remove: "deleteGalleryUpload", retry: "retryGalleryUploadDeletes", save: "saveGalleryUploads",
    keyPattern: /^uploads\/gallery\/[a-z0-9][a-z0-9-]{0,63}\/[a-f0-9]{32}-(?:800|1600)\.(?:webp|jpg)$/,
    closedNotice: "แกลเลอรีนี้เก็บถาวรหรือถูกลบแล้ว อัปโหลดและแก้ลำดับไม่ได้ แต่ลบรูปได้", roomFull: "เกินจำนวนสูงสุด 20 รูปต่อแกลเลอรี",
    title: "รูปในแกลเลอรี", max: 20, coverIsFirst: true // the first photo is always the cover, so there is nothing to choose
  });

  function make(tag, className, text) {
    const node = global.document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, className, label) {
    const node = make("button", "button " + (className || ""), text);
    node.type = "button";
    if (label) node.setAttribute("aria-label", label);
    return node;
  }

  function safeOrigin(value) {
    try {
      const url = new URL(String(value || ""));
      return url.protocol === "https:" && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash ? url.origin : "";
    } catch (_error) { return ""; }
  }

  const errorMessage = (error, messages) => error && error.code === "IMAGE_REJECTED"
    ? IMAGE_REASON_MESSAGES[error.reason] || IMAGE_REASON_MESSAGES.format
    : (messages || ERROR_MESSAGES)[error && error.code] || DEFAULT_ERROR;
  const isUncertain = (error) => Boolean(error && UNCERTAIN.includes(error.code));
  const captionLength = (text) => Array.from(String(text)).length;
  // D24 condition 2 (spec v5.3): on a phone, a failed round also says to use a computer. Not for refusals a computer
  // would not change (file rules, limits, switch off, rights, conflict).
  const PHONE_HINT = "ถ้าอัปโหลดจากมือถือไม่ได้ ให้ใช้คอมพิวเตอร์";
  const NOT_DEVICE_CODES = Object.freeze(["FILE_TYPE", "FILE_SIZE", "WIDTH", "ASPECT", "ROOM", "LIMIT_PLACE", "LIMIT_ROUTE", "LIMIT_PRODUCT", "LIMIT_EVENT", "LIMIT_GALLERY", "LIMIT_DAILY", "UPLOAD_DISABLED", "FORBIDDEN", "UNAUTHORIZED", "CONFLICT"]);
  function isPhone() {
    const nav = global.navigator || {};
    if (nav.userAgentData && typeof nav.userAgentData.mobile === "boolean" && nav.userAgentData.mobile) return true;
    const ua = String(nav.userAgent || "");
    return /Android|iPhone|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && Number(nav.maxTouchPoints) > 1);
  }
  // Every caught error is logged with its code only (never the token or file contents), so a failure is visible in
  // the browser console (task 11 live bug: a valid response was shown as an error with nothing in the console).
  function logErrorFor(step, error, prefix) {
    const code = error && typeof error.code === "string" ? error.code : error && error.name ? error.name : "ERROR";
    const reason = error && typeof error.reason === "string" ? " (" + error.reason + ")" : "";
    if (global.console && typeof global.console.warn === "function") global.console.warn((prefix || "[place uploads]") + " " + step + ": " + code + reason);
  }

  function init(options) { return mount(options, PLACE_KIND); }
  function initRoute(options) { return mount(options, ROUTE_KIND); }

  function initProduct(options) { return mount(options, PRODUCT_KIND); }
  function initEvent(options) { return mount(options, EVENT_KIND); }
  function initGallery(options) { return mount(options, GALLERY_KIND); }

  function mount(options, kind) {
    const root = options.root;
    const api = options.api;
    const resize = options.resize;
    const token = options.token;
    const ownerId = options[kind.option];
    const MESSAGES = kind.messages;
    const COVER = kind.cover || "รูปปก";
    const ORDER_WORDS = kind.coverIsFirst ? "ลำดับและคำบรรยาย" : `ลำดับ ${COVER} และคำบรรยาย`;
    const owner = (extra) => Object.assign({ [kind.idKey]: ownerId }, extra || {});
    const failText = (error) => errorMessage(error, MESSAGES);
    const logError = (step, error) => logErrorFor(step, error, kind.log);
    const confirmFn = options.confirm || ((text) => global.confirm(text));
    const mediaOrigin = safeOrigin(options.mediaOrigin);
    // F-32 checks are scheduled through this (tests inject a manual scheduler); returns a cancel function.
    const schedule = typeof options.schedule === "function" ? options.schedule
      : (fn, ms) => { const id = global.setTimeout(fn, ms); return () => global.clearTimeout(id); };
    const state = {
      archived: options.archived === true, loaded: false, enabled: false, canWrite: false, limits: null,
      items: [], order: [], cover: null, captions: {}, deletePending: 0,
      busy: false, loading: false, conflict: false, queue: [], warnings: [], previews: {}, readError: false,
      checking: false, destroyed: false
    };
    let cancelCheck = null;

    // ---- DOM ----
    root.replaceChildren();
    root.classList.add("admin-uploads");
    const title = make("h2", "", kind.title || "รูปภาพที่อัปโหลด");
    title.id = "admin-uploads-title";
    root.setAttribute("aria-labelledby", title.id);
    const help = make("p", "admin-uploads__help", `รูปขึ้นเว็บทันทีที่อัปโหลดหรือบันทึก (ไม่ผ่านแบบร่าง) · สูงสุด ${kind.max || 20} รูป · กว้างอย่างน้อย 1000 px · ไฟล์ไม่เกิน 20 MB · ห้ามใส่ข้อมูลส่วนบุคคลในคำบรรยาย`);
    // Result box (owner UX round): coloured box + icon (not colour alone), right above the photo list, kept until the
    // next action, announced to screen readers. Tones: ok ✓ / warn ⚠ / error ✕ / info ℹ (progress).
    const status = make("div", "admin-uploads__result");
    status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite"); status.setAttribute("aria-atomic", "true");
    status.hidden = true;
    const statusIcon = make("span", "admin-uploads__result-icon");
    statusIcon.setAttribute("aria-hidden", "true");
    const statusText = make("span", "admin-uploads__result-text");
    const statusHint = make("span", "admin-uploads__result-hint", PHONE_HINT);
    statusHint.hidden = true;
    status.append(statusIcon, statusText, statusHint);
    const alert = make("div", "admin-uploads__alert");
    alert.setAttribute("role", "alert"); alert.hidden = true;
    const notice = make("p", "admin-uploads__notice"); notice.hidden = true;
    const uploadBox = make("div", "admin-uploads__picker");
    const pickLabel = make("label", "button admin-uploads__pick", "เลือกรูปเพื่ออัปโหลด");
    const input = make("input");
    input.type = "file"; input.multiple = true; input.accept = ACCEPT; input.className = "admin-uploads__input";
    pickLabel.append(input);
    const quota = make("p", "admin-uploads__quota");
    uploadBox.append(pickLabel, quota);
    const queueList = make("ol", "admin-uploads__queue");
    queueList.setAttribute("aria-label", "สถานะการอัปโหลด"); queueList.hidden = true;
    const recheckBox = make("div", "admin-uploads__recheck"); recheckBox.hidden = true;
    recheckBox.setAttribute("role", "status"); recheckBox.setAttribute("aria-live", "polite");
    const recheckText = make("p", "admin-uploads__recheck-text");
    const recheckReload = button("โหลดรายการล่าสุด", "admin-uploads__recheck-reload"); recheckReload.hidden = true;
    recheckBox.append(recheckText, recheckReload);
    const pendingBox = make("div", "admin-uploads__pending"); pendingBox.hidden = true;
    const pendingText = make("p");
    const retryButton = button("ลองลบไฟล์อีกครั้ง", "admin-uploads__retry");
    pendingBox.append(pendingText, retryButton);
    const conflictBox = make("div", "admin-uploads__conflict"); conflictBox.hidden = true;
    conflictBox.setAttribute("role", "alert");
    const reloadButton = button("โหลดรายการล่าสุด", "admin-uploads__reload");
    conflictBox.append(make("p", "", MESSAGES.CONFLICT), reloadButton);
    const readErrorBox = make("div", "admin-uploads__read-error"); readErrorBox.hidden = true;
    const readRetry = button("ลองโหลดอีกครั้ง");
    readErrorBox.append(readRetry);
    const noCover = make("label", "admin-uploads__no-cover");
    const noCoverInput = make("input"); noCoverInput.type = "radio"; noCoverInput.name = "admin-uploads-cover"; noCoverInput.value = "";
    noCover.append(noCoverInput, make("span", "", " " + (kind.noCover || "ไม่ใช้รูปที่อัปโหลดเป็นรูปปก (ใช้รูปปกเดิม)")));
    const list = make("ol", "admin-uploads__list");
    list.setAttribute("aria-label", "รูปที่อัปโหลด ตามลำดับที่แสดงบนเว็บ");
    const empty = make("p", "admin-uploads__empty", "ยังไม่มีรูปที่อัปโหลด");
    const saveBar = make("div", "admin-uploads__savebar"); saveBar.hidden = true;
    const saveButton = button("บันทึก" + ORDER_WORDS, "admin-uploads__save");
    const discardButton = button("ยกเลิกการแก้ไข", "admin-uploads__discard");
    saveBar.append(make("p", "", `มีการแก้ไข${ORDER_WORDS}ที่ยังไม่บันทึก (อัปโหลดและลบได้หลังบันทึกหรือยกเลิก)`), saveButton, discardButton);
    root.append(title, help, notice, readErrorBox, uploadBox, status, alert, queueList, recheckBox, pendingBox, conflictBox, noCover, list, empty, saveBar);

    // ---- model helpers ----
    const serverIds = () => state.items.map((item) => item.upload_id);
    const byId = (id) => state.items.find((item) => item.upload_id === id);
    const serverCover = () => { if (kind.coverIsFirst) return null; const cover = state.items.find((item) => item.is_cover); return cover ? cover.upload_id : null; };
    function resetLocal() {
      state.order = serverIds();
      state.cover = serverCover();
      state.captions = {};
      state.items.forEach((item) => { state.captions[item.upload_id] = { th: item.caption_th, en: item.caption_en }; });
    }
    function dirty() {
      if (state.order.join(",") !== serverIds().join(",") || state.cover !== serverCover()) return true;
      return state.items.some((item) => { const c = state.captions[item.upload_id]; return c && (c.th !== item.caption_th || c.en !== item.caption_en); });
    }
    const locked = () => state.busy || state.checking;
    const canUpload = () => state.enabled && !state.archived && !state.conflict;
    const canEdit = () => !state.archived && !state.conflict;
    const ICONS = { ok: "✓", warn: "⚠", error: "✕", info: "ℹ" };
    function say(text, tone, hint) {
      const kind = ICONS[tone] ? tone : "info";
      statusText.textContent = text || "";
      statusHint.hidden = !(text && hint === true);
      statusIcon.textContent = text ? ICONS[kind] : "";
      status.dataset.tone = text ? kind : "";
      status.className = "admin-uploads__result" + (text ? " admin-uploads__result--" + kind : "");
      status.hidden = !text;
    }
    function warn(text) {
      if (!state.warnings.includes(text)) state.warnings.push(text);
      alert.replaceChildren(...state.warnings.map((entry) => make("p", "", entry)));
      alert.hidden = false;
    }
    // The per-photo lines belong to one upload round; any new action starts with an empty list (owner polish).
    function clearQueue() { state.queue = []; renderQueue(); }
    function clearWarnings() { state.warnings = []; alert.replaceChildren(); alert.hidden = true; showRecheck(""); }
    function showRecheck(text, withReload) {
      recheckText.textContent = text || "";
      recheckBox.hidden = !text;
      recheckReload.hidden = !(text && withReload === true);
    }
    function applyList(data) {
      state.loaded = true; state.readError = false;
      state.enabled = data.enabled; state.canWrite = data.can_write; state.limits = data.limits;
      state.items = data.items.slice().sort((a, b) => a.sort_order - b.sort_order);
      state.deletePending = data.delete_pending; state.conflict = false;
      resetLocal();
    }
    function thumbnail(item) {
      if (state.previews[item.upload_id]) return state.previews[item.upload_id];
      return mediaOrigin && kind.keyPattern.test(item.key_small) ? mediaOrigin + "/" + item.key_small : "";
    }

    // ---- rendering ----
    function renderQueue() {
      queueList.hidden = state.queue.length === 0;
      queueList.replaceChildren(...state.queue.map((entry) => {
        const li = make("li", "admin-uploads__queue-item admin-uploads__queue-item--" + entry.state);
        li.append(make("span", "admin-uploads__queue-name", entry.name), make("span", "admin-uploads__queue-state", STATUS[entry.state] + (entry.detail ? ": " + entry.detail : "")));
        return li;
      }));
    }
    function renderControls() {
      const isDirty = dirty();
      const busy = locked();
      root.setAttribute("aria-busy", busy ? "true" : "false");
      readErrorBox.hidden = !state.readError;
      notice.hidden = !(state.archived || (state.loaded && !state.enabled));
      notice.textContent = state.archived ? kind.closedNotice : `ปิดการอัปโหลดรูปอยู่ในขณะนี้ (ยังลบ เรียงลำดับ เปลี่ยน${COVER} และแก้คำบรรยายได้)`;
      uploadBox.hidden = !state.loaded || !canUpload();
      input.disabled = busy || isDirty;
      pickLabel.classList.toggle("is-disabled", input.disabled);
      if (state.limits) {
        const left = Math.max(0, state.limits[kind.limitKey] - state.items.length);
        quota.textContent = `เพิ่มได้อีก ${left} รูป · วันนี้อัปโหลดได้อีก ${state.limits.daily_left} รูป`;
      }
      pendingBox.hidden = state.deletePending === 0;
      pendingText.textContent = `ไฟล์ของรูปที่ลบแล้ว ${state.deletePending} รายการ ยังลบออกจากที่เก็บรูปไม่สำเร็จ (รูปไม่แสดงบนเว็บแล้ว)`;
      retryButton.disabled = busy;
      conflictBox.hidden = !state.conflict;
      reloadButton.disabled = busy;
      saveBar.hidden = !isDirty || state.conflict;
      saveButton.disabled = busy || !canEdit();
      discardButton.disabled = busy;
      noCover.hidden = kind.coverIsFirst === true || !state.loaded || state.items.length === 0;
      noCoverInput.checked = state.cover === null;
      noCoverInput.disabled = busy || !canEdit();
      list.querySelectorAll("button, input").forEach((control) => {
        const role = control.dataset.role;
        if (role === "delete") control.disabled = busy || isDirty;
        else if (role === "up") control.disabled = busy || !canEdit() || control.dataset.first === "true";
        else if (role === "down") control.disabled = busy || !canEdit() || control.dataset.last === "true";
        else control.disabled = busy || !canEdit();
      });
    }
    function render(focus) {
      empty.hidden = !state.loaded || state.order.length > 0;
      list.replaceChildren(...state.order.map((id, index) => {
        const item = byId(id);
        const number = index + 1;
        const li = make("li", "admin-uploads__item");
        li.dataset.uploadId = id;
        const figure = make("figure", "admin-uploads__figure");
        const source = thumbnail(item);
        if (source) {
          const image = make("img", "admin-uploads__thumb");
          image.src = source; image.loading = "lazy"; image.decoding = "async";
          image.width = item.width_small; image.height = item.height_small;
          image.alt = (state.captions[id] && state.captions[id].th) || `รูปที่ ${number}`;
          figure.append(image);
        } else {
          figure.append(make("div", "admin-uploads__thumb admin-uploads__thumb--none", "ไม่มีตัวอย่างรูป"));
        }
        figure.append(make("figcaption", "", `รูปที่ ${number} · ${item.width_large}×${item.height_large} · ${item.format === "jpeg" ? "JPEG" : "WebP"}`));
        const coverLabel = make(kind.coverIsFirst ? "div" : "label", "admin-uploads__cover");
        const coverInput = make("input");
        let toFront = null;
        coverInput.type = "radio"; coverInput.name = "admin-uploads-cover"; coverInput.value = id; coverInput.checked = state.cover === id;
        coverInput.dataset.role = "cover";
        if (!kind.coverIsFirst) coverLabel.append(coverInput, make("span", "", ` ใช้เป็น${COVER}`));
        else if (index === 0) coverLabel.append(make("strong", "admin-uploads__cover-badge", "★ หน้าปก"));
        else {
          toFront = button("ตั้งเป็นหน้าปก", "button--secondary", `ตั้งรูปที่ ${number} เป็นหน้าปก`); toFront.dataset.role = "front";
          toFront.addEventListener("click", () => move(id, -index, "down"));
          coverLabel.append(toFront);
        }
        const fields = make("div", "admin-uploads__captions");
        for (const [lang, labelText] of [["th", "คำบรรยาย (ไทย)"], ["en", "Caption (English)"]]) {
          const label = make("label", "", labelText);
          const field = make("input");
          field.type = "text"; field.maxLength = 200; field.value = state.captions[id] ? state.captions[id][lang] : "";
          field.dataset.role = "caption"; field.dataset.lang = lang;
          field.setAttribute("aria-label", `${labelText} รูปที่ ${number}`);
          field.addEventListener("input", () => { state.captions[id][lang] = field.value; renderControls(); });
          label.append(field);
          fields.append(label);
        }
        const actions = make("div", "admin-uploads__actions");
        const up = button("ขึ้น", "admin-uploads__up", `เลื่อนรูปที่ ${number} ขึ้น`);
        up.dataset.role = "up"; up.dataset.first = String(index === 0);
        const down = button("ลง", "admin-uploads__down", `เลื่อนรูปที่ ${number} ลง`);
        down.dataset.role = "down"; down.dataset.last = String(index === state.order.length - 1);
        const remove = button("ลบ", "admin-uploads__delete", `ลบรูปที่ ${number}`);
        remove.dataset.role = "delete";
        up.addEventListener("click", () => move(id, -1, "up"));
        down.addEventListener("click", () => move(id, 1, "down"));
        remove.addEventListener("click", () => removeItem(id));
        coverInput.addEventListener("change", () => { if (coverInput.checked) { state.cover = id; renderControls(); } });
        actions.append(up, down, remove);
        li.append(figure, coverLabel, fields, actions);
        return li;
      }));
      renderControls();
      if (focus) {
        const target = list.querySelector(`li[data-upload-id="${focus.id}"] [data-role="${focus.role}"]`);
        const fallback = list.querySelector(`li[data-upload-id="${focus.id}"] [data-role="${focus.role === "up" ? "down" : "up"}"]`);
        const node = target && !target.disabled ? target : fallback;
        if (node && typeof node.focus === "function") node.focus();
      }
    }

    // ---- actions ----
    async function load(message, tone, hint) {
      if (state.loading) return false;
      state.loading = true;
      readRetry.disabled = true;
      say("กำลังโหลดรายการรูป", "info");
      try {
        const data = await api[kind.list](token, owner());
        if (!data.can_write) { root.hidden = true; return false; }
        applyList(data);
        root.hidden = false;
        if (message) say(message, tone || "ok", hint);
      } catch (error) {
        logError("load", error);
        state.readError = true;
        root.hidden = false;
        say("โหลดรายการรูปไม่สำเร็จ · " + failText(error), "error");
      } finally {
        state.loading = false;
        readRetry.disabled = false;
      }
      if (state.loaded && !state.readError && !message) say("");
      render();
      return state.loaded && !state.readError;
    }

    // expect: { seen() → the reloaded list shows the intended result, done: confirmation text }. Never resends.
    async function reloadAfterUncertain(text, hint, expect) {
      warn(text);
      const loaded = await load(STATUS.uncertain, "warn", hint);
      if (!expect || state.destroyed) return;
      if (loaded && expect.seen()) { showRecheck(expect.done); return; }
      state.checking = true;
      showRecheck(RECHECK_WAIT);
      renderControls();
      recheck(expect, hint, 0);
    }

    function stopChecks() {
      if (cancelCheck) { cancelCheck(); cancelCheck = null; }
      state.checking = false;
    }

    function recheck(expect, hint, step) {
      cancelCheck = schedule(async () => {
        cancelCheck = null;
        // Leaving or closing the section cancels; a stale timer does nothing.
        if (!state.checking || state.destroyed || !root.isConnected) { stopChecks(); return; }
        const loaded = await load(STATUS.uncertain, "warn", hint);
        if (!state.checking || state.destroyed) return;
        if (loaded && expect.seen()) { state.checking = false; showRecheck(expect.done); renderControls(); return; }
        if (step + 1 < RECHECK_DELAYS.length) { showRecheck(RECHECK_WAIT); recheck(expect, hint, step + 1); return; }
        state.checking = false;
        showRecheck(RECHECK_GIVE_UP, true);
        renderControls();
      }, RECHECK_DELAYS[step]);
    }

    function move(id, step, role) {
      if (locked() || !canEdit()) return;
      const index = state.order.indexOf(id);
      const target = index + step;
      if (index < 0 || target < 0 || target >= state.order.length) return;
      state.order.splice(index, 1);
      state.order.splice(target, 0, id);
      say(`ย้ายรูปไปเป็นลำดับที่ ${target + 1} แล้ว (ยังไม่บันทึก)`, "info");
      render({ id, role });
    }

    function captionsPayload() {
      const result = {};
      for (const id of state.order) {
        const caption = state.captions[id];
        const th = caption.th.trim(), en = caption.en.trim();
        if (captionLength(th) > 200 || captionLength(en) > 200) return null;
        result[id] = { th, en };
      }
      return result;
    }

    async function save() {
      if (locked() || !canEdit() || !dirty()) return;
      const captions = captionsPayload();
      if (!captions) { say("คำบรรยายยาวเกิน 200 ตัวอักษร", "error"); return; }
      state.busy = true; clearWarnings(); clearQueue(); say("กำลังบันทึก", "info"); renderControls();
      let expectSave = null;
      try {
        const intended = { order: state.order.slice(), cover: state.cover, captions };
        expectSave = {
          done: `ตรวจแล้ว: บันทึก${ORDER_WORDS}สำเร็จ`,
          seen: () => serverIds().join(",") === intended.order.join(",") && serverCover() === intended.cover &&
            state.items.every((item) => intended.captions[item.upload_id] && intended.captions[item.upload_id].th === item.caption_th && intended.captions[item.upload_id].en === item.caption_en)
        };
        const result = await api[kind.save](token, owner({ expected_ids: serverIds(), order: state.order.slice(), cover_id: state.cover, captions }));
        state.items = result.items.slice().sort((a, b) => a.sort_order - b.sort_order);
        resetLocal();
        say(`บันทึก${ORDER_WORDS}แล้ว`, "ok");
        if (result.audit_status === "unconfirmed") warn(AUDIT_WARNING);
        state.busy = false; render();
      } catch (error) {
        logError("save", error);
        state.busy = false;
        if (error && error.code === "CONFLICT") { state.conflict = true; say(MESSAGES.CONFLICT, "warn"); render(); }
        else if (isUncertain(error)) { say(STATUS.uncertain, "warn"); await reloadAfterUncertain(UNCERTAIN_CHANGE, undefined, expectSave); }
        else { say(failText(error), "error"); renderControls(); }
      }
    }

    function discard() {
      if (locked()) return;
      resetLocal();
      clearQueue();
      say("ยกเลิกการแก้ไขแล้ว", "info");
      render();
    }

    async function removeItem(id) {
      if (locked() || dirty()) return;
      const index = state.order.indexOf(id);
      if (index < 0 || !confirmFn(`ลบรูปที่ ${index + 1} ออกจากเว็บไซต์และที่เก็บรูป? การลบย้อนกลับไม่ได้`)) return;
      state.busy = true; clearWarnings(); clearQueue(); say("กำลังลบรูป", "info"); renderControls();
      try {
        const result = await api[kind.remove](token, owner({ upload_id: id, expected_ids: serverIds() }));
        state.items = state.items.filter((item) => item.upload_id !== id);
        if (state.previews[id] && global.URL && global.URL.revokeObjectURL) global.URL.revokeObjectURL(state.previews[id]);
        delete state.previews[id];
        resetLocal();
        if (!result.file_deleted) { state.deletePending += 1; say("ลบรูปออกจากเว็บแล้ว แต่ลบไฟล์ในที่เก็บรูปยังไม่สำเร็จ · กดลองลบไฟล์อีกครั้งได้", "warn"); }
        else say("ลบรูปแล้ว", "ok");
        if (result.audit_status === "unconfirmed") warn(AUDIT_WARNING);
        state.busy = false; render();
      } catch (error) {
        logError("delete", error);
        state.busy = false;
        if (error && error.code === "CONFLICT") { state.conflict = true; say(MESSAGES.CONFLICT, "warn"); render(); }
        else if (isUncertain(error)) { say(STATUS.uncertain, "warn"); await reloadAfterUncertain(UNCERTAIN_CHANGE, undefined, { done: RECHECK_DONE.delete, seen: () => !byId(id) }); }
        else { say(failText(error), "error"); renderControls(); }
      }
    }

    async function retryDeletes() {
      if (locked()) return;
      state.busy = true; clearQueue(); say("กำลังลองลบไฟล์อีกครั้ง", "info"); renderControls();
      try {
        const result = await api[kind.retry](token, owner());
        state.deletePending = result.still_pending;
        say(result.still_pending ? `ยังลบไฟล์ไม่สำเร็จ ${result.still_pending} รายการ กรุณาลองใหม่ภายหลัง` : "ลบไฟล์ที่ค้างอยู่ครบแล้ว", result.still_pending ? "warn" : "ok");
      } catch (error) {
        logError("retry deletes", error);
        say(isUncertain(error) ? "ไม่แน่ใจผล กรุณาโหลดรายการใหม่" : failText(error), isUncertain(error) ? "warn" : "error");
      }
      state.busy = false; renderControls();
    }

    async function uploadOne(entry) {
      entry.state = "resizing"; entry.detail = ""; renderQueue();
      let prepared;
      try { prepared = await resize.prepare(entry.file); }
      catch (error) { logError("resize", error); entry.state = "failed"; entry.code = error && error.code || "DECODE"; entry.detail = error && error.message || resize.MESSAGES.DECODE; renderQueue(); return "next"; }
      const megabytes = ((prepared.large.bytes.length + prepared.small.bytes.length) / 1048576).toFixed(1);
      entry.state = "uploading"; entry.detail = `${megabytes} MB อาจใช้เวลาถึง 1 นาที`; renderQueue();
      say(`กำลังอัปโหลด ${entry.name}`, "info");
      try {
        entry.before = serverIds();
        const result = await api[kind.upload](token, owner({ format: prepared.format, large_b64: resize.toBase64(prepared.large.bytes), small_b64: resize.toBase64(prepared.small.bytes) }));
        const item = result.item;
        if (!byId(item.upload_id)) {
          state.items.push(item);
          state.order.push(item.upload_id);
          state.captions[item.upload_id] = { th: item.caption_th, en: item.caption_en };
          if (global.URL && typeof global.URL.createObjectURL === "function" && global.Blob) {
            state.previews[item.upload_id] = global.URL.createObjectURL(new global.Blob([prepared.small.bytes], { type: "image/" + prepared.format }));
          }
        }
        if (!result.duplicate && state.limits) state.limits.daily_left = Math.max(0, state.limits.daily_left - 1);
        entry.state = result.duplicate ? "duplicate" : "done"; entry.detail = "";
        if (result.audit_status === "unconfirmed") warn(AUDIT_WARNING);
        if (result.files_verified === false) warn(FILES_WARNING);
        renderQueue(); render();
        return "next";
      } catch (error) {
        logError("upload", error);
        if (isUncertain(error)) { entry.state = "uncertain"; entry.code = error.code; entry.detail = ""; renderQueue(); return "uncertain"; }
        entry.state = "failed"; entry.code = error && error.code || "SERVER_ERROR"; entry.detail = failText(error); renderQueue();
        return error && error.code === "IMAGE_REJECTED" ? "next" : error && error.code === "CONFLICT" ? "conflict" : "stop";
      }
    }

    // Duplicates are counted apart from uploads (owner: "0 จาก 1" read like a failure).
    function uploadSummary(queue) {
      const count = (name) => queue.filter((entry) => entry.state === name).length;
      const done = count("done"), duplicate = count("duplicate"), failed = count("failed"), skipped = count("skipped");
      const extras = (duplicate ? ` · มีอยู่แล้ว ${duplicate} รูป` : "") + (skipped ? ` · ยังไม่ได้ส่ง ${skipped} รูป` : "");
      if (!failed && !skipped) return { text: `อัปโหลดเสร็จ ${done} รูป` + extras, tone: duplicate ? "warn" : "ok" };
      if (!done && !duplicate) {
        const first = queue.find((entry) => entry.state === "failed");
        const reason = failed === 1 && first && first.detail ? `: ${first.detail}` : " (ดูรายการด้านล่าง)";
        return { text: `อัปโหลดไม่สำเร็จ ${failed} รูป${reason}` + (skipped ? ` · ยังไม่ได้ส่ง ${skipped} รูป` : ""), tone: "error" };
      }
      return { text: `อัปโหลดเสร็จ ${done} จาก ${queue.length} รูป` + (failed ? ` · ไม่สำเร็จ ${failed} รูป (ดูรายการด้านล่าง)` : "") + extras, tone: "warn" };
    }

    async function pick(files) {
      if (locked() || !canUpload() || dirty()) return;
      const picked = Array.from(files || []);
      if (!picked.length) return;
      const room = Math.max(0, state.limits[kind.limitKey] - state.items.length);
      state.queue = picked.map((file, index) => ({ file, name: String(file.name || `รูปที่ ${index + 1}`), state: index < room ? "queued" : "failed", code: index < room ? "" : "ROOM", detail: index < room ? "" : kind.roomFull }));
      state.busy = true; clearWarnings(); renderQueue(); renderControls();
      let outcome = "next";
      for (const entry of state.queue) {
        if (entry.state !== "queued") continue;
        if (outcome !== "next") { entry.state = "skipped"; continue; }
        outcome = await uploadOne(entry);
      }
      state.busy = false;
      renderQueue();
      const hint = isPhone() && state.queue.some((entry) => entry.state === "uncertain" || entry.state === "failed" && !NOT_DEVICE_CODES.includes(entry.code));
      if (outcome === "uncertain") {
        const unsure = state.queue.find((entry) => entry.state === "uncertain");
        const before = unsure && unsure.before || serverIds();
        say(STATUS.uncertain, "warn", hint);
        await reloadAfterUncertain(UNCERTAIN_UPLOAD, hint, { done: RECHECK_DONE.upload, seen: () => state.items.some((item) => !before.includes(item.upload_id)) });
      }
      else if (outcome === "conflict") { state.conflict = true; say(MESSAGES.CONFLICT, "warn"); render(); }
      else { const summary = uploadSummary(state.queue); say(summary.text, summary.tone, hint); render(); }
      return outcome;
    }

    input.addEventListener("change", () => { const files = input.files; const copy = Array.from(files || []); input.value = ""; pick(copy); });
    saveButton.addEventListener("click", save);
    discardButton.addEventListener("click", discard);
    retryButton.addEventListener("click", retryDeletes);
    reloadButton.addEventListener("click", () => { clearWarnings(); load("โหลดรายการล่าสุดแล้ว", "ok"); });
    recheckReload.addEventListener("click", () => { if (locked()) return; clearWarnings(); load("โหลดรายการล่าสุดแล้ว", "ok"); });
    readRetry.addEventListener("click", () => load());
    noCoverInput.addEventListener("change", () => { if (noCoverInput.checked) { state.cover = null; renderControls(); } });
    // A running F-32 check is a read: leaving the page is safe then and is not asked about.
    const beforeUnload = (event) => { if (state.busy || dirty()) { event.preventDefault(); event.returnValue = ""; } };
    if (global.addEventListener) global.addEventListener("beforeunload", beforeUnload);

    const controller = {
      load, pick, save, discard, retryDeletes,
      remove: removeItem,
      move: (id, step) => move(id, step, step < 0 ? "up" : "down"),
      setCover: (id) => { if (locked() || !canEdit()) return; state.cover = id; render(); },
      setCaption: (id, lang, text) => { if (state.captions[id]) { state.captions[id][lang] = text; render(); } },
      snapshot: () => JSON.parse(JSON.stringify({ loaded: state.loaded, enabled: state.enabled, archived: state.archived, items: serverIds(), order: state.order, cover: state.cover,
        dirty: dirty(), busy: state.busy, conflict: state.conflict, deletePending: state.deletePending, warnings: state.warnings, status: statusText.textContent, tone: status.dataset.tone || "",
        queue: state.queue.map((entry) => ({ name: entry.name, state: entry.state, detail: entry.detail })), limits: state.limits })),
      // Leaving or closing the section: stops pending F-32 checks and the leave warning of this instance.
      destroy: () => {
        state.destroyed = true;
        stopChecks();
        if (global.removeEventListener) global.removeEventListener("beforeunload", beforeUnload);
      }
    };
    return load().then(() => controller);
  }

  global.TakhunAdminPlaceUploads = Object.freeze({ init, IMAGE_REASON_MESSAGES, ERROR_MESSAGES });
  global.TakhunAdminRouteUploads = Object.freeze({ init: initRoute, IMAGE_REASON_MESSAGES, ERROR_MESSAGES: ROUTE_ERROR_MESSAGES });
  global.TakhunAdminProductUploads = Object.freeze({ init: initProduct, IMAGE_REASON_MESSAGES, ERROR_MESSAGES: PRODUCT_ERROR_MESSAGES });
  global.TakhunAdminEventUploads = Object.freeze({ init: initEvent, IMAGE_REASON_MESSAGES, ERROR_MESSAGES: EVENT_ERROR_MESSAGES });
  global.TakhunAdminGalleryUploads = Object.freeze({ init: initGallery, IMAGE_REASON_MESSAGES, ERROR_MESSAGES: GALLERY_ERROR_MESSAGES });
})(typeof window !== "undefined" ? window : globalThis);
