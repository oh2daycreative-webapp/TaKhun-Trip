"use strict";
// Phase 2a task 9: public route photo layer on the real pages in headless Chrome (same harness as
// test-media-uploads-real-path.js). public/ is served locally; config.js, the media manifest, every
// https://script.google.com request and the media origin are intercepted with CDP Fetch (nothing leaves the machine).
// getRouteUploads / getPlaceUploads are answered by the REAL backend (apps-script/*.gs via routeRequest_ GET) after
// real uploads through adminUploadRouteImage / adminSaveRouteUploads; images are the real stored bytes.
// - The uploaded cover replaces the manifest cover on route cards (lazy), the route detail hero and any other route
//   image (home/search use the same renderer: cards harness); routes without an uploaded cover keep manifest/placeholder.
// - Route detail: a simple photo grid (D32 Q2) after the overview, sort order, cover not repeated, captions as alt.
// - No MEDIA_ORIGIN / API error / malformed / unanswered call / broken / undecodable image → DOM identical to the page
//   without uploads. Calls per page as in the plan (§2.8); a page without route images makes no route call.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const vm = require("node:vm");
const sharp = require("sharp");
const { withCdpBrowser } = require("./test-admin-reviews-cdp.js");
const { createBackend } = require("./test-media-backend-fake.js");

const root = path.join(__dirname, "..");
const PUBLIC = path.join(root, "public");
const R1 = "ROUTE-BTK-CORE"; // manifest cover; gets uploads
const R2 = "ROUTE-BTK-HEART"; // manifest cover only
const P1 = "BTK-001";
const ORIGIN = "https://media-qa.example";
const API = "https://script.google.com/macros/s/TEST-STAGING/exec";
const EDITOR = "-".padEnd(42, "E") + "A";
const browser = [process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Google/Chrome/Application/chrome.exe"),
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe"),
  process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Microsoft/Edge/Application/msedge.exe")].find((p) => p && fs.existsSync(p));
assert.ok(browser, "Chrome or Edge is required");

function contentData() {
  const context = { window: {}, console };
  context.window.window = context.window;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(PUBLIC, "js/content-data.js"), "utf8"), context);
  return context.window.TakhunContentData;
}
async function pair(width, height, color) {
  const svg = (w, h) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${color}"/><rect width="30%" height="20%" fill="#fff"/></svg>`);
  const large = await sharp(svg(width, height)).webp({ quality: 80 }).toBuffer();
  const small = await sharp(svg(800, Math.round(height * 800 / width))).webp({ quality: 80 }).toBuffer();
  return { format: "webp", large_b64: large.toString("base64"), small_b64: small.toString("base64") };
}
const ROUTE_HEADERS = ["route_id", "name_th", "status"];
async function seededBackend() {
  const backend = createBackend({ placeId: P1, admins: { [EDITOR]: { admin_id: "ADM-22222222-2222-4222-8222-222222222222", role: "editor" } },
    extraSheets: { routes: [ROUTE_HEADERS, [R1, "QA", "published"], [R2, "QA", "published"]] } });
  const upload = async (picture, captions) => {
    const result = JSON.parse(backend.handle(JSON.stringify({ action: "adminUploadRouteImage", token: EDITOR, payload: Object.assign({ route_id: R1 }, picture, captions) })));
    assert.equal(result.ok, true, JSON.stringify(result));
    return result.data.item;
  };
  const cover = await upload(await pair(1600, 900, "#1565c0"), { caption_th: "ปกเส้นทาง", caption_en: "Route cover" });
  const g1 = await upload(await pair(1600, 1200, "#2e7d32"), { caption_th: "จุดชมวิว", caption_en: "Viewpoint" });
  const g2 = await upload(await pair(1200, 800, "#6a1b9a"));
  const ids = [cover.upload_id, g1.upload_id, g2.upload_id];
  const saved = JSON.parse(backend.handle(JSON.stringify({ action: "adminSaveRouteUploads", token: EDITOR, payload: { route_id: R1, expected_ids: ids, order: ids, cover_id: cover.upload_id, captions: {} } })));
  assert.equal(saved.ok, true, JSON.stringify(saved));
  return { backend, cover, g1, g2 };
}

function startServer() {
  const harness = (body) => `<!doctype html><html lang="th"><head><meta charset="utf-8"><title>cards</title><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main>${body.html}</main>
<script src="/js/config.js"></script><script src="/js/api.js"></script><script src="/js/media.js"></script>
<script>const render = (id, options) => TakhunMedia.renderImage(document.getElementById(id), Object.assign({ lang: "th", sizes: "100vw" }, options));
${body.script}</script></body></html>`;
  // Route images as home.js / search.js / routes.js render them (type "route", role "card"), next to place/product ones.
  const cards = harness({ html: '<div id="r1-card"></div><div id="r2-card"></div><div id="r1-hero"></div><div id="p1-card"></div><div id="product-card"></div>', script: `
render("r1-card", { mediaId: TakhunMedia.mediaIdFor("route", ${JSON.stringify(R1)}), type: "route", role: "card", decorative: true, loading: "lazy" });
render("r2-card", { mediaId: TakhunMedia.mediaIdFor("route", ${JSON.stringify(R2)}), type: "route", role: "card", decorative: true, loading: "lazy" });
render("r1-hero", { mediaId: TakhunMedia.mediaIdFor("route", ${JSON.stringify(R1)}), type: "route", role: "card", fallbackAlt: "R1", loading: "eager" });
render("p1-card", { mediaId: TakhunMedia.mediaIdFor("place", ${JSON.stringify(P1)}), type: "place", role: "cover", decorative: true, loading: "lazy" });
render("product-card", { mediaId: TakhunMedia.mediaIdFor("product", "PROD-001"), type: "product", role: "product", decorative: true });` });
  const placeOnly = harness({ html: '<div id="p1-card"></div><div id="product-card"></div>', script: `
render("p1-card", { mediaId: TakhunMedia.mediaIdFor("place", ${JSON.stringify(P1)}), type: "place", role: "cover", decorative: true, loading: "lazy" });
render("product-card", { mediaId: TakhunMedia.mediaIdFor("product", "PROD-001"), type: "product", role: "product", decorative: true });` });
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png" };
  const server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, "http://x").pathname);
    if (pathname === "/__route-cards.html") { response.writeHead(200, { "content-type": types[".html"] }); response.end(cards); return; }
    if (pathname === "/__place-only.html") { response.writeHead(200, { "content-type": types[".html"] }); response.end(placeOnly); return; }
    const file = path.join(PUBLIC, path.normalize(pathname === "/" ? "/index.html" : pathname));
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    fs.createReadStream(file).pipe(response);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

// scenario: { origin, api: "ok"|"error"|"malformed"|"hang", images: "ok"|"broken"|"undecodable", width }
async function load(base, pagePath, scenario, fixtures, evaluate) {
  const seen = { api: [], routeUploads: [], placeUploads: [] };
  const width = scenario.width || 1280;
  return withCdpBrowser(browser, { timeoutMs: 20000, commandTimeoutMs: 60000 }, async (session) => {
    await session.send("Page.enable");
    await session.send("Runtime.enable");
    await session.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 900, screenWidth: width, screenHeight: 900 });
    await session.send("Fetch.enable", { patterns: [{ urlPattern: base + "/js/config.js" }, { urlPattern: base + "/assets/media/manifest/media-manifest.json" }, { urlPattern: "https://script.google.com/*" }, { urlPattern: ORIGIN + "/*" }] });
    const fulfill = (requestId, status, body, type) => session.send("Fetch.fulfillRequest", { requestId, responseCode: status, responseHeaders: [{ name: "content-type", value: type }, { name: "access-control-allow-origin", value: "*" }], body: Buffer.from(body).toString("base64") }).catch(() => {});
    session.waitForEvent("Fetch.requestPaused", (event) => {
      const address = new URL(event.request.url);
      if (address.pathname === "/js/config.js" && address.origin === base) {
        const config = { API_URL: API, SITE_URL: "https://takhun-trip.pages.dev", DEFAULT_LANG: "th" };
        if (scenario.origin) config.MEDIA_ORIGIN = ORIGIN;
        fulfill(event.requestId, 200, `"use strict";\nconst APP_CONFIG = Object.freeze(${JSON.stringify(config)});\n`, "text/javascript");
      } else if (address.pathname.endsWith("media-manifest.json")) {
        fulfill(event.requestId, 200, fs.readFileSync(path.join(PUBLIC, "assets/media/manifest/media-manifest.json")), "application/json");
      } else if (address.hostname === "script.google.com") {
        const parameter = Object.fromEntries(address.searchParams.entries());
        seen.api.push(parameter.action);
        if (parameter.action === "getRouteUploads") {
          seen.routeUploads.push(parameter.route_id || "");
          if (scenario.api === "hang") return false;
          if (scenario.api === "error") { fulfill(event.requestId, 500, "error", "text/plain"); return false; }
          if (scenario.api === "malformed") {
            const bad = parameter.route_id ? { ok: true, data: { route_id: R1, cover: { key_large: "https://evil.example/x.webp" }, gallery: [{ key_large: "uploads/places/x/y.webp" }] } } : { ok: true, data: { covers: { [R1]: { key_large: "https://evil.example/x.webp" } } } };
            fulfill(event.requestId, 200, JSON.stringify(bad), "application/json"); return false;
          }
          fulfill(event.requestId, 200, fixtures.backend.handleGet(parameter), "application/json");
        } else if (parameter.action === "getPlaceUploads") {
          seen.placeUploads.push(parameter.place_id || "");
          fulfill(event.requestId, 200, fixtures.backend.handleGet(parameter), "application/json");
        } else if (parameter.action === "getRoutes") {
          fulfill(event.requestId, 200, JSON.stringify({ ok: true, data: fixtures.routes, message: "success" }), "application/json");
        } else if (parameter.action === "getRouteDetail") {
          fulfill(event.requestId, 200, JSON.stringify({ ok: true, data: fixtures.route, message: "success" }), "application/json");
        } else {
          fulfill(event.requestId, 404, "unexpected", "text/plain");
        }
      } else if (address.origin === ORIGIN) {
        const key = address.pathname.slice(1);
        const bytes = fixtures.backend.objects.get(key);
        if (scenario.images === "broken" || !bytes) fulfill(event.requestId, 404, "", "text/plain");
        else if (scenario.images === "undecodable") fulfill(event.requestId, 200, Buffer.from("RIFF\0\0\0\0WEBPVP8 not-a-real-image".repeat(8), "latin1"), "image/webp");
        else fulfill(event.requestId, 200, bytes, key.endsWith(".jpg") ? "image/jpeg" : "image/webp");
      } else {
        session.send("Fetch.continueRequest", { requestId: event.requestId }).catch(() => {});
      }
      return false;
    }, 600000).catch(() => {});
    const loaded = session.waitForEvent("Page.loadEventFired");
    await session.send("Page.navigate", { url: base + pagePath });
    await loaded;
    const result = JSON.parse(await session.evaluate(evaluate(scenario)));
    return Object.assign(result, { seen });
  });
}

const settleScript = `
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (test, ms) => { const end = Date.now() + ms; while (Date.now() < end && !test()) await sleep(25); return test(); };
  const html = (node) => node ? node.outerHTML.replace(/ (?:fetchpriority|loading|decoding)="[^"]*"/g, "") : "";
  const imgInfo = (node) => { const img = node && node.querySelector("img"); return img ? { src: img.getAttribute("src"), srcset: img.getAttribute("srcset"), alt: img.alt, complete: img.complete && img.naturalWidth > 0 } : null; };`;

const detailEval = (scenario) => `(async () => {
  ${settleScript}
  await until(() => !document.querySelector("[data-route-detail-ready]").hidden && document.querySelector("[data-route-detail-media] [data-media-runtime]"), 10000);
  if (${JSON.stringify(Boolean(scenario.expectUploaded))}) await until(() => document.querySelector("[data-route-detail-media] [data-media-runtime=uploaded]") && document.querySelectorAll("[data-route-gallery] img").length === 2, 8000);
  await sleep(${scenario.api === "hang" ? 4600 : 900});
  const hero = document.querySelector("[data-route-detail-media]"), gallery = document.querySelector("[data-route-gallery]");
  const position = (a, b) => Boolean(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
  return JSON.stringify({
    hero: html(hero), gallery: html(gallery), stops: Array.from(document.querySelectorAll(".route-stop__media")).map(html),
    heroRuntime: hero.querySelector("[data-media-runtime]").getAttribute("data-media-runtime"), heroImg: imgInfo(hero),
    galleryHidden: gallery.hidden, galleryDisplay: getComputedStyle(gallery).display, galleryHeading: (gallery.querySelector("h2") || {}).textContent || "",
    galleryItems: Array.from(gallery.querySelectorAll("img")).map((img) => ({ src: img.getAttribute("src"), alt: img.alt, loading: img.getAttribute("loading") })),
    afterOverview: position(document.querySelector(".route-detail-page__overview"), gallery), beforeTimeline: position(gallery, document.querySelector(".route-detail-page__timeline-section")),
    lightbox: gallery.querySelectorAll("button").length,
    gridColumns: (() => { const grid = gallery.querySelector(".route-gallery-grid"); return grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 0; })(),
    scroll: { width: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }
  });
})()`;

const listEval = (scenario) => `(async () => {
  ${settleScript}
  await until(() => document.querySelectorAll(".route-explorer-card [data-media-runtime], [data-routes-featured] [data-media-runtime]").length >= 2, 10000);
  const cards = () => Array.from(document.querySelectorAll("[data-routes-featured] article, [data-routes-grid] article"));
  for (const card of cards()) card.scrollIntoView();
  if (${JSON.stringify(Boolean(scenario.expectUploaded))}) await until(() => document.querySelector("[data-media-runtime=uploaded]"), 8000);
  window.scrollTo(0, 0);
  await sleep(${scenario.api === "hang" ? 4600 : 900});
  const byRoute = {};
  for (const card of cards()) { const link = card.querySelector("a[href*='route-detail']"); const id = link ? new URL(link.href).searchParams.get("id") : ""; const media = card.querySelector("[data-media-runtime]"); byRoute[id] = { html: html(media && media.parentElement), runtime: media && media.getAttribute("data-media-runtime"), img: imgInfo(media && media.parentElement) }; }
  return JSON.stringify({ byRoute });
})()`;

const cardsEval = (scenario) => `(async () => {
  ${settleScript}
  await until(() => document.querySelector("#r2-card [data-media-runtime=picture]"), 8000);
  if (${JSON.stringify(Boolean(scenario.expectUploaded))}) await until(() => document.querySelector("#r1-card [data-media-runtime=uploaded]") && document.querySelector("#r1-hero [data-media-runtime=uploaded]"), 8000);
  await sleep(${scenario.api === "hang" ? 4600 : 900});
  const read = (id) => { const node = document.getElementById(id); if (!node) return null; const runtime = node.querySelector("[data-media-runtime]"); return { html: html(node), runtime: runtime && runtime.getAttribute("data-media-runtime"), img: imgInfo(node) }; };
  return JSON.stringify({ r1: read("r1-card"), r2: read("r2-card"), hero: read("r1-hero"), p1: read("p1-card"), product: read("product-card") });
})()`;

(async () => {
  const data = contentData();
  const route = JSON.parse(JSON.stringify(data.getRouteById(R1)));
  const routes = { items: data.listRoutes().map(({ places: _places, ...item }) => item), total: data.listRoutes().length };
  const { backend, cover, g1, g2 } = await seededBackend();
  const fixtures = { backend, route, routes };
  const server = await startServer();
  const base = "http://127.0.0.1:" + server.address().port;
  let passed = 0;
  const ok = (name) => { passed += 1; process.stdout.write(`ok - ${name}\n`); };
  try {
    // --- route detail ---
    const detail = (scenario) => load(base, "/route-detail.html?id=" + encodeURIComponent(R1), scenario, fixtures, detailEval);
    const today = await detail({ origin: false, api: "ok", images: "ok" });
    assert.deepEqual(today.seen.api, ["getRouteDetail"], "no MEDIA_ORIGIN: no upload call at all");
    assert.equal(today.heroRuntime, "picture", "today: manifest hero");
    assert.deepEqual([today.galleryHidden, today.galleryDisplay, today.galleryItems.length], [true, "none", 0], "today: no gallery block, takes no space");
    ok("route detail without MEDIA_ORIGIN: manifest hero, no gallery, 1 call");

    const live = await detail({ origin: true, api: "ok", images: "ok", expectUploaded: true });
    assert.deepEqual(live.seen.api.slice().sort(), ["getPlaceUploads", "getRouteDetail", "getRouteUploads", "getSiteImages"], "3 calls on route detail (plan §2.8) + the site logo (D35)");
    assert.deepEqual([live.seen.routeUploads, live.seen.placeUploads], [[R1], [""]], "route detail call (cover + gallery) + place covers for the stops");
    assert.equal(live.heroRuntime, "uploaded");
    assert.deepEqual(live.heroImg, { src: ORIGIN + "/" + cover.key_large, srcset: `${ORIGIN}/${cover.key_small} 800w, ${ORIGIN}/${cover.key_large} 1600w`, alt: "ปกเส้นทาง", complete: true });
    assert.equal(live.galleryHidden, false);
    assert.equal(live.galleryHeading, "ภาพจากเส้นทาง");
    assert.deepEqual(live.galleryItems.map((item) => item.src), [ORIGIN + "/" + g1.key_large, ORIGIN + "/" + g2.key_large], "sort order, cover not repeated");
    assert.equal(live.galleryItems[0].alt, "จุดชมวิว", "caption as alt");
    assert.ok(live.galleryItems[1].alt.length > 0, "a photo without caption still has alt text");
    assert.ok(live.galleryItems.every((item) => item.loading === "lazy"));
    assert.deepEqual([live.afterOverview, live.beforeTimeline], [true, true], "between the overview and the stop timeline");
    assert.equal(live.lightbox, 0, "simple grid, no lightbox (D32 Q2)");
    assert.equal(live.gridColumns, 3, "3 columns on desktop");
    assert.deepEqual(live.stops, today.stops, "stop cards unchanged (no place uploads)");
    ok("route detail live: uploaded hero, gallery after the overview, captions as alt, 3 calls");
    const phone = await detail({ origin: true, api: "ok", images: "ok", expectUploaded: true, width: 360 });
    assert.equal(phone.gridColumns, 1, "1 column on a phone");
    assert.ok(phone.scroll.width <= phone.scroll.client, "no sideways scroll at 360 px");
    ok("route detail at 360 px: 1 column, no sideways scroll");
    for (const scenario of [{ api: "error" }, { api: "malformed" }, { api: "hang" }, { api: "ok", images: "broken" }, { api: "ok", images: "undecodable" }]) {
      const fallback = await detail(Object.assign({ origin: true, images: "ok" }, scenario));
      const label = JSON.stringify(scenario);
      assert.deepEqual(fallback.seen.routeUploads, [R1], label + ": the same single route call");
      assert.equal(fallback.hero, today.hero, label + ": hero identical to today");
      assert.equal(fallback.gallery, today.gallery, label + ": gallery block identical to today");
      assert.deepEqual(fallback.stops, today.stops, label + ": stops identical to today");
      ok("route detail " + label + " = today");
    }

    // --- routes.html (featured card + grid) ---
    const list = (scenario) => load(base, "/routes.html", scenario, fixtures, listEval);
    const listToday = await list({ origin: false, api: "ok", images: "ok" });
    assert.deepEqual(listToday.seen.api, ["getRoutes"]);
    const listLive = await list({ origin: true, api: "ok", images: "ok", expectUploaded: true });
    assert.deepEqual(listLive.seen.api.slice().sort(), ["getRouteUploads", "getRoutes", "getSiteImages"], "2 calls on routes.html + the site logo (D35)");
    assert.deepEqual(listLive.seen.routeUploads, [""], "one covers call, however many cards");
    assert.deepEqual([listLive.byRoute[R1].runtime, listLive.byRoute[R1].img.src, listLive.byRoute[R1].img.alt], ["uploaded", ORIGIN + "/" + cover.key_large, ""], "decorative card stays alt=\"\"");
    for (const id of Object.keys(listToday.byRoute).filter((id) => id !== R1)) assert.equal(listLive.byRoute[id].html, listToday.byRoute[id].html, id + " without an uploaded cover is unchanged");
    ok("routes.html live: uploaded cover on its card only, 2 calls");
    for (const scenario of [{ api: "error" }, { api: "malformed" }, { api: "hang" }, { api: "ok", images: "broken" }]) {
      const fallback = await list(Object.assign({ origin: true, images: "ok" }, scenario));
      for (const id of Object.keys(listToday.byRoute)) assert.equal(fallback.byRoute[id].html, listToday.byRoute[id].html, JSON.stringify(scenario) + " " + id);
      ok("routes.html " + JSON.stringify(scenario) + " = today");
    }

    // --- the same renderer as home.js / search.js route cards ---
    const cards = (scenario) => load(base, "/__route-cards.html", scenario, fixtures, cardsEval);
    const cardsToday = await cards({ origin: false, api: "ok", images: "ok" });
    assert.deepEqual(cardsToday.seen.api, []);
    const cardsLive = await cards({ origin: true, api: "ok", images: "ok", expectUploaded: true });
    assert.deepEqual([cardsLive.seen.routeUploads, cardsLive.seen.placeUploads], [[""], [""]], "one route covers call + the unchanged place covers call");
    assert.deepEqual([cardsLive.r1.runtime, cardsLive.r1.img.alt], ["uploaded", ""]);
    assert.deepEqual([cardsLive.hero.runtime, cardsLive.hero.img.alt], ["uploaded", "ปกเส้นทาง"]);
    for (const id of ["r2", "p1", "product"]) assert.equal(cardsLive[id].html, cardsToday[id].html, id + " unchanged");
    for (const scenario of [{ api: "error" }, { api: "hang" }, { api: "ok", images: "undecodable" }]) {
      const fallback = await cards(Object.assign({ origin: true, images: "ok" }, scenario));
      for (const id of ["r1", "r2", "hero", "p1", "product"]) assert.equal(fallback[id].html, cardsToday[id].html, JSON.stringify(scenario) + " " + id);
    }
    ok("home/search route cards (same renderer): uploaded cover; others and fallbacks unchanged");
    const placeOnly = await load(base, "/__place-only.html", { origin: true, api: "ok", images: "ok" }, fixtures, () => `(async () => { await new Promise((r) => setTimeout(r, 1200)); return "{}"; })()`);
    assert.deepEqual(placeOnly.seen.routeUploads, [], "a page without route images makes no route call");
    assert.deepEqual(placeOnly.seen.placeUploads, [""]);
    ok("a page without route images makes no route call");
    process.stdout.write(`${passed} public route upload checks passed\n`);
  } finally {
    server.close();
  }
})().catch((error) => { console.error(error.stack || error); process.exitCode = 1; });
