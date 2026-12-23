"use strict";

// Galleries in Admin (spec D38; server: the gallery part of MediaUploadService.gs). A gallery has one name that says what
// its photos are about; the photos themselves have no names. admin-gallery.js owns the list and the text editor; this
// file adds: "สร้างแกลเลอรี" (name + up to 20 photos in one go), the photo section in the editor (the shared component of
// admin-place-uploads.js), the order page and the list covers.
// A new gallery is saved in steps: create it, upload each photo, publish. Its id is made here, so repeating a step after
// an unsure answer never makes a second gallery, and "ลองใหม่" continues from the step that failed.
(function createAdminGalleryPhotos(global) {
  const MAX = 20;
  const CATEGORIES = Object.freeze([["dam_lake", "เขื่อนและทะเลสาบ"], ["mountain_nature", "ภูเขาและธรรมชาติ"], ["community_life", "ชุมชนและวิถีชีวิต"], ["food_fruit", "อาหารและผลไม้"], ["activity_tradition", "กิจกรรมและประเพณี"]]);
  const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif";
  const ICONS = Object.freeze({ ok: "✓", warn: "⚠", error: "✕", info: "ℹ" });
  const UNCERTAIN = Object.freeze(["TIMEOUT", "NETWORK_ERROR", "HTTP_ERROR", "MALFORMED_RESPONSE", "REDIRECT_BOUNCE", "OUTCOME_UNKNOWN"]);
  const STOP = Object.freeze(["UNAUTHORIZED", "FORBIDDEN", "LIMIT_DAILY", "UPLOAD_DISABLED"]); // the next photo would fail too
  const UNSURE = "ไม่แน่ใจผล กรุณากดลองใหม่ ระบบจะตรวจให้ก่อนและไม่สร้างซ้ำ";
  const PHONE_HINT = "ถ้าอัปโหลดจากมือถือไม่ได้ ให้ใช้คอมพิวเตอร์";
  const MESSAGES = Object.freeze({
    UPLOAD_DISABLED: "ปิดการอัปโหลดรูปอยู่ในขณะนี้",
    LIMIT_DAILY: "วันนี้อัปโหลดรูปครบจำนวนที่กำหนดแล้ว กรุณาลองใหม่พรุ่งนี้",
    LIMIT_GALLERY: "แกลเลอรีนี้มีรูปครบ 20 รูปแล้ว",
    STORAGE_ERROR: "เชื่อมต่อที่เก็บรูปไม่สำเร็จ กรุณาลองใหม่",
    BUSY: "ระบบกำลังบันทึกงานอื่น กรุณาลองใหม่อีกครั้ง",
    CONTENT_LOCK: "ระบบกำลังบันทึกงานอื่น กรุณาลองใหม่อีกครั้ง",
    CONFLICT: "ข้อมูลถูกแก้ไขจากที่อื่น โหลดข้อมูลล่าสุดให้แล้ว กรุณาตรวจก่อนทำอีกครั้ง",
    NOT_FOUND: "ไม่พบแกลเลอรีนี้ หรือถูกเก็บถาวรแล้ว",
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

  // options: { api, token, canWrite, nodes: { listView, add, order, addView, orderView, photos, notice }, reloadList() }
  function init(options) {
    const { api, token, canWrite, nodes, reloadList } = options;
    const resize = options.resize || global.TakhunImageResize;
    let data = null, places = [], approved = null, busy = false, rows = [], draft = null, section = null;
    const galleryOf = (id) => data && data.galleries.find((item) => item.media_id === id) || null;
    const placeName = (id) => { const place = places.find((entry) => entry.place_id === id); return place ? place.name_th || place.place_id : ""; };
    const notice = resultBox();
    nodes.notice.replaceChildren(notice.node);

    // ---- data ----

    async function load() {
      try { data = await api.getGalleryOverview(token); return true; }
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
    // Photos that ship with the site (media manifest): asked for once, only when a gallery has no uploaded photo.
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
      const gallery = galleryOf(id);
      if (gallery) { box.replaceChildren(photoImage(gallery.cover, ""), make("span", "admin-gallery__count", gallery.count + " รูป")); return; }
      if (!data) { box.replaceChildren(make("span", "", "กำลังโหลดรูป…")); return; }
      box.replaceChildren(make("span", "", "ยังไม่มีรูป"));
      const item = id.startsWith("gal-") ? null : (await approvedPhotos()).get(id);
      if (!item || galleryOf(id)) return;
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
    }

    function showList(message, tone) {
      nodes.addView.hidden = true; nodes.orderView.hidden = true; nodes.listView.hidden = false;
      rows.splice(0).forEach(dropRow);
      if (message) notice.show(message, tone); else notice.hide();
      reloadList(); load();
    }

    // ---- new gallery ----

    let addForm = null;
    function buildAdd() {
      const f = { result: resultBox(), name: make("input"), about: make("textarea"), category: make("select"), place: make("select"), credit: make("input"), list: make("ol", "admin-gallery__new-list"), quota: make("p", "content-hint") };
      f.name.name = "new_name"; f.name.required = true; f.name.maxLength = 200; f.about.name = "new_about"; f.about.maxLength = 2000; f.about.rows = 3;
      f.name.addEventListener("input", () => f.name.removeAttribute("aria-invalid"));
      f.category.required = true; f.category.name = "new_category";
      f.category.append(option("", "เลือกหมวดหมู่"), ...CATEGORIES.map(([value, text]) => option(value, text)));
      f.place.name = "new_place"; f.credit.name = "new_credit"; f.credit.maxLength = 500;
      f.pick = picker("เลือกรูป (เลือกพร้อมกันได้หลายรูป)", true, pickFiles);
      f.back = button("กลับรายการ", () => { if (mayLeave()) showList(); }, "button--secondary");
      f.draft = button("บันทึกฉบับร่าง", () => saveAll(false), "button--secondary");
      f.publish = button("บันทึกและเผยแพร่", () => saveAll(true));
      const head = make("div", "content-toolbar"), about = make("fieldset"), photos = make("fieldset"), grid = make("div", "content-grid"), actions = make("div", "content-toolbar");
      f.title = make("h2", "", "สร้างแกลเลอรี"); f.title.tabIndex = -1;
      head.append(f.title, f.back);
      grid.append(field("หมวดหมู่ *", f.category), field("สถานที่เกี่ยวข้อง", f.place), field("คำอธิบาย", f.about), field("เครดิต", f.credit));
      const name = field("ชื่อแกลเลอรี *", f.name); name.classList.add("admin-gallery__new-name");
      about.append(make("legend", "", "แกลเลอรีนี้เกี่ยวกับอะไร"), name, make("p", "content-hint", "เช่น บรรยากาศตลาดคลองแสง หรือ งานลอยกระทง 2569 ใช้ชื่อนี้กับทุกรูปในแกลเลอรี"), grid);
      photos.append(make("legend", "", "รูปภาพ"), make("p", "", "สูงสุด " + MAX + " รูป กว้างอย่างน้อย 1000 px ไฟล์ไม่เกิน 20 MB ใช้เฉพาะรูปที่ถ่ายเองหรือได้รับอนุญาต รูปแรกเป็นหน้าปกของแกลเลอรี ลากที่ ⋮⋮ หรือกดลูกศรเพื่อเลื่อนลำดับ"), f.pick.label, f.quota, f.list);
      actions.append(f.draft, f.publish);
      nodes.addView.replaceChildren(head, about, photos, f.result.node, actions);
      return f;
    }
    function fillPlaces() {
      const current = addForm.place.value;
      addForm.place.replaceChildren(option("", "ไม่เชื่อมโยงสถานที่"), ...places.filter((place) => place.status === "published").map((place) => option(place.place_id, place.name_th || place.place_id)));
      addForm.place.value = current;
      if (addForm.place.selectedIndex < 0) addForm.place.value = "";
    }
    function renderAdd() {
      const f = addForm, open = canWrite && !busy, made = Boolean(draft && draft.id);
      f.pick.enable(open && Boolean(data && data.enabled) && rows.length < MAX);
      f.back.disabled = f.draft.disabled = f.publish.disabled = !open;
      [f.name, f.about, f.category, f.place, f.credit].forEach((node) => { node.disabled = !open || made; }); // once created, the text is edited in the gallery itself
      f.draft.textContent = made ? "ลองใหม่ (ฉบับร่าง)" : "บันทึกฉบับร่าง";
      f.publish.textContent = made ? "ลองใหม่ (เผยแพร่)" : "บันทึกและเผยแพร่";
      f.quota.textContent = !data ? "โหลดข้อมูลรูปไม่สำเร็จ กรุณากลับรายการแล้วลองใหม่" : !data.enabled ? MESSAGES.UPLOAD_DISABLED : "เลือกแล้ว " + rows.length + " รูป · วันนี้อัปโหลดได้อีก " + data.daily_left + " รูป (นับรวมทุกเมนู)";
      rows.forEach((row, index) => {
        row.remove.disabled = !open; row.remove.hidden = row.uploaded;
        row.number.textContent = index === 0 ? "★ หน้าปก" : "รูปที่ " + (index + 1);
        row.node.classList.toggle("is-cover", index === 0);
        row.front.hidden = index === 0; row.front.disabled = !open;
        row.back.disabled = !open || index === 0; row.next.disabled = !open || index === rows.length - 1;
        row.handle.hidden = !open || rows.length < 2;
        for (const [node, text] of [[row.back, "เลื่อนรูปที่ " + (index + 1) + " ไปก่อนหน้า"], [row.next, "เลื่อนรูปที่ " + (index + 1) + " ไปถัดไป"], [row.front, "ตั้งรูปที่ " + (index + 1) + " เป็นหน้าปก"]]) node.setAttribute("aria-label", text);
      });
      nodes.addView.setAttribute("aria-busy", String(busy));
    }
    async function openAdd() {
      if (busy) return;
      addForm = addForm || buildAdd();
      notice.hide(); addForm.result.hide(); draft = null;
      [addForm.name, addForm.about, addForm.category, addForm.credit, addForm.place].forEach((node) => { node.value = ""; node.removeAttribute("aria-invalid"); });
      nodes.listView.hidden = true; nodes.addView.hidden = false;
      fillPlaces(); addForm.list.replaceChildren(); renderAdd(); addForm.name.focus();
      if (!data) { await load(); renderAdd(); }
    }
    function dropRow(row) { global.URL.revokeObjectURL(row.url); row.node.remove(); }
    function setState(row, text, tone) { row.state.textContent = text; row.state.dataset.tone = tone || ""; }
    function moveRow(row, to, focus) {
      const from = rows.indexOf(row);
      if (busy || from < 0 || to < 0 || to >= rows.length || to === from) return;
      rows.splice(from, 1); rows.splice(to, 0, row);
      addForm.list.replaceChildren(...rows.map((entry) => entry.node));
      renderAdd();
      addForm.result.show(to === 0 ? "ตั้งเป็นหน้าปกแล้ว" : "ย้ายไปเป็นรูปที่ " + (to + 1) + " จาก " + rows.length + " แล้ว", "info");
      if (focus) [focus, row.back, row.next].find((node) => !node.disabled && !node.hidden).focus();
    }
    // Drag by the handle only, so the page still scrolls by touch elsewhere. The photo moves when it is dropped.
    function dragRow(row, down) {
      if (down.button !== 0 || busy) return;
      down.preventDefault();
      let target = null;
      const mark = (next) => { if (target) target.node.classList.remove("is-target"); target = next && next !== row ? next : null; if (target) target.node.classList.add("is-target"); };
      const move = (event) => {
        row.node.style.transform = `translate(${event.clientX - down.clientX}px, ${event.clientY - down.clientY}px)`;
        const below = global.document.elementFromPoint(event.clientX, event.clientY), tile = below && below.closest(".admin-gallery__new");
        mark(rows.find((entry) => entry.node === tile));
      };
      const end = (event) => {
        global.removeEventListener("pointermove", move); global.removeEventListener("pointerup", end); global.removeEventListener("pointercancel", end);
        const to = event.type === "pointerup" && target ? rows.indexOf(target) : -1;
        mark(null); row.node.style.transform = ""; row.node.classList.remove("is-dragging");
        if (to >= 0) moveRow(row, to);
      };
      row.node.classList.add("is-dragging");
      global.addEventListener("pointermove", move); global.addEventListener("pointerup", end); global.addEventListener("pointercancel", end);
    }
    function addRow(prepared, name) {
      const row = { prepared, uploaded: false, uploadId: "", url: global.URL.createObjectURL(new Blob([prepared.small.bytes], { type: prepared.format === "jpeg" ? "image/jpeg" : "image/webp" })) };
      row.node = make("li", "admin-gallery__new"); row.state = make("p", "admin-gallery__new-state"); row.state.setAttribute("aria-live", "polite");
      row.remove = button("เอาออก", () => { rows = rows.filter((other) => other !== row); dropRow(row); renderAdd(); }, "button--secondary");
      row.remove.setAttribute("aria-label", "เอารูป " + name + " ออก");
      const image = make("img", "admin-gallery__thumb-img"), box = make("div", "admin-gallery__thumb"), tools = make("div", "admin-gallery__new-tools");
      image.src = row.url; image.alt = "รูปที่เลือก " + name; image.draggable = false;
      row.number = make("strong", "admin-gallery__new-number");
      row.handle = make("span", "admin-gallery__handle", "⋮⋮"); row.handle.setAttribute("aria-hidden", "true"); row.handle.title = "ลากเพื่อเลื่อนลำดับ";
      row.handle.addEventListener("pointerdown", (event) => dragRow(row, event));
      row.back = button("◀", () => moveRow(row, rows.indexOf(row) - 1, row.back), "button--secondary"); row.back.dataset.role = "back";
      row.next = button("▶", () => moveRow(row, rows.indexOf(row) + 1, row.next), "button--secondary"); row.next.dataset.role = "next";
      row.front = button("เป็นหน้าปก", () => moveRow(row, 0, row.next), "button--secondary"); row.front.dataset.role = "front";
      box.append(image, row.handle); tools.append(row.back, row.next);
      row.node.append(box, row.number, tools, row.front, row.state, row.remove); rows.push(row); addForm.list.append(row.node);
    }
    async function pickFiles(files) {
      if (busy) return;
      const free = MAX - rows.length, waiting = rows.filter((row) => !row.uploaded).length, quota = Math.max(0, data.daily_left - waiting);
      if (files.length > Math.min(free, quota)) { addForm.result.show(quota < free ? "วันนี้อัปโหลดเพิ่มได้อีก " + quota + " รูป กรุณาเลือกให้น้อยลง" : "แกลเลอรีละไม่เกิน " + MAX + " รูป (เลือกเพิ่มได้อีก " + free + " รูป)", "error"); return; }
      busy = true; renderAdd();
      const refused = [];
      for (const [index, file] of files.entries()) {
        addForm.result.show("กำลังเตรียมรูป " + (index + 1) + " จาก " + files.length + "…", "info");
        try { addRow(await resize.prepare(file), file.name); }
        catch (error) { warn("prepare", error); refused.push(file.name + ": " + (error && error.code && error.message || "เปิดรูปนี้ไม่ได้")); }
      }
      busy = false; renderAdd();
      if (refused.length) addForm.result.show("ไม่ได้เพิ่ม " + refused.join(" · "), "error"); else addForm.result.hide();
    }
    async function find() {
      try { const detail = await api.getGalleryDetail(token, { media_id: draft.id }); draft.revision = detail.revision; return detail; }
      catch (error) { if (error && error.code === "NOT_FOUND") return null; throw error; }
    }
    async function createGallery() {
      const f = addForm;
      if (draft && draft.revision) return;
      if (!draft) draft = { id: newId(), revision: "" };
      try {
        draft.revision = (await api.createGalleryItem(token, { media_id: draft.id, title_th: f.name.value.trim(), title_en: "", category: f.category.value, related_place_id: f.place.value, caption_th: f.about.value.trim(), caption_en: "", credit: f.credit.value.trim(), sort_order: "" })).revision;
      } catch (error) {
        if ((unsure(error) || error.code === "DUPLICATE_ID") && await find()) return;
        if (!unsure(error)) draft = null; // nothing was created: the text can be corrected
        throw error;
      }
    }
    async function uploadRow(row) {
      setState(row, "กำลังอัปโหลด…");
      try { row.uploadId = (await api.uploadGalleryImage(token, { media_id: draft.id, format: row.prepared.format, large_b64: resize.toBase64(row.prepared.large.bytes), small_b64: resize.toBase64(row.prepared.small.bytes) })).item.upload_id; }
      catch (error) {
        // The same photo is never stored twice, so an unsure upload is simply sent once more by "ลองใหม่".
        setState(row, "✕ " + messageOf(error), "error"); throw error;
      }
      row.uploaded = true; setState(row, "✓ อัปโหลดแล้ว", "ok");
    }
    // Photos are stored in the order they arrive. After a failed or unsure round that can differ from the order on the
    // page, so the wanted order is saved then.
    async function fixOrder() {
      if (!draft.check) return;
      const current = (await api.getGalleryUploads(token, { media_id: draft.id })).items.map((item) => item.upload_id);
      const wanted = [...new Set(rows.map((row) => row.uploadId))].filter((id) => current.includes(id));
      const order = [...wanted, ...current.filter((id) => !wanted.includes(id))];
      if (order.join() !== current.join()) await api.saveGalleryUploads(token, { media_id: draft.id, expected_ids: current, order, cover_id: null, captions: {} });
      draft.check = false;
    }
    async function publishGallery() {
      try { await api.updateGalleryItem(token, { media_id: draft.id, expected_revision: draft.revision, status: "published" }); }
      catch (error) {
        if (!unsure(error) && !["CONFLICT", "INVALID_TRANSITION"].includes(error.code)) throw error;
        const detail = await find();
        if (!detail || detail.status !== "published") throw error;
      }
    }
    async function saveAll(publish) {
      if (busy) return;
      const f = addForm, name = f.name.value.trim();
      if (!name) { f.name.setAttribute("aria-invalid", "true"); f.result.show("กรุณาใส่ชื่อแกลเลอรี", "error"); f.name.focus(); return; }
      if (!f.category.value) { f.result.show("กรุณาเลือกหมวดหมู่", "error"); f.category.focus(); return; }
      if (!rows.length) { f.result.show("กรุณาเลือกรูปอย่างน้อย 1 รูป", "error"); f.pick.input.focus(); return; }
      let failed = 0, stopped = null, problem = null;
      busy = true; renderAdd();
      try {
        f.result.show("กำลังสร้างแกลเลอรี…", "info");
        await createGallery();
        const todo = rows.filter((row) => !row.uploaded);
        for (const [index, row] of todo.entries()) {
          if (stopped) { setState(row, "ยังไม่ได้ส่ง"); failed += 1; continue; }
          f.result.show("กำลังอัปโหลดรูป " + (index + 1) + " จาก " + todo.length + " กรุณาอย่าปิดหน้านี้", "info");
          try { await uploadRow(row); } catch (error) { warn("upload", error); failed += 1; draft.check = true; if (error && STOP.includes(error.code)) stopped = error; }
          renderAdd();
        }
        if (!failed) await fixOrder();
        if (publish && !failed) { f.result.show("กำลังเผยแพร่…", "info"); await publishGallery(); }
      } catch (error) { warn("save", error); problem = error; }
      busy = false;
      if (!failed && !problem) { showList("แกลเลอรี “" + name + "” " + rows.length + " รูป " + (publish ? "เผยแพร่แล้ว ขึ้นเว็บทันที" : "บันทึกเป็นฉบับร่างแล้ว"), "ok"); return; }
      await load(); renderAdd();
      f.result.show(problem ? "ยังไม่เสร็จ: " + messageOf(problem) : "อัปโหลดสำเร็จ " + rows.filter((row) => row.uploaded).length + " รูป ไม่สำเร็จ " + failed + " รูป" + (publish ? " จึงยังไม่เผยแพร่" : "") + (stopped ? " · " + messageOf(stopped) : " กดลองใหม่ หรือเอารูปที่มีปัญหาออก") + (isPhone() && !stopped ? " " + PHONE_HINT : ""), "error");
    }
    const unsaved = () => !nodes.addView.hidden && Boolean(rows.length || addForm && addForm.name.value.trim());
    function mayLeave() {
      if (busy) return false;
      return !unsaved() || global.confirm(draft ? "แกลเลอรีนี้ยังบันทึกไม่เสร็จ ส่วนที่บันทึกแล้วอยู่เป็นฉบับร่างในรายการ เปิดมาเพิ่มรูปต่อได้ ต้องการออกหรือไม่?" : "แกลเลอรีนี้ยังไม่ได้บันทึก ต้องการออกหรือไม่?");
    }

    // ---- order ----

    function openOrder() {
      if (busy || !data) return;
      const expected = data.published.map((item) => item.media_id);
      let order = data.published.slice();
      const result = resultBox(), list = make("ol", "admin-gallery__order"), title = make("h2", "", "จัดลำดับแกลเลอรีบนเว็บ"), head = make("div", "content-toolbar"), actions = make("div", "content-toolbar");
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
      nodes.orderView.replaceChildren(head, make("p", "", "แสดงเฉพาะแกลเลอรีที่เผยแพร่ แกลเลอรีใหม่จะต่อท้าย ส่วนลำดับรูปข้างในจัดได้เมื่อเปิดแกลเลอรีนั้น"), result.node, list, actions);
      nodes.listView.hidden = true; nodes.orderView.hidden = false; notice.hide(); render(); title.focus();
    }

    // ---- photos of one gallery, under the editor (outside its form, so form styles and a text save leave it alone) ----

    function closePhotos() {
      if (!section) return;
      if (section.component) section.component.destroy();
      section.root.remove(); section = null; nodes.photos.hidden = true;
    }
    function openPhotos(record) {
      const closed = ["archived", "deleted"].includes(record.status), key = record.media_id + (closed ? "|closed" : "");
      if (record.media_type !== "image" || !canWrite) { closePhotos(); return; }
      if (section && section.key === key) return;
      closePhotos();
      const own = section = { key, id: record.media_id, root: make("section"), component: null };
      nodes.photos.replaceChildren(own.root); nodes.photos.hidden = false;
      global.TakhunAdminGalleryUploads.init({ root: own.root, api, resize, token, mediaId: record.media_id, archived: closed, mediaOrigin: mediaOrigin() })
        .then((component) => { if (section === own) own.component = component; else component.destroy(); });
    }
    const snapshot = () => section && section.component ? section.component.snapshot() : null;

    nodes.add.addEventListener("click", openAdd);
    nodes.order.addEventListener("click", openOrder);
    global.addEventListener("beforeunload", (event) => { if (busy || unsaved()) { event.preventDefault(); event.returnValue = ""; } });
    renderBar();
    const ready = load();
    return Object.freeze({
      ready, placesReady, load, decorate, openPhotos, closePhotos, placeName,
      scrollToPhotos: () => nodes.photos.scrollIntoView(),
      hideNotice: () => notice.hide(),
      busy: () => busy,
      photosBusy: () => Boolean((snapshot() || {}).busy),
      photosDirty: () => Boolean((snapshot() || {}).dirty),
      // Can the gallery be published? An uploaded photo or one that ships with the site; unknown (not loaded) = let the server decide.
      async hasPhoto(id) {
        const open = section && section.id === id ? snapshot() : null;
        if (open && open.loaded ? open.items.length : !data || galleryOf(id)) return true;
        return !id.startsWith("gal-") && (await approvedPhotos()).has(id);
      }
    });
  }

  global.TakhunAdminGalleryPhotos = Object.freeze({ init, newId });
})(typeof window !== "undefined" ? window : globalThis);
