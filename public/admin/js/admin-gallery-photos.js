"use strict";

// Gallery photos in Admin (spec D38; server: the gallery part of MediaUploadService.gs). One gallery item = one photo.
// admin-gallery.js owns the list and the text editor; this file adds: "เพิ่มภาพ" (up to 10 photos at once, each becomes
// an item), the photo box in the editor (change or remove the photo), the order page and the list thumbnails.
// A photo is saved in three steps: create the item, upload the file, publish. The item id is made here, so repeating a
// step after an unsure answer never makes a second item, and "ลองใหม่" continues from the step that failed.
(function createAdminGalleryPhotos(global) {
  const BATCH = 10;
  const CATEGORIES = Object.freeze([["dam_lake", "เขื่อนและทะเลสาบ"], ["mountain_nature", "ภูเขาและธรรมชาติ"], ["community_life", "ชุมชนและวิถีชีวิต"], ["food_fruit", "อาหารและผลไม้"], ["activity_tradition", "กิจกรรมและประเพณี"]]);
  const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif";
  const ICONS = Object.freeze({ ok: "✓", warn: "⚠", error: "✕", info: "ℹ" });
  const UNCERTAIN = Object.freeze(["TIMEOUT", "NETWORK_ERROR", "HTTP_ERROR", "MALFORMED_RESPONSE", "REDIRECT_BOUNCE", "OUTCOME_UNKNOWN"]);
  const STOP = Object.freeze(["UNAUTHORIZED", "FORBIDDEN", "LIMIT_DAILY", "UPLOAD_DISABLED"]); // the next photo would fail too
  const UNSURE = "ไม่แน่ใจผล กรุณากดลองใหม่ ระบบจะตรวจให้ก่อนและไม่สร้างรายการซ้ำ";
  const PHONE_HINT = "ถ้าอัปโหลดจากมือถือไม่ได้ ให้ใช้คอมพิวเตอร์";
  const MESSAGES = Object.freeze({
    UPLOAD_DISABLED: "ปิดการอัปโหลดรูปอยู่ในขณะนี้",
    LIMIT_DAILY: "วันนี้อัปโหลดรูปครบจำนวนที่กำหนดแล้ว กรุณาลองใหม่พรุ่งนี้",
    LIMIT_GALLERY: "รายการนี้มีรูปเก่าค้างอยู่ กรุณาลบรูปเก่าก่อน",
    STORAGE_ERROR: "เชื่อมต่อที่เก็บรูปไม่สำเร็จ กรุณาลองใหม่",
    BUSY: "ระบบกำลังบันทึกงานอื่น กรุณาลองใหม่อีกครั้ง",
    CONTENT_LOCK: "ระบบกำลังบันทึกงานอื่น กรุณาลองใหม่อีกครั้ง",
    CONFLICT: "ข้อมูลถูกแก้ไขจากที่อื่น โหลดข้อมูลล่าสุดให้แล้ว กรุณาตรวจก่อนทำอีกครั้ง",
    NOT_FOUND: "ไม่พบรายการนี้ หรือรายการถูกเก็บถาวรแล้ว",
    WRITE_REJECTED: "ไม่ได้บันทึก: ชีตปลายทางยังไม่พร้อม กรุณาแจ้งผู้ดูแลระบบ",
    FORBIDDEN: "บัญชีนี้ไม่มีสิทธิ์จัดการแกลเลอรี",
    UNAUTHORIZED: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่",
    VALIDATION_ERROR: "ข้อมูลไม่ผ่านการตรวจสอบ ข้อความต้องไม่ขึ้นต้นด้วย = + - @ ' และต้องไม่มีเครื่องหมาย < >"
  });
  const REASONS = Object.freeze({
    format: "ไฟล์รูปไม่ถูกต้อง กรุณาเลือกรูปอื่น", exif: "รูปยังมีข้อมูลแฝง (EXIF/GPS) กรุณาเลือกรูปใหม่", width: "รูปต้องกว้างอย่างน้อย 1000 px",
    aspect: "รูปยาวหรือกว้างเกิน 4:1 กรุณาครอปรูปก่อนอัปโหลด", size: "ไฟล์รูปใหญ่เกินกำหนด", mismatch: "ไฟล์รูปไม่ตรงกัน กรุณาเลือกรูปใหม่"
  });

  const unsure = (error) => Boolean(error && UNCERTAIN.includes(error.code));
  const messageOf = (error) => unsure(error) ? UNSURE : error && error.code === "IMAGE_REJECTED" ? REASONS[error.reason] || REASONS.format : MESSAGES[error && error.code] || "เกิดข้อผิดพลาดของระบบ กรุณาลองใหม่";
  function warn(step, error) { if (global.console && global.console.warn) global.console.warn("[gallery photos] " + step + ": " + (error && (error.code || error.name) || "ERROR")); }

  function make(tag, className, text) {
    const node = global.document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(text, onClick, className) {
    const node = make("button", "button " + (className || ""), text);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }
  function field(text, input) { const label = make("label", "content-field", text); label.append(" ", input); return label; }
  function option(value, text) { const node = make("option", "", text); node.value = value; return node; }
  function picker(text, multiple, onPick) {
    const label = make("label", "button admin-uploads__pick"), input = make("input", "admin-uploads__input");
    input.type = "file"; input.accept = ACCEPT; input.multiple = multiple;
    input.addEventListener("input", (event) => event.stopPropagation());
    input.addEventListener("change", (event) => { event.stopPropagation(); const files = Array.from(input.files || []); input.value = ""; if (files.length) onPick(files); });
    label.append(make("span", "", text), input);
    return { label, input, enable(on) { input.disabled = !on; label.classList.toggle("is-disabled", !on); } };
  }
  function resultBox() {
    const node = make("div", "admin-uploads__result"), icon = make("span", "admin-uploads__result-icon"), text = make("span", "admin-uploads__result-text");
    node.setAttribute("role", "status"); node.setAttribute("aria-live", "polite"); icon.setAttribute("aria-hidden", "true");
    node.append(icon, text); node.hidden = true;
    return { node, hide() { node.hidden = true; }, show(message, tone) { node.className = "admin-uploads__result admin-uploads__result--" + tone; icon.textContent = ICONS[tone]; text.textContent = message; node.hidden = false; } };
  }
  function mediaOrigin() {
    let config = global.APP_CONFIG;
    try { if (typeof APP_CONFIG !== "undefined") config = APP_CONFIG; } catch (_error) { /* window property only */ }
    try { const url = new URL(String(config && config.MEDIA_ORIGIN || "")); return url.protocol === "https:" ? url.origin : ""; } catch (_error) { return ""; }
  }
  // randomUUID needs a secure page; the LAN test page is plain http.
  function newId() {
    const bytes = global.crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = bytes[6] & 0x0f | 0x40; bytes[8] = bytes[8] & 0x3f | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return "gal-" + [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  }
  const isPhone = () => /Android|iPhone|iPod|Mobile/i.test(String(global.navigator && global.navigator.userAgent || ""));

  // options: { api, token, canWrite, nodes: { listView, add, order, addView, orderView, panel, notice, pending }, reloadList() }
  function init(options) {
    const { api, token, canWrite, nodes, reloadList } = options;
    const resize = options.resize || global.TakhunImageResize;
    let data = null, places = [], approved = null, busy = false, rows = [], panel = null;
    const photosOf = (id) => data ? data.items.filter((item) => item.media_id === id) : [];
    const placeName = (id) => { const place = places.find((entry) => entry.place_id === id); return place ? place.name_th || place.place_id : ""; };
    const notice = resultBox();
    nodes.notice.replaceChildren(notice.node);

    // ---- data ----

    async function load() {
      try { data = await api.getGalleryUploads(token); return true; }
      catch (error) { warn("load", error); data = null; return false; }
      finally { renderThumbs(); renderBar(); }
    }
    async function loadPlaces() {
      const found = [];
      try {
        for (let page = 1; page <= 20; page += 1) {
          const result = await api.getPlaces(token, { status: "all", page, page_size: 100 });
          found.push(...result.items);
          if (page >= result.total_pages) break;
        }
        places = found;
      } catch (error) { warn("places", error); }
      if (options.onPlaces) options.onPlaces();
      if (addForm) fillPlaces();
    }
    const placesReady = canWrite ? loadPlaces() : Promise.resolve();
    // Photos that ship with the site (media manifest): asked for once, only when an item has no uploaded photo.
    function approvedPhotos() {
      if (!approved) approved = api.getGalleryMediaOptions(token, { page: 1, page_size: 100 }).then((result) => new Map(result.items.map((item) => [item.media_id, item])), (error) => { warn("approved", error); approved = null; return new Map(); });
      return approved;
    }

    // ---- list: thumbnails and buttons ----

    function photoImage(photo, alt) {
      const image = make("img", "admin-gallery__thumb-img");
      image.src = mediaOrigin() + "/" + photo.key_small; image.width = photo.width_small; image.height = photo.height_small; image.alt = alt; image.loading = "lazy";
      return image;
    }
    async function fillThumb(box, id) {
      const photo = photosOf(id)[0];
      if (photo) { box.replaceChildren(photoImage(photo, "")); return; }
      if (!data) { box.replaceChildren(make("span", "", "กำลังโหลดรูป…")); return; }
      box.replaceChildren(make("span", "", "ยังไม่มีรูป"));
      const item = id.startsWith("gal-") ? null : (await approvedPhotos()).get(id);
      if (!item || photosOf(id)[0]) return;
      const image = make("img", "admin-gallery__thumb-img");
      image.src = "../" + item.outputs[0].path; image.alt = "";
      box.replaceChildren(image);
    }
    function renderThumbs() { nodes.listView.querySelectorAll("[data-gallery-thumb]").forEach((box) => fillThumb(box, box.dataset.galleryThumb)); }
    function decorate(card, item) {
      if (item.media_type !== "image") return;
      const box = make("div", "admin-gallery__thumb");
      box.dataset.galleryThumb = item.media_id;
      card.prepend(box);
      fillThumb(box, item.media_id);
    }
    function renderBar() {
      nodes.add.hidden = !canWrite;
      nodes.order.hidden = !canWrite || !data || data.published.length < 2;
      nodes.pending.hidden = !canWrite || !data || !data.delete_pending;
    }
    nodes.pending.replaceChildren(make("p", "", "ไฟล์รูปเก่าบางไฟล์ยังลบจากที่เก็บรูปไม่เสร็จ (ไม่แสดงบนเว็บแล้ว)"), button("ลบไฟล์เก่าอีกครั้ง", async () => {
      if (busy) return;
      busy = true;
      try { await api.retryGalleryUploadDeletes(token); } catch (error) { warn("retry", error); }
      await load(); busy = false;
    }, "button--secondary"));

    function showList(message, tone) {
      nodes.addView.hidden = true; nodes.orderView.hidden = true; nodes.listView.hidden = false;
      rows.splice(0).forEach(dropRow);
      if (message) notice.show(message, tone); else notice.hide();
      reloadList(); load();
    }

    // ---- add photos ----

    let addForm = null;
    function buildAdd() {
      const f = { result: resultBox(), category: make("select"), place: make("select"), credit: make("input"), list: make("ol", "admin-gallery__new-list"), quota: make("p", "content-hint") };
      f.category.required = true; f.category.name = "new_category";
      f.category.append(option("", "เลือกหมวดหมู่"), ...CATEGORIES.map(([value, text]) => option(value, text)));
      f.place.name = "new_place"; f.credit.name = "new_credit"; f.credit.maxLength = 500;
      f.pick = picker("เลือกรูป (ครั้งละไม่เกิน " + BATCH + " รูป)", true, pickFiles);
      f.back = button("กลับรายการ", () => { if (mayLeave()) showList(); }, "button--secondary");
      f.draft = button("บันทึกฉบับร่าง", () => saveRows(false), "button--secondary");
      f.publish = button("บันทึกและเผยแพร่", () => saveRows(true));
      const head = make("div", "content-toolbar"), shared = make("fieldset"), grid = make("div", "content-grid"), actions = make("div", "content-toolbar");
      f.title = make("h2", "", "เพิ่มภาพ"); f.title.tabIndex = -1;
      head.append(f.title, f.back);
      grid.append(field("หมวดหมู่ *", f.category), field("สถานที่เกี่ยวข้อง", f.place), field("เครดิต", f.credit));
      shared.append(make("legend", "", "ใช้กับทุกรูปในชุดนี้"), grid);
      actions.append(f.draft, f.publish);
      nodes.addView.replaceChildren(head, make("p", "", "รูปต้องกว้างอย่างน้อย 1000 px และไฟล์ไม่เกิน 20 MB ใช้เฉพาะรูปที่ถ่ายเองหรือได้รับอนุญาต"), f.pick.label, f.quota, f.list, shared, f.result.node, actions);
      return f;
    }
    function fillPlaces() {
      const current = addForm.place.value;
      addForm.place.replaceChildren(option("", "ไม่เชื่อมโยงสถานที่"), ...places.filter((place) => place.status === "published").map((place) => option(place.place_id, place.name_th || place.place_id)));
      addForm.place.value = current;
      if (addForm.place.selectedIndex < 0) addForm.place.value = "";
    }
    const isDone = (row, publish) => row.uploaded && (row.published || !publish);
    function renderAdd() {
      const f = addForm, open = canWrite && !busy, started = rows.some((row) => row.id);
      f.pick.enable(open && Boolean(data && data.enabled) && rows.length < BATCH);
      [f.back, f.category, f.place, f.credit].forEach((node) => { node.disabled = !open; });
      f.draft.disabled = !open || !rows.some((row) => !isDone(row, false));
      f.publish.disabled = !open || !rows.some((row) => !isDone(row, true));
      f.draft.textContent = started ? "ลองใหม่ (ฉบับร่าง)" : "บันทึกฉบับร่าง";
      f.publish.textContent = started ? "ลองใหม่ (เผยแพร่)" : "บันทึกและเผยแพร่";
      f.quota.textContent = !data ? "โหลดข้อมูลรูปไม่สำเร็จ กรุณากลับรายการแล้วลองใหม่" : !data.enabled ? MESSAGES.UPLOAD_DISABLED : "วันนี้อัปโหลดได้อีก " + data.daily_left + " รูป (นับรวมทุกเมนู)";
      rows.forEach((row) => { [row.title, row.caption, row.remove].forEach((node) => { node.disabled = !open || Boolean(row.id); }); });
      nodes.addView.setAttribute("aria-busy", String(busy));
    }
    async function openAdd() {
      if (busy) return;
      addForm = addForm || buildAdd();
      notice.hide(); addForm.result.hide();
      addForm.category.value = ""; addForm.credit.value = ""; addForm.place.value = "";
      nodes.listView.hidden = true; nodes.addView.hidden = false;
      fillPlaces(); addForm.list.replaceChildren(); renderAdd(); addForm.title.focus();
      if (!data) { await load(); renderAdd(); }
    }
    function dropRow(row) { global.URL.revokeObjectURL(row.url); row.node.remove(); }
    function setState(row, text, tone) { row.state.textContent = text; row.state.dataset.tone = tone || ""; }
    function addRow(prepared, name) {
      const row = { prepared, id: "", revision: "", uploaded: false, published: false, url: global.URL.createObjectURL(new Blob([prepared.small.bytes], { type: prepared.format === "jpeg" ? "image/jpeg" : "image/webp" })) };
      row.node = make("li", "admin-gallery__new"); row.title = make("input"); row.caption = make("input"); row.state = make("p", "admin-gallery__new-state");
      row.title.maxLength = 200; row.caption.maxLength = 500; row.title.dataset.role = "title"; row.caption.dataset.role = "caption"; row.state.setAttribute("aria-live", "polite");
      row.remove = button("เอารูปนี้ออก", () => { rows = rows.filter((other) => other !== row); dropRow(row); renderAdd(); }, "button--secondary");
      row.remove.setAttribute("aria-label", "เอารูป " + name + " ออก");
      const image = make("img", "admin-gallery__thumb-img"), box = make("div", "admin-gallery__thumb"), body = make("div", "admin-gallery__new-body");
      image.src = row.url; image.alt = "รูปที่เลือก " + name; box.append(image);
      body.append(field("ชื่อภาพ *", row.title), field("คำบรรยาย", row.caption), row.state, row.remove);
      row.node.append(box, body); rows.push(row); addForm.list.append(row.node);
      row.title.addEventListener("input", () => { row.title.removeAttribute("aria-invalid"); });
    }
    async function pickFiles(files) {
      if (busy) return;
      const room = Math.min(BATCH, data.daily_left) - rows.length;
      if (files.length > room) { addForm.result.show(room < BATCH - rows.length ? "วันนี้อัปโหลดได้อีก " + data.daily_left + " รูป กรุณาเลือกใหม่ให้น้อยลง" : "เลือกได้ครั้งละไม่เกิน " + BATCH + " รูป (เลือกเพิ่มได้อีก " + room + " รูป)", "error"); return; }
      busy = true; renderAdd();
      const refused = [];
      for (const [index, file] of files.entries()) {
        addForm.result.show("กำลังเตรียมรูป " + (index + 1) + " จาก " + files.length + "…", "info");
        try { addRow(await resize.prepare(file), file.name); }
        catch (error) { warn("prepare", error); refused.push(file.name + ": " + (error && error.code && error.message || "เปิดรูปนี้ไม่ได้")); }
      }
      busy = false; renderAdd();
      if (refused.length) addForm.result.show("ไม่ได้เพิ่ม " + refused.join(" · "), "error"); else addForm.result.hide();
      const empty = rows.find((row) => !row.title.value); if (empty) empty.title.focus();
    }
    async function find(row) {
      try { const detail = await api.getGalleryDetail(token, { media_id: row.id }); row.revision = detail.revision; return detail; }
      catch (error) { if (error && error.code === "NOT_FOUND") return null; throw error; }
    }
    async function saveRow(row, publish, shared) {
      if (!row.id) row.id = newId();
      if (!row.revision) {
        setState(row, "กำลังสร้างรายการ…");
        try {
          row.revision = (await api.createGalleryItem(token, { media_id: row.id, title_th: row.title.value.trim(), title_en: "", category: shared.category, related_place_id: shared.place, caption_th: row.caption.value.trim(), caption_en: "", credit: shared.credit, sort_order: "" })).revision;
        } catch (error) { if (!(unsure(error) || error.code === "DUPLICATE_ID") || !(await find(row))) throw error; }
      }
      if (!row.uploaded) {
        setState(row, "กำลังอัปโหลดรูป…");
        try { await api.uploadGalleryImage(token, { media_id: row.id, format: row.prepared.format, large_b64: resize.toBase64(row.prepared.large.bytes), small_b64: resize.toBase64(row.prepared.small.bytes) }); }
        catch (error) { if (!unsure(error) || !(await load()) || !photosOf(row.id).length) throw error; }
        row.uploaded = true;
      }
      if (publish && !row.published) {
        setState(row, "กำลังเผยแพร่…");
        try { row.revision = (await api.updateGalleryItem(token, { media_id: row.id, expected_revision: row.revision, status: "published" })).revision; }
        catch (error) { if (!(unsure(error) || ["CONFLICT", "INVALID_TRANSITION"].includes(error.code))) throw error; const detail = await find(row); if (!detail || detail.status !== "published") throw error; }
        row.published = true;
      }
      setState(row, row.published ? "✓ เผยแพร่แล้ว" : "✓ บันทึกฉบับร่างแล้ว", "ok");
    }
    async function saveRows(publish) {
      if (busy) return;
      const f = addForm, shared = { category: f.category.value, place: f.place.value, credit: f.credit.value.trim() };
      const blank = rows.find((row) => !row.id && !row.title.value.trim());
      if (blank) { rows.forEach((row) => { if (!row.title.value.trim()) row.title.setAttribute("aria-invalid", "true"); }); f.result.show("กรุณาใส่ชื่อภาพให้ครบทุกรูป", "error"); blank.title.focus(); return; }
      if (!shared.category) { f.result.show("กรุณาเลือกหมวดหมู่", "error"); f.category.focus(); return; }
      const todo = rows.filter((row) => !isDone(row, publish));
      let failed = 0, stopped = null;
      busy = true; renderAdd();
      for (const [index, row] of todo.entries()) {
        if (stopped) { setState(row, "ยังไม่ได้ส่ง"); failed += 1; continue; }
        f.result.show("กำลังบันทึกรูป " + (index + 1) + " จาก " + todo.length + " กรุณาอย่าปิดหน้านี้", "info");
        try { await saveRow(row, publish, shared); }
        catch (error) {
          warn("save", error); failed += 1; setState(row, "✕ " + messageOf(error), "error");
          if (error && error.code === "VALIDATION_ERROR" && !row.revision) row.id = ""; // nothing was created: the text can be corrected
          if (error && STOP.includes(error.code)) stopped = error;
        }
        renderAdd();
      }
      busy = false;
      if (!failed) { showList((publish ? "เผยแพร่แล้ว " : "บันทึกฉบับร่างแล้ว ") + rows.length + " รูป" + (publish ? " ขึ้นเว็บทันที" : " เปิดรายการเพื่อเผยแพร่ภายหลังได้"), "ok"); return; }
      await load(); renderAdd();
      f.result.show("สำเร็จ " + (todo.length - failed) + " รูป ไม่สำเร็จ " + failed + " รูป" + (stopped ? " · " + messageOf(stopped) : " กดลองใหม่เพื่อทำเฉพาะรูปที่ยังไม่เสร็จ") + (isPhone() && !stopped ? " " + PHONE_HINT : ""), "error");
    }
    const unsaved = () => !nodes.addView.hidden && rows.some((row) => !row.uploaded);
    function mayLeave() {
      if (busy) return false;
      return !unsaved() || global.confirm(rows.some((row) => row.id) ? "ยังมีรูปที่บันทึกไม่เสร็จ รายการที่สร้างไว้แล้วจะอยู่เป็นฉบับร่างและเพิ่มรูปภายหลังได้ ต้องการออกหรือไม่?" : "รูปที่เลือกไว้ยังไม่ได้บันทึก ต้องการออกหรือไม่?");
    }

    // ---- order ----

    function openOrder() {
      if (busy || !data) return;
      const expected = data.published.map((item) => item.media_id);
      let order = data.published.slice();
      const result = resultBox(), list = make("ol", "admin-gallery__order"), title = make("h2", "", "จัดลำดับภาพบนเว็บ"), head = make("div", "content-toolbar"), actions = make("div", "content-toolbar");
      title.tabIndex = -1;
      const changed = () => order.some((item, index) => item.media_id !== expected[index]);
      const save = button("บันทึกลำดับ", async () => {
        if (busy) return;
        busy = true; render(); result.show("กำลังบันทึกลำดับ…", "info");
        try {
          const response = await api.reorderGallery(token, { expected, order: order.map((item) => item.media_id) });
          busy = false;
          showList(response.audit_status === "unconfirmed" ? "บันทึกลำดับแล้ว แต่ยืนยันบันทึกประวัติไม่ได้ กรุณาแจ้งผู้ดูแลระบบ" : "บันทึกลำดับแล้ว ขึ้นเว็บทันที", response.audit_status === "unconfirmed" ? "warn" : "ok");
        } catch (error) {
          warn("order", error);
          const loaded = await load(); busy = false;
          if (loaded && data.published.map((item) => item.media_id).join() === order.map((item) => item.media_id).join()) { showList("บันทึกลำดับแล้ว", "ok"); return; }
          if (loaded && (unsure(error) || error.code === "CONFLICT")) { openOrder(); nodes.orderView.querySelector(".admin-gallery__order").before(Object.assign(make("p", "admin-uploads__alert"), { textContent: unsure(error) ? "ไม่แน่ใจผล · โหลดลำดับล่าสุดให้แล้ว กรุณาตรวจก่อนจัดอีกครั้ง" : MESSAGES.CONFLICT })); return; }
          render(); result.show("ยังไม่ได้บันทึกลำดับ: " + messageOf(error), "error");
        }
      });
      const back = button("กลับรายการ", () => { if (!busy && (!changed() || global.confirm("ลำดับใหม่ยังไม่ได้บันทึก ต้องการออกหรือไม่?"))) showList(); }, "button--secondary");
      function move(item, to, role) {
        order = order.filter((other) => other !== item); order.splice(to, 0, item); render();
        const row = list.children[to], target = row.querySelector(`[data-role=${role}]`);
        (target.disabled ? row.querySelector("button:not(:disabled)") : target).focus();
      }
      function render() {
        list.replaceChildren(...order.map((item, index) => {
          const row = make("li", "admin-gallery__order-item"), box = make("div", "admin-gallery__thumb"), tools = make("div", "admin-gallery__order-tools");
          row.dataset.mediaId = item.media_id; fillThumb(box, item.media_id);
          for (const [role, text, label, to, off] of [["top", "บนสุด", "ย้ายไปบนสุด", 0, index === 0], ["up", "ขึ้น", "เลื่อนขึ้น", index - 1, index === 0], ["down", "ลง", "เลื่อนลง", index + 1, index === order.length - 1]]) {
            const node = button(text, () => move(item, to, role), "button--secondary");
            node.dataset.role = role; node.disabled = off || busy; node.setAttribute("aria-label", label + ": " + (item.title_th || "ไม่มีชื่อ")); tools.append(node);
          }
          row.append(box, make("strong", "", (index + 1) + ". " + (item.title_th || "ไม่มีชื่อ")), tools);
          return row;
        }));
        save.disabled = busy || !changed(); back.disabled = busy;
      }
      head.append(title, back); actions.append(save);
      nodes.orderView.replaceChildren(head, make("p", "", "แสดงเฉพาะรายการที่เผยแพร่ ภาพที่เพิ่มใหม่จะต่อท้าย"), result.node, list, actions);
      nodes.listView.hidden = true; nodes.orderView.hidden = false; notice.hide(); render(); title.focus();
    }

    // ---- photo box in the editor ----

    function closePanel() { if (panel && panel.url) global.URL.revokeObjectURL(panel.url); panel = null; nodes.panel.hidden = true; nodes.panel.replaceChildren(); }
    function openPanel(record) {
      if (panel && panel.picked && record && panel.record.media_id === record.media_id) { panel.record = record; renderPanel(); return; } // text saved while a new photo waits
      closePanel();
      if (!record || record.media_type !== "image") return;
      const p = panel = { record, picked: null, url: "", result: resultBox() };
      nodes.panel.hidden = false; renderPanel();
      if (!data) load().then(() => { if (panel === p) renderPanel(); if (options.onPhotos) options.onPhotos(); });
    }
    function drop(p) { if (p.url) global.URL.revokeObjectURL(p.url); p.url = ""; p.picked = null; }
    function renderPanel() {
      const p = panel, id = p.record.media_id, photos = photosOf(id), closed = ["archived", "deleted"].includes(p.record.status), live = p.record.status === "published";
      const body = [make("h3", "", "รูปภาพ")], tools = make("div", "content-toolbar");
      nodes.panel.setAttribute("aria-busy", String(busy));
      if (p.picked) {
        const image = make("img", "admin-gallery__preview"); image.src = p.url; image.alt = "ตัวอย่างรูปใหม่";
        body.push(make("p", "", "ตัวอย่างรูปใหม่ (ยังไม่ได้บันทึก)"), image);
        tools.append(button("ใช้รูปนี้", usePicked), button("ยกเลิก", () => { drop(p); p.result.hide(); renderPanel(); }, "button--secondary"));
      } else {
        if (photos.length) { const image = photoImage(photos[0], p.record.title_th || ""); image.className = "admin-gallery__preview"; body.push(image); }
        else if (data) { const empty = make("p", "", "ยังไม่มีรูปที่อัปโหลด"); body.push(empty); if (!id.startsWith("gal-")) approvedPhotos().then((map) => { if (panel === p && map.has(id) && empty.isConnected) empty.textContent = "ใช้ภาพที่มากับเว็บอยู่ อัปโหลดรูปใหม่แทนได้"; }); }
        else body.push(make("p", "", "กำลังโหลดรูป…"));
        if (canWrite && data) {
          if (photos.length > 1) {
            body.push(make("p", "admin-uploads__alert", "เปลี่ยนรูปยังไม่เสร็จ เว็บยังแสดงรูปเก่าอยู่"));
            tools.append(button("ใช้รูปใหม่และลบรูปเก่า", () => run(finishReplace)));
          } else if (!closed && data.enabled) { const pick = picker(photos.length ? "เปลี่ยนรูป" : "เลือกรูป", false, choose); pick.enable(!busy); tools.append(pick.label); }
          if (photos.length && !live) tools.append(button("ลบไฟล์รูป", removePhoto, "button--secondary"));
          if (!data.enabled && !closed) body.push(make("p", "", MESSAGES.UPLOAD_DISABLED));
          if (live && photos.length) body.push(make("p", "content-hint", "เปลี่ยนรูปแล้วขึ้นเว็บทันที ถ้าต้องการลบไฟล์รูป ให้ซ่อนรายการก่อน"));
        }
      }
      if (busy) tools.querySelectorAll("button").forEach((node) => { node.disabled = true; });
      body.push(tools, p.result.node); nodes.panel.replaceChildren(...body);
    }
    async function run(operation) {
      if (busy || !panel) return;
      const p = panel; busy = true; renderPanel();
      try { await operation(p); }
      catch (error) { warn("photo", error); const loaded = await load(); p.result.show(unsure(error) ? loaded ? "ไม่แน่ใจผล · โหลดรูปล่าสุดให้แล้ว กรุณาตรวจก่อนทำอีกครั้ง" : "ไม่แน่ใจผล · กรุณาเปิดหน้านี้ใหม่เพื่อตรวจ" : messageOf(error), unsure(error) ? "warn" : "error"); }
      busy = false; if (panel === p) renderPanel(); if (options.onPhotos) options.onPhotos();
    }
    function choose(files) {
      return run(async (p) => {
        drop(p); p.result.show("กำลังเตรียมรูป…", "info");
        let prepared;
        try { prepared = await resize.prepare(files[0]); } catch (error) { p.result.show(error && error.code && error.message || "เปิดรูปนี้ไม่ได้", "error"); return; }
        p.picked = prepared; p.url = global.URL.createObjectURL(new Blob([prepared.large.bytes], { type: prepared.format === "jpeg" ? "image/jpeg" : "image/webp" })); p.result.hide();
      });
    }
    // The new photo is stored first; the site keeps the old one until the old one is removed.
    async function finishReplace(p) {
      const id = p.record.media_id;
      while (photosOf(id).length > 1) {
        const ids = photosOf(id).map((photo) => photo.upload_id);
        await api.deleteGalleryUpload(token, { media_id: id, upload_id: ids[0], expected_ids: ids });
        if (!(await load())) throw { code: "OUTCOME_UNKNOWN" };
      }
      p.result.show("เปลี่ยนรูปแล้ว" + (p.record.status === "published" ? " ขึ้นเว็บทันที" : ""), "ok");
    }
    function usePicked() {
      return run(async (p) => {
        const picked = p.picked, id = p.record.media_id;
        p.result.show("กำลังอัปโหลด… อาจใช้เวลาถึง 1 นาที กรุณาอย่าปิดหน้านี้", "info");
        const response = await api.uploadGalleryImage(token, { media_id: id, format: picked.format, large_b64: resize.toBase64(picked.large.bytes), small_b64: resize.toBase64(picked.small.bytes) });
        drop(p);
        if (!(await load())) throw { code: "OUTCOME_UNKNOWN" };
        if (response.duplicate && photosOf(id).length === 1) { p.result.show("รูปนี้ใช้อยู่แล้ว", "info"); return; }
        await finishReplace(p);
      });
    }
    function removePhoto() {
      if (busy || !global.confirm("ลบไฟล์รูปนี้ออกจากระบบถาวร? ข้อมูลรายการยังอยู่ และเพิ่มรูปใหม่ได้")) return;
      return run(async (p) => {
        const id = p.record.media_id, ids = photosOf(id).map((photo) => photo.upload_id);
        await api.deleteGalleryUpload(token, { media_id: id, upload_id: ids[0], expected_ids: ids });
        await load(); p.result.show("ลบไฟล์รูปแล้ว", "ok");
      });
    }

    nodes.add.addEventListener("click", openAdd);
    nodes.order.addEventListener("click", openOrder);
    global.addEventListener("beforeunload", (event) => { if (busy || unsaved() || panel && panel.picked) { event.preventDefault(); event.returnValue = ""; } });
    renderBar();
    const ready = load();
    return Object.freeze({
      ready, placesReady, load, decorate, openPanel, closePanel, placeName,
      hideNotice: () => notice.hide(),
      busy: () => busy,
      picked: () => Boolean(panel && panel.picked),
      // Can the item be published? An uploaded photo or one that ships with the site; unknown (not loaded) = let the server decide.
      hasPhoto: async (id) => !data || photosOf(id).length > 0 || !id.startsWith("gal-") && (await approvedPhotos()).has(id)
    });
  }

  global.TakhunAdminGalleryPhotos = Object.freeze({ init, newId });
})(typeof window !== "undefined" ? window : globalThis);
