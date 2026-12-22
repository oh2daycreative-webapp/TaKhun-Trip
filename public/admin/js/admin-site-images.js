"use strict";

// Settings page: the home page Hero photo and the logo mark (spec v7.0 D35; server: SiteImageService.gs).
// Pick → preview → "ใช้รูปนี้". Nothing is sent before that button. The change is live at once and is not part of the
// settings form (its save button and its draft are untouched). super_admin changes; other roles only see what is used.
// An unsure result reloads the current pictures and is never sent again automatically.
(function createAdminSiteImages(global) {
  const PUBLIC_CACHE_KEY = "takhun-site-images-v1"; // public/js/site-images.js
  const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif";
  const ICONS = Object.freeze({ ok: "✓", warn: "⚠", error: "✕", info: "ℹ" });
  const UNCERTAIN = Object.freeze(["TIMEOUT", "NETWORK_ERROR", "HTTP_ERROR", "MALFORMED_RESPONSE", "REDIRECT_BOUNCE", "OUTCOME_UNKNOWN"]);
  const ERROR_MESSAGES = Object.freeze({
    UPLOAD_DISABLED: "ปิดการอัปโหลดรูปอยู่ในขณะนี้",
    LIMIT_DAILY: "วันนี้อัปโหลดรูปครบจำนวนที่กำหนดแล้ว กรุณาลองใหม่พรุ่งนี้",
    STORAGE_ERROR: "ยังไม่ได้เปลี่ยนรูป: เชื่อมต่อที่เก็บรูปไม่สำเร็จ กรุณาลองใหม่",
    BUSY: "ยังไม่ได้เปลี่ยนรูป: ระบบกำลังบันทึกงานอื่น กรุณาลองใหม่อีกครั้ง",
    CONFLICT: "รูปนี้ถูกเปลี่ยนจากที่อื่นแล้ว โหลดรูปล่าสุดให้แล้ว กรุณาตรวจก่อนเปลี่ยนอีกครั้ง",
    FORBIDDEN: "เฉพาะผู้ดูแลระบบสูงสุดเท่านั้นที่เปลี่ยนรูปนี้ได้",
    UNAUTHORIZED: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่",
    VALIDATION_ERROR: "ข้อมูลไม่ถูกต้อง กรุณาโหลดหน้าใหม่"
  });
  const REASON_MESSAGES = Object.freeze({
    format: "ไฟล์รูปไม่ถูกต้อง กรุณาเลือกรูปอื่น", exif: "รูปยังมีข้อมูลแฝง (EXIF/GPS) กรุณาเลือกรูปใหม่", width: "รูปแคบเกินไป กรุณาเลือกรูปที่กว้างกว่านี้",
    aspect: "รูปยาวหรือกว้างเกิน 4:1 กรุณาครอปรูปก่อนอัปโหลด", size: "ไฟล์รูปใหญ่เกินกำหนด", mismatch: "ไฟล์รูปไม่ตรงกัน กรุณาเลือกรูปใหม่"
  });
  const DEFAULT_ERROR = "เกิดข้อผิดพลาดของระบบ กรุณาลองใหม่";
  const LOGO_SVG = '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M7 31 18 15l7 10 5-7 11 13H7Z"/><path d="M7 34c7-4 13 4 20 0s10-1 14 1"/></svg>';
  const SLOTS = Object.freeze({
    hero: Object.freeze({
      title: "ภาพ Hero หน้าแรก", noun: "ภาพ Hero ", prepare: "prepare",
      help: "ภาพใหญ่ด้านบนของหน้าแรก ใช้ภาพแนวนอน กว้างอย่างน้อย 1000 px (แนะนำ 1600 px ขึ้นไป) ไฟล์ไม่เกิน 20 MB จุดเด่นของภาพควรอยู่กลางหรือค่อนไปทางขวา เพราะข้อความอยู่ด้านซ้าย"
    }),
    logo: Object.freeze({
      title: "โลโก้", noun: "โลโก้", prepare: "prepareLogo",
      help: "สัญลักษณ์หน้าชื่อ Takhun Trip ที่หัวเว็บทุกหน้าและท้ายหน้าแรก ใช้ภาพสี่เหลี่ยมจัตุรัส กว้างอย่างน้อย 200 px แนะนำไฟล์ PNG พื้นหลังโปร่งใส"
    })
  });

  function make(tag, className, text) {
    const node = global.document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, className) {
    const node = make("button", "button " + (className || ""), text);
    node.type = "button";
    return node;
  }

  function mediaOrigin() {
    let config = global.APP_CONFIG;
    try { if (typeof APP_CONFIG !== "undefined") config = APP_CONFIG; } catch (_error) { /* window property only */ }
    try {
      const url = new URL(String(config && config.MEDIA_ORIGIN || ""));
      return url.protocol === "https:" ? url.origin : "";
    } catch (_error) { return ""; }
  }

  function picture(src, alt) {
    const image = make("img", "admin-site-image__img");
    image.alt = alt;
    image.src = src;
    return image;
  }

  // The logo as visitors see it: on the white page header and on the dark footer.
  function logoSample(mark, tone) {
    const box = make("div", "admin-site-image__brand admin-site-image__brand--" + tone);
    const holder = make("span", "admin-site-image__mark");
    holder.append(mark);
    box.append(holder, make("strong", "", "Takhun Trip"));
    return box;
  }

  function defaultMark() {
    const mark = make("span", "admin-site-image__default-mark");
    mark.innerHTML = LOGO_SVG; // constant markup
    return mark;
  }

  function init(options) {
    const { root, api, token } = options;
    const resize = options.resize || global.TakhunImageResize;
    if (!root || !api) return null;
    let data = null, busy = false;
    const cards = {};

    const loading = make("p", "admin-site-images__loading", "กำลังโหลดรูปของเว็บ…");
    const readError = make("div", "admin-site-images__read-error");
    readError.setAttribute("role", "alert");
    readError.hidden = true;
    const reloadButton = button("โหลดรูปล่าสุดอีกครั้ง", "button--secondary");
    readError.append(make("p", "", "โหลดรูปของเว็บไม่สำเร็จ ยังเปลี่ยนรูปไม่ได้"), reloadButton);
    const notice = make("p", "admin-site-images__notice");
    notice.hidden = true;
    const pending = make("div", "admin-site-images__pending");
    pending.hidden = true;
    const pendingButton = button("ลบไฟล์เก่าอีกครั้ง", "button--secondary");
    pending.append(make("p", "", "ไฟล์รูปเก่าบางไฟล์ยังลบจากที่เก็บรูปไม่เสร็จ (ไม่แสดงบนเว็บแล้ว)"), pendingButton);
    const grid = make("div", "admin-site-images__grid");
    root.replaceChildren(loading, readError, notice, grid, pending);

    function createCard(slot) {
      const text = SLOTS[slot];
      const card = make("section", "admin-site-image");
      card.dataset.siteImage = slot;
      const title = make("h3", "", text.title);
      title.id = "admin-site-image-" + slot;
      card.setAttribute("aria-labelledby", title.id);
      const current = make("div", "admin-site-image__current");
      const caption = make("p", "admin-site-image__caption");
      const result = make("div", "admin-media-test__result");
      result.setAttribute("role", "status"); result.setAttribute("aria-live", "polite"); result.setAttribute("aria-atomic", "true");
      result.hidden = true;
      const icon = make("span", "admin-media-test__result-icon"), message = make("span", "admin-media-test__result-text");
      icon.setAttribute("aria-hidden", "true");
      result.append(icon, message);

      const actions = make("div", "admin-site-image__actions");
      const pick = make("label", "button admin-site-image__pick");
      const input = make("input", "admin-site-image__input");
      input.type = "file"; input.accept = ACCEPT;
      input.setAttribute("aria-label", "เลือกรูป" + text.noun);
      pick.append(make("span", "", "เลือกรูป"), input);
      const resetButton = button("กลับไปใช้ภาพเดิมของเว็บ", "button--secondary");
      actions.append(pick, resetButton);

      const preview = make("div", "admin-site-image__preview");
      preview.hidden = true;
      const previewTitle = make("p", "admin-site-image__preview-title", "ตัวอย่าง (ยังไม่ขึ้นเว็บ)");
      const previewBody = make("div", "admin-site-image__samples");
      const previewActions = make("div", "admin-site-image__actions");
      const useButton = button("ใช้รูปนี้"), cancelButton = button("ยกเลิก", "button--secondary");
      previewActions.append(useButton, cancelButton);
      preview.append(previewTitle, previewBody, previewActions);

      const confirm = make("div", "admin-site-image__confirm");
      confirm.hidden = true;
      const confirmButton = button("ยืนยัน กลับไปใช้ภาพเดิม"), keepButton = button("ไม่เปลี่ยน", "button--secondary");
      const confirmActions = make("div", "admin-site-image__actions");
      confirmActions.append(confirmButton, keepButton);
      confirm.append(make("p", "", text.noun + "ที่อัปโหลดจะถูกลบ และเว็บจะกลับไปแสดงภาพเดิมทันที"), confirmActions);

      card.append(title, make("p", "admin-site-image__help", text.help), current, caption, actions, preview, confirm, result);
      return { slot, text, card, current, caption, result, icon, message, actions, pick, input, resetButton, preview, previewTitle, previewBody, useButton, cancelButton, confirm, confirmButton, keepButton, picked: null, urls: [] };
    }

    function show(card, text, tone) {
      const kind = ICONS[tone] ? tone : "info";
      card.message.textContent = text;
      card.icon.textContent = ICONS[kind];
      card.result.dataset.tone = kind;
      card.result.className = "admin-media-test__result admin-media-test__result--" + kind;
      card.result.hidden = false;
    }

    function dropPicked(card) {
      card.picked = null;
      card.urls.splice(0).forEach((url) => { try { global.URL.revokeObjectURL(url); } catch (_error) { /* best effort */ } });
      card.previewBody.replaceChildren();
      card.preview.hidden = true;
      card.input.value = "";
    }

    function renderCurrent(card) {
      const item = data && data.images[card.slot], origin = mediaOrigin();
      if (item && origin) {
        const image = picture(origin + "/" + item.key_small, card.text.noun + "ที่ใช้อยู่");
        image.addEventListener("error", () => { card.caption.textContent = "ใช้รูปที่อัปโหลด แต่เปิดไฟล์รูปไม่ได้ เว็บจะแสดงภาพเดิมแทน"; }, { once: true });
        card.current.replaceChildren(card.slot === "logo" ? logoSample(image, "light") : image);
      } else if (card.slot === "logo") card.current.replaceChildren(logoSample(defaultMark(), "light"));
      else card.current.replaceChildren(picture("../assets/media/generated/home/home-hero-ratchaprapha-960.webp", "ภาพ Hero เดิมของเว็บ"));
      card.caption.textContent = item ? "กำลังใช้: รูปที่อัปโหลด" : "กำลังใช้: ภาพเดิมของเว็บ";
    }

    function render() {
      const write = Boolean(data && data.can_write);
      const open = write && !busy;
      Object.values(cards).forEach((card) => {
        const item = data && data.images[card.slot];
        const choosing = !card.preview.hidden || !card.confirm.hidden;
        card.actions.hidden = !write || choosing;
        card.pick.hidden = !write || !data.enabled;
        card.input.disabled = !open;
        card.pick.classList.toggle("is-disabled", !open);
        card.resetButton.hidden = !item;
        [card.resetButton, card.useButton, card.cancelButton, card.confirmButton, card.keepButton].forEach((node) => { node.disabled = !open; });
        card.card.setAttribute("aria-busy", busy ? "true" : "false");
      });
      const text = !data ? "" : !write ? "บัญชีนี้ดูได้อย่างเดียว เฉพาะผู้ดูแลระบบสูงสุดเท่านั้นที่เปลี่ยนรูปได้"
        : !data.enabled ? "ปิดการอัปโหลดรูปอยู่ในขณะนี้ แต่ยังกลับไปใช้ภาพเดิมได้" : "";
      notice.textContent = text;
      notice.hidden = !text;
      pending.hidden = !(write && data.delete_pending > 0);
      pendingButton.disabled = !open;
      reloadButton.disabled = busy;
    }

    async function load() {
      try {
        data = await api.getSiteImages(token);
        readError.hidden = true;
        Object.values(cards).forEach(renderCurrent);
        grid.hidden = false;
        return true;
      } catch (error) {
        if (global.console && global.console.warn) global.console.warn("[site images] load: " + (error && error.code || "ERROR"));
        data = null; // never act on a list that may be old
        readError.hidden = false;
        return false;
      } finally {
        loading.hidden = true;
        render();
      }
    }

    async function run(operation) {
      if (busy) return;
      busy = true;
      render();
      try { await operation(); } finally { busy = false; render(); }
    }

    function forgetPublicCache() {
      try { global.localStorage.removeItem(PUBLIC_CACHE_KEY); } catch (_error) { /* the public page asks again within 5 minutes */ }
    }

    async function fail(card, error) {
      const code = error && error.code;
      if (global.console && global.console.warn) global.console.warn("[site images] " + card.slot + ": " + (code || "ERROR"));
      if (UNCERTAIN.includes(code)) {
        forgetPublicCache();
        dropPicked(card);
        const loaded = await load();
        show(card, loaded ? "ไม่แน่ใจผล · โหลดภาพที่ใช้อยู่ล่าสุดให้แล้ว ถ้ายังไม่ใช่ภาพที่ต้องการ รอประมาณ 1 นาที เปิดหน้านี้ใหม่ แล้วตรวจอีกครั้งก่อนลองซ้ำ" : "ไม่แน่ใจผล · กรุณาโหลดรูปล่าสุดเพื่อตรวจก่อนลองซ้ำ", "warn");
        return;
      }
      if (code === "CONFLICT") { dropPicked(card); await load(); }
      show(card, code === "IMAGE_REJECTED" ? REASON_MESSAGES[error.reason] || DEFAULT_ERROR : ERROR_MESSAGES[code] || DEFAULT_ERROR, code === "CONFLICT" ? "warn" : "error");
    }

    function sample(label, className, content) {
      const figure = make("figure", "admin-site-image__sample " + className);
      figure.append(content, make("figcaption", "", label));
      return figure;
    }

    async function choose(card) {
      const file = card.input.files && card.input.files[0];
      if (!file) return;
      await run(async () => {
        dropPicked(card);
        show(card, "กำลังเตรียมรูป…", "info");
        let prepared;
        try { prepared = await resize[card.text.prepare](file); }
        catch (error) { show(card, error && error.code && error.message || DEFAULT_ERROR, "error"); return; }
        const type = { webp: "image/webp", jpeg: "image/jpeg", png: "image/png" }[prepared.format];
        const url = global.URL.createObjectURL(new Blob([prepared.large.bytes], { type }));
        card.urls.push(url);
        card.picked = prepared;
        if (card.slot === "hero") {
          card.previewBody.replaceChildren(sample("บนคอมพิวเตอร์", "admin-site-image__sample--wide", picture(url, "ตัวอย่างภาพ Hero บนคอมพิวเตอร์")),
            sample("บนมือถือ", "admin-site-image__sample--tall", picture(url, "ตัวอย่างภาพ Hero บนมือถือ")));
        } else {
          card.previewBody.replaceChildren(sample("หัวเว็บ", "", logoSample(picture(url, "ตัวอย่างโลโก้ที่หัวเว็บ"), "light")),
            sample("ท้ายเว็บ", "", logoSample(picture(url, "ตัวอย่างโลโก้ที่ท้ายเว็บ"), "dark")));
        }
        card.preview.hidden = false;
        const portrait = card.slot === "hero" && prepared.large.height > prepared.large.width;
        if (portrait) show(card, "ภาพนี้เป็นแนวตั้ง บนคอมพิวเตอร์จะเห็นแค่บางส่วน แนะนำให้ใช้ภาพแนวนอน", "warn");
        else card.result.hidden = true;
      });
      if (card.picked) card.useButton.focus();
    }

    function done(card, text, response) {
      forgetPublicCache();
      if (response.audit_status === "unconfirmed") show(card, text + " แต่ยืนยันบันทึกประวัติ (activity log) ไม่ได้ กรุณาแจ้งผู้ดูแลระบบ", "warn");
      else show(card, text, "ok");
    }

    function use(card) {
      return run(async () => {
        if (!card.picked) return;
        const item = data.images[card.slot], picked = card.picked;
        show(card, "กำลังอัปโหลด… อาจใช้เวลาถึง 1 นาที กรุณาอย่าปิดหน้านี้", "info");
        try {
          const response = await api.setSiteImage(token, {
            slot: card.slot, format: picked.format, large_b64: resize.toBase64(picked.large.bytes), small_b64: resize.toBase64(picked.small.bytes),
            expected_id: item ? item.upload_id : null
          });
          dropPicked(card);
          await load();
          done(card, response.duplicate ? "รูปนี้ใช้อยู่แล้ว" : "เปลี่ยน" + card.text.noun + "แล้ว ขึ้นเว็บทันที (ผู้ที่เพิ่งเปิดเว็บอยู่อาจเห็นภายใน 5 นาที)", response);
        } catch (error) { await fail(card, error); }
      });
    }

    function reset(card) {
      return run(async () => {
        const item = data.images[card.slot];
        card.confirm.hidden = true;
        if (!item) return;
        show(card, "กำลังเปลี่ยนกลับ…", "info");
        try {
          const response = await api.clearSiteImage(token, { slot: card.slot, expected_id: item.upload_id });
          await load();
          done(card, "กลับไปใช้ภาพเดิมของเว็บแล้ว", response);
        } catch (error) { await fail(card, error); }
      });
    }

    Object.keys(SLOTS).forEach((slot) => {
      const card = cards[slot] = createCard(slot);
      card.input.addEventListener("change", (event) => { event.stopPropagation(); choose(card); });
      card.input.addEventListener("input", (event) => event.stopPropagation()); // not a settings field
      card.useButton.addEventListener("click", () => use(card));
      card.cancelButton.addEventListener("click", () => { dropPicked(card); card.result.hidden = true; render(); card.input.focus(); });
      card.resetButton.addEventListener("click", () => { card.confirm.hidden = false; card.result.hidden = true; render(); card.keepButton.focus(); });
      card.keepButton.addEventListener("click", () => { card.confirm.hidden = true; render(); card.resetButton.focus(); });
      card.confirmButton.addEventListener("click", () => reset(card));
      grid.append(card.card);
    });
    grid.hidden = true;
    reloadButton.addEventListener("click", () => run(load));
    pendingButton.addEventListener("click", () => run(async () => {
      try { await api.retrySiteImageDeletes(token); } catch (_error) { /* the reloaded list shows whether it is done */ }
      await load();
    }));
    global.addEventListener("beforeunload", (event) => { if (busy && data) { event.preventDefault(); event.returnValue = ""; } });
    render();
    return Object.freeze({ load, ready: load() });
  }

  global.TakhunAdminSiteImages = Object.freeze({ init, SLOTS });
})(typeof window !== "undefined" ? window : globalThis);
