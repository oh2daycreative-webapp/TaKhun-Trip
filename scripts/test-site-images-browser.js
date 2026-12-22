"use strict";
// Hero photo and logo (spec v7.0 D35, criteria 6c) on the REAL settings page and the REAL public pages in headless
// Chrome. public/ is served locally; config.js, https://script.google.com and the media origin are answered by CDP
// Fetch from the real backend (scripts/test-media-backend-fake.js), so nothing leaves the machine. Only the admin
// session (admin-auth.js, admin-shell.js) is stubbed. SITE_IMAGE_SHOTS=<folder> also saves screenshots.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { withCdpBrowser } = require("./test-admin-reviews-cdp.js");
const { createBackend } = require("./test-media-backend-fake.js");

const PUBLIC = path.join(__dirname, "..", "public");
const ORIGIN = "https://media-qa.example";
const API = "https://script.google.com/macros/s/TEST-STAGING/exec";
const TOKEN = "-".padEnd(42, "S") + "A";
const SETTINGS = { site_name: "Takhun Trip", site_slogan_th: "เที่ยวบ้านตาขุน", site_slogan_en: "", default_language: "th", main_email: "", main_phone: "", facebook_url: "", line_url: "", logo_url: "", hero_image_url: "", reviews_enabled: true, events_enabled: true };
const browser = [process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Google/Chrome/Application/chrome.exe"),
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe"),
  process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Microsoft/Edge/Application/msedge.exe")].find((p) => p && fs.existsSync(p));
assert.ok(browser, "Chrome or Edge is required");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg" };

function startServer() {
  const server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, "http://x").pathname);
    const file = path.join(PUBLIC, path.normalize(pathname));
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    fs.createReadStream(file).pipe(response);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

// One browser session. state: { role, origin, site: "ok"|"error"|"malformed", images: "ok"|"broken", dropSet, seen }
async function withPage(base, backend, state, run) {
  state.seen = [];
  return withCdpBrowser(browser, { timeoutMs: 20000, commandTimeoutMs: 60000 }, async (session) => {
    for (const domain of ["Page", "Runtime", "DOM"]) await session.send(domain + ".enable");
    await session.send("Fetch.enable", { patterns: ["/js/config.js", "/admin/js/admin-auth.js", "/admin/js/admin-shell.js"].map((name) => ({ urlPattern: base + name })).concat([{ urlPattern: "https://*" }]) });
    const fulfill = (requestId, status, body, type) => session.send("Fetch.fulfillRequest", { requestId, responseCode: status, responseHeaders: [{ name: "content-type", value: type }, { name: "access-control-allow-origin", value: "*" }], body: Buffer.from(body).toString("base64") }).catch(() => {});
    const envelope = (data) => JSON.stringify({ ok: true, data, message: "success" });
    session.waitForEvent("Fetch.requestPaused", (event) => {
      const address = new URL(event.request.url), id = event.requestId;
      if (address.pathname === "/js/config.js") fulfill(id, 200, `"use strict";\nconst APP_CONFIG = Object.freeze(${JSON.stringify(Object.assign({ API_URL: API, DEFAULT_LANG: "th" }, state.origin === false ? {} : { MEDIA_ORIGIN: ORIGIN }))});\n`, "text/javascript");
      else if (address.pathname.endsWith("admin-auth.js")) fulfill(id, 200, `window.TakhunAdminAuth={readSession:()=>({token:${JSON.stringify(TOKEN)},role:${JSON.stringify(state.role)}})};`, "text/javascript");
      else if (address.pathname.endsWith("admin-shell.js")) fulfill(id, 200, `window.TakhunAdminShell={init:async()=>{document.querySelector("[data-admin-guard]").hidden=true;document.body.classList.remove("admin-auth-pending");for(const s of ["[data-admin-shell]","[data-admin-content]"].concat(innerWidth>=900?["[data-admin-sidebar]"]:[])){const n=document.querySelector(s);n.hidden=false;n.removeAttribute("aria-hidden");}return {status:"authenticated",admin:{role:${JSON.stringify(state.role)}}};}};`, "text/javascript");
      else if (address.origin === ORIGIN) {
        const key = address.pathname.slice(1), bytes = backend.objects.get(key);
        if (state.images === "broken" || !bytes) fulfill(id, 404, "", "text/plain"); else fulfill(id, 200, bytes, TYPES[path.extname(key)]);
      } else if (address.hostname === "script.google.com" && event.request.method === "GET") {
        const parameter = Object.fromEntries(address.searchParams.entries());
        state.seen.push(parameter.action);
        if (parameter.action !== "getSiteImages") fulfill(id, 500, "", "text/plain");
        else if (state.site === "error") fulfill(id, 500, "", "text/plain");
        else if (state.site === "malformed") fulfill(id, 200, envelope({ hero: { key_large: "https://evil.example/x.webp" }, logo: "x" }), "application/json");
        else fulfill(id, 200, backend.handleGet(parameter), "application/json");
      } else if (address.hostname === "script.google.com") {
        (async () => {
          const text = event.request.postData || (await session.send("Fetch.getRequestPostData", { requestId: id }).catch(() => session.send("Network.getRequestPostData", { requestId: event.networkId }))).postData;
          const body = JSON.parse(text);
          state.seen.push(body.action);
          if (body.action === "adminGetSettings") return fulfill(id, 200, envelope({ settings: SETTINGS, revision: "r1-" + "a".repeat(64) }), "application/json");
          const answer = backend.handle(text);
          if (state.dropSet && body.action === "adminSetSiteImage") { state.dropSet = false; return session.send("Fetch.failRequest", { requestId: id, errorReason: "ConnectionReset" }).catch(() => {}); }
          return fulfill(id, 200, answer, "application/json");
        })().catch((error) => { state.error = error; });
      } else fulfill(id, 404, "", "text/plain");
      return false;
    }, 600000).catch(() => {});
    const evaluate = async (expression) => {
      const result = await session.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails.exception || result.exceptionDetails));
      return result.result.value;
    };
    const until = async (expression, label) => {
      for (let i = 0; i < 200; i += 1) { if (await evaluate(`Boolean(${expression})`).catch(() => false)) return; await new Promise((resolve) => setTimeout(resolve, 50)); }
      if (state.error) throw state.error;
      throw new Error("timed out: " + (label || expression) + " | " + await evaluate("document.body.innerText.slice(0, 1500)"));
    };
    const page = {
      evaluate, until,
      size: (width, height = 900) => session.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 900, screenWidth: width, screenHeight: height }),
      open: async (name) => { await session.send("Page.navigate", { url: base + name }); await until(`location.pathname === ${JSON.stringify(name.split("?")[0])} && document.readyState === "complete"`, name); },
      pick: async (slot, file) => {
        const { result } = await session.send("Runtime.evaluate", { expression: `document.querySelector('[data-site-image="${slot}"] input[type=file]')` });
        await session.send("DOM.setFileInputFiles", { files: [file], objectId: result.objectId });
      },
      click: (slot, text) => evaluate(`(() => { const b = [...document.querySelectorAll('[data-site-image="${slot}"] button')].find((n) => n.textContent === ${JSON.stringify(text)} && n.offsetParent); if (!b || b.disabled) throw new Error("no button: " + ${JSON.stringify(text)}); b.click(); })()`),
      tone: (slot) => evaluate(`(() => { const r = document.querySelector('[data-site-image="${slot}"] [role=status]'); return r.hidden ? null : r.dataset.tone; })()`),
      shot: async (name) => {
        if (!process.env.SITE_IMAGE_SHOTS) return;
        await new Promise((resolve) => setTimeout(resolve, 400));
        fs.writeFileSync(path.join(process.env.SITE_IMAGE_SHOTS, name + ".png"), Buffer.from((await session.send("Page.captureScreenshot", { format: "png" })).data, "base64"));
      }
    };
    return run(page);
  });
}

const HERO_STATE = `(() => { const m = document.querySelector("[data-home-hero-media]"), i = m.querySelector("[data-site-hero]"), art = m.querySelector(".hero-mountain");
  return { src: i ? i.currentSrc : "", alt: i ? i.alt : "", box: i ? [i.offsetWidth === m.offsetWidth, i.offsetHeight === m.offsetHeight] : null, art: getComputedStyle(art).display, children: m.children.length }; })()`;
const LOGO_STATE = `[...document.querySelectorAll(".brand__mark")].map((m) => { const i = m.querySelector("img"); return { src: i ? i.currentSrc : "", svg: getComputedStyle(m.querySelector("svg")).display, size: [m.offsetWidth, m.offsetHeight], inner: i ? [i.offsetWidth, i.offsetHeight] : null }; })`;

async function main() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "takhun-site-images-"));
  const file = async (name, picture) => { const target = path.join(folder, name); await picture.toFile(target); return target; };
  const scene = (w, h) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f7b267"/><stop offset="1" stop-color="#255f85"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${w * 0.7}" cy="${h * 0.3}" r="${h * 0.09}" fill="#fff3c4"/></svg>`));
  const mark = (w) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${w}" height="${w}"><path d="M50 8 92 88H8Z" fill="#c2410c"/><circle cx="50" cy="62" r="14" fill="#fff"/></svg>`));
  const files = {
    hero: await file("hero.jpg", scene(2400, 1350).withExif({ IFD0: { Artist: "secret-name" } }).jpeg()), hero2: await file("hero2.png", scene(1200, 700).png()), tall: await file("tall.jpg", scene(1200, 1800).jpeg()),
    narrow: await file("narrow.jpg", scene(800, 450).jpeg()), logo: await file("logo.png", mark(700).png()), tiny: await file("tiny.png", mark(120).png())
  };
  const server = await startServer();
  const base = "http://127.0.0.1:" + server.address().port;
  const backend = createBackend({ placeId: "BTK-001", admins: { [TOKEN]: { admin_id: "ADM-1", role: "super_admin" } } });
  const ok = (name) => process.stdout.write("ok - " + name + "\n");
  const active = (slot) => backend.table("media_uploads").filter((row) => row.entity_id === slot && row.status === "active");
  try {
    await withPage(base, backend, { role: "super_admin" }, async (page) => {
      await page.size(1280);
      await page.open("/index.html");
      await page.until("window.TakhunSiteImages");
      await new Promise((resolve) => setTimeout(resolve, 500));
      const plain = await page.evaluate(HERO_STATE);
      assert.deepEqual([plain.src, plain.art], ["", "block"], "nothing uploaded: the page is as before");
      assert.ok((await page.evaluate(LOGO_STATE)).every((m) => !m.src && m.svg !== "none"));

      for (const width of [1280, 360]) {
        await page.size(width);
        await page.open("/admin/settings.html");
        await page.until(`document.querySelectorAll('[data-site-image] .admin-site-image__caption').length === 2 && document.querySelector('[data-site-image="hero"]').offsetParent`);
        await page.evaluate(`document.querySelector('[data-admin-site-images]').scrollIntoView()`);
        await page.shot("admin-" + width);
        assert.ok(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "no sideways scrolling at " + width);
      }
      await page.size(1280, 1100);
      await page.open("/admin/settings.html");
      await page.until(`document.querySelector('[data-site-image="hero"]').offsetParent`);

      await page.pick("hero", files.narrow);
      await page.until(`document.querySelector('[data-site-image="hero"] [role=status]').dataset.tone === "error"`);
      assert.match(await page.evaluate(`document.querySelector('[data-site-image="hero"] [role=status]').innerText`), /1000 px/);
      await page.pick("logo", files.tiny);
      await page.until(`/200 px/.test(document.querySelector('[data-site-image="logo"] [role=status]').innerText)`);
      ok("too small: a clear Thai message, nothing sent");

      await page.pick("hero", files.tall);
      await page.until(`document.querySelector('[data-site-image="hero"] .admin-site-image__preview').offsetParent`);
      assert.equal(await page.tone("hero"), "warn", "portrait warning");
      await page.click("hero", "ยกเลิก");
      await page.pick("hero", files.hero);
      await page.until(`document.querySelector('[data-site-image="hero"] .admin-site-image__preview').offsetParent`);
      await page.pick("logo", files.logo);
      await page.until(`document.querySelector('[data-site-image="logo"] .admin-site-image__preview').offsetParent`);
      await page.evaluate(`document.querySelector('[data-site-image="hero"]').scrollIntoView()`);
      await page.shot("admin-preview");
      assert.equal(backend.table("media_uploads").length, 0, "a preview sends nothing");
      assert.equal(await page.evaluate(`document.querySelector("[data-settings-save]").disabled`), true, "the settings form is not made dirty");
      ok("preview first; cancel and preview send nothing and leave the settings form clean");

      await page.click("hero", "ใช้รูปนี้");
      await page.until(`document.querySelector('[data-site-image="hero"] [role=status]').dataset.tone === "ok"`);
      await page.click("logo", "ใช้รูปนี้");
      await page.until(`document.querySelector('[data-site-image="logo"] [role=status]').dataset.tone === "ok"`);
      assert.deepEqual([active("hero").length, active("logo").length], [1, 1]);
      const stored = backend.objects.get(active("hero")[0].key_large);
      assert.equal(stored.includes("secret-name"), false, "no EXIF in the stored file");
      const logoMeta = await sharp(backend.objects.get(active("logo")[0].key_large)).metadata();
      const corner = await sharp(backend.objects.get(active("logo")[0].key_large)).ensureAlpha().extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer();
      assert.deepEqual([logoMeta.format, logoMeta.width, corner[3]], ["png", 512, 0], "the logo keeps its transparent background");
      await page.shot("admin-done");
      ok("ใช้รูปนี้: Hero and logo stored; EXIF gone; transparent logo stays transparent");

      await page.open("/index.html");
      await page.until(`document.querySelector("[data-site-hero]") && document.querySelector("[data-site-logo]")`);
      const hero = await page.evaluate(HERO_STATE);
      assert.equal(hero.src, `${ORIGIN}/${active("hero")[0].key_large}`);
      assert.deepEqual([hero.box, hero.art], [[true, true], "none"], "the photo fills the Hero and the drawn mountains are gone");
      const marks = await page.evaluate(LOGO_STATE);
      assert.equal(marks.length, 2, "header and footer");
      for (const m of marks) { assert.ok(m.src.startsWith(`${ORIGIN}/uploads/site/logo/`)); assert.equal(m.svg, "none"); assert.deepEqual(m.size, [46, 46]); assert.deepEqual(m.inner, [46, 46]); }
      await page.shot("home-1280");
      await page.evaluate(`document.querySelector('.header-language-switcher [data-lang="en"]').click()`);
      await page.until(`document.querySelector("[data-site-hero]").alt === "Scenery of Ban Ta Khun"`);
      assert.equal((await page.evaluate(HERO_STATE)).art, "none", "still shown after switching language");
      await page.size(360, 740);
      await page.open("/index.html");
      await page.until(`document.querySelector("[data-site-hero]")`);
      assert.ok(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"));
      await page.shot("home-360");
      for (const name of ["/places.html", "/about.html", "/trip-planner.html", "/404.html"]) {
        await page.open(name);
        await page.until(`document.querySelector(".site-header [data-site-logo]")`, name + " logo");
      }
      ok("public pages: Hero without the drawings, logo in every header (also 404) and the home footer, 1280 and 360 px");
    });

    // Same browser profile is not kept, so each scenario below starts as a first visit unless it seeds localStorage.
    const visit = async (state, seed) => withPage(base, backend, state, async (page) => {
      await page.size(1280);
      if (seed !== undefined) { await page.open("/404.html"); await page.evaluate(`localStorage.setItem("takhun-site-images-v1", ${JSON.stringify(seed)})`); }
      await page.open("/index.html");
      await new Promise((resolve) => setTimeout(resolve, 900));
      return { hero: await page.evaluate(HERO_STATE), logo: await page.evaluate(LOGO_STATE), seen: state.seen, cache: await page.evaluate(`localStorage.getItem("takhun-site-images-v1")`) };
    });
    for (const [label, state, seed] of [["no MEDIA_ORIGIN", { origin: false }], ["API error", { site: "error" }], ["malformed answer", { site: "malformed" }], ["broken image", { images: "broken" }], ["damaged saved value", { site: "error" }, "{not json"]]) {
      const result = await visit(state, seed);
      assert.deepEqual([result.hero.src, result.hero.art, result.logo.every((m) => !m.src && m.svg !== "none")], ["", "block", true], label);
      if (label === "no MEDIA_ORIGIN") assert.equal(result.seen.includes("getSiteImages"), false);
      ok(label + ": the page shows its own pictures");
    }
    const fresh = await visit({});
    assert.ok(fresh.hero.src);
    const returning = await visit({}, fresh.cache);
    assert.ok(returning.hero.src);
    assert.equal(returning.seen.includes("getSiteImages"), false, "a recent saved answer is used without another call");
    const old = await visit({ site: "error" }, JSON.stringify(Object.assign(JSON.parse(fresh.cache), { at: 1 })));
    assert.ok(old.hero.src && old.seen.includes("getSiteImages"), "an old saved answer is shown and checked again; a failed check keeps it");
    ok("returning visitor: pictures from the saved answer, checked again after 5 minutes");

    const lost = { role: "super_admin", dropSet: true };
    await withPage(base, backend, lost, async (page) => {
      await page.size(1280);
      await page.open("/admin/settings.html");
      await page.until(`document.querySelector('[data-site-image="hero"]').offsetParent`);
      await page.pick("hero", files.hero2);
      await page.until(`document.querySelector('[data-site-image="hero"] .admin-site-image__preview').offsetParent`);
      await page.click("hero", "ใช้รูปนี้");
      await page.until(`document.querySelector('[data-site-image="hero"] [role=status]').dataset.tone === "warn"`);
      assert.equal(lost.seen.filter((action) => action === "adminSetSiteImage").length, 1, "never sent again by itself");
      assert.equal(lost.seen.filter((action) => action === "adminGetSiteImages").length, 2, "the current pictures are loaded again");
      assert.equal(active("hero").length, 1);
      ok("lost answer: ไม่แน่ใจผล, reloaded, not sent again");

      await page.click("hero", "กลับไปใช้ภาพเดิมของเว็บ");
      await page.click("hero", "ไม่เปลี่ยน");
      assert.equal(active("hero").length, 1, "the confirmation can be cancelled");
      for (const slot of ["hero", "logo"]) {
        await page.click(slot, "กลับไปใช้ภาพเดิมของเว็บ");
        if (slot === "hero") await page.shot("admin-confirm");
        await page.click(slot, "ยืนยัน กลับไปใช้ภาพเดิม");
        await page.until(`document.querySelector('[data-site-image="${slot}"] [role=status]').dataset.tone === "ok"`);
      }
      assert.deepEqual([active("hero").length, active("logo").length, backend.objects.size], [0, 0, 0], "all files deleted");
      await page.open("/index.html");
      await new Promise((resolve) => setTimeout(resolve, 700));
      assert.deepEqual([(await page.evaluate(HERO_STATE)).src, (await page.evaluate(HERO_STATE)).art], ["", "block"]);
      ok("back to the site's own pictures: files deleted, the page is as before");
    });

    const readOnly = createBackend({ placeId: "BTK-001", admins: { [TOKEN]: { admin_id: "ADM-2", role: "editor" } } });
    await withPage(base, readOnly, { role: "editor" }, async (page) => {
      await page.size(1280);
      await page.open("/admin/settings.html");
      await page.until(`document.querySelector('[data-site-image="hero"]').offsetParent`);
      assert.equal(await page.evaluate(`[...document.querySelectorAll("[data-admin-site-images] button, [data-admin-site-images] label")].filter((n) => n.offsetParent).length`), 0);
      ok("editor sees the pictures but no buttons");
    });
  } finally {
    server.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
  process.stdout.write("Site images real-path browser check passed.\n");
}
main().catch((error) => { process.stderr.write(error.stack + "\n"); process.exit(1); });
