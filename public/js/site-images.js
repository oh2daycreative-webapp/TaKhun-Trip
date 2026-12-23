"use strict";

// Site images set in Admin > Settings (spec v7.0 D35): the home page Hero photo and the logo mark, on top of the
// site's own pictures. Purely additive: with no https MEDIA_ORIGIN, no API answer, a malformed answer or a broken
// image, nothing on the page changes. A picture is swapped in only after it has loaded.
// The last good answer is kept in localStorage, so returning visitors get the pictures at once; it is checked with the
// server again after REFRESH_MS (the Settings page clears it after a change, so the admin sees the new picture at once).
(function createSiteImages(global) {
  const STORAGE_KEY = "takhun-site-images-v1";
  const REFRESH_MS = 5 * 60 * 1000;
  const TIMEOUT_MS = 15000; // nothing waits for this answer
  const PHOTO_KEYS = "caption_en,caption_th,format,height,height_small,key_large,key_small,width,width_small";
  const KEY_PATTERNS = Object.freeze({
    hero: /^uploads\/site\/hero\/([a-f0-9]{32})-(800|1600)\.(webp|jpg)$/,
    logo: /^uploads\/site\/logo\/([a-f0-9]{32})-(800|1600)\.(png)$/
  });
  const HERO_ALT = Object.freeze({ th: "ภาพบรรยากาศท่องเที่ยวบ้านตาขุน", en: "Scenery of Ban Ta Khun" });
  const shown = { hero: "", logo: "" };   // key of the picture on the page
  const wanted = { hero: "", logo: "" };  // key asked for last (a slower, older load never wins)

  function mediaOrigin() {
    let config = global.APP_CONFIG;
    try { if (typeof APP_CONFIG !== "undefined") config = APP_CONFIG; } catch (_error) { /* window property only */ }
    try {
      const url = new URL(String(config?.MEDIA_ORIGIN || ""));
      return url.protocol === "https:" && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash ? url.origin : "";
    } catch (_error) { return ""; }
  }

  function safePhoto(value, slot) {
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== PHOTO_KEYS) return null;
    const large = KEY_PATTERNS[slot].exec(String(value.key_large)), small = KEY_PATTERNS[slot].exec(String(value.key_small));
    if (!large || !small || large[1] !== small[1] || large[2] !== "1600" || small[2] !== "800" || large[3] !== small[3]) return null;
    if (![value.width, value.height, value.width_small, value.height_small].every((size) => Number.isInteger(size) && size > 0)) return null;
    return { ...value };
  }

  // null = not an answer we understand (keep what is shown); otherwise { hero, logo } with null for "site's own".
  function normalize(data) {
    if (!data || typeof data !== "object" || Array.isArray(data) || !("hero" in data) || !("logo" in data)) return null;
    return { hero: safePhoto(data.hero, "hero"), logo: safePhoto(data.logo, "logo") };
  }

  function readCache() {
    try {
      const saved = JSON.parse(global.localStorage.getItem(STORAGE_KEY) || "null");
      const images = saved && normalize(saved.images);
      return images ? { images, at: Number(saved.at) || 0 } : null;
    } catch (_error) { return null; }
  }

  function writeCache(images) {
    try { global.localStorage.setItem(STORAGE_KEY, JSON.stringify({ at: Date.now(), images })); } catch (_error) { /* no storage: asked again next page */ }
  }

  function clearHero() {
    const mount = global.document.querySelector("[data-home-hero-media]");
    mount?.querySelector("[data-site-hero]")?.remove();
    mount?.classList.remove("has-site-hero");
  }

  function clearLogo() {
    global.document.querySelectorAll("[data-site-logo]").forEach((image) => {
      image.parentElement?.classList.remove("brand__mark--image");
      image.remove();
    });
  }

  const clear = { hero: clearHero, logo: clearLogo };

  function heroAlt() { return HERO_ALT[global.TakhunI18n?.getCurrentLang?.() === "en" ? "en" : "th"]; }

  function load(slot, photo, setup, place) {
    if (wanted[slot] === photo.key_large) return;
    wanted[slot] = photo.key_large;
    const image = global.document.createElement("img");
    setup(image);
    image.addEventListener("load", () => {
      if (wanted[slot] !== photo.key_large) return;
      clear[slot]();
      place(image);
      shown[slot] = photo.key_large;
    }, { once: true });
    image.addEventListener("error", () => {
      if (wanted[slot] !== photo.key_large) return;
      wanted[slot] = ""; shown[slot] = "";
      clear[slot]();
    });
    image.src = `${mediaOrigin()}/${slot === "logo" ? photo.key_small : photo.key_large}`;
  }

  function applyHero(photo) {
    const mount = global.document.querySelector("[data-home-hero-media]");
    if (!mount) return;
    if (!photo) { wanted.hero = ""; shown.hero = ""; clearHero(); return; }
    load("hero", photo, (image) => {
      const origin = mediaOrigin();
      image.className = "hero-section__site-photo";
      image.setAttribute("data-site-hero", "");
      image.alt = heroAlt();
      image.decoding = "async";
      image.fetchPriority = "high";
      image.sizes = "100vw";
      image.srcset = `${origin}/${photo.key_small} ${photo.width_small}w, ${origin}/${photo.key_large} ${photo.width}w`;
    }, (image) => { mount.append(image); mount.classList.add("has-site-hero"); });
  }

  function applyLogo(photo) {
    const marks = Array.from(global.document.querySelectorAll(".brand__mark"));
    if (!marks.length) return;
    if (!photo) { wanted.logo = ""; shown.logo = ""; clearLogo(); return; }
    load("logo", photo, (image) => {
      const origin = mediaOrigin();
      image.setAttribute("data-site-logo", "");
      image.alt = ""; // the brand link already says "Takhun Trip"
      image.srcset = `${origin}/${photo.key_small} ${photo.width_small}w, ${origin}/${photo.key_large} ${photo.width}w`;
      image.sizes = "46px";
    }, (image) => marks.forEach((mark, index) => {
      mark.append(index ? image.cloneNode() : image);
      mark.classList.add("brand__mark--image");
    }));
  }

  function apply(images) { applyHero(images.hero); applyLogo(images.logo); }

  async function init() {
    if (!mediaOrigin()) return;
    const cached = readCache();
    if (cached) apply(cached.images);
    const age = cached ? Date.now() - cached.at : Infinity;
    if (age >= 0 && age < REFRESH_MS || typeof global.TakhunApi?.getSiteImages !== "function") return;
    let images = null;
    try { images = normalize(await global.TakhunApi.getSiteImages({ timeoutMs: TIMEOUT_MS })); } catch (_error) { return; }
    if (!images) return;
    writeCache(images);
    apply(images);
  }

  global.document?.addEventListener?.("takhun:languagechange", () => {
    const image = global.document.querySelector("[data-site-hero]");
    if (image) image.alt = heroAlt();
  });
  global.TakhunSiteImages = Object.freeze({ init, normalize, STORAGE_KEY });
  init();
})(window);
