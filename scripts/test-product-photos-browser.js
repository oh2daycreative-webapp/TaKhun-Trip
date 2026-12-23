"use strict";
// Product photos (spec D36, criteria 6d) and, with the argument "events", event photos (D37, 6e) end to end in headless Chrome: the REAL admin/products.html, products.html and
// product-detail.html with their real scripts, against the REAL Apps Script backend in a vm (test-media-backend-fake.js).
// Only config.js and the admin session scripts are stubbed; the media origin answers from the fake bucket.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const sharp = require("sharp");
const { withCdpBrowser } = require("./test-admin-reviews-cdp.js");
const { createBackend } = require("./test-media-backend-fake.js");
const PUBLIC = path.join(__dirname, "..", "public");
const browser = [process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Google/Chrome/Application/chrome.exe"),
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe"),
  process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Microsoft/Edge/Application/msedge.exe")].find((p) => p && fs.existsSync(p));
assert.ok(browser, "Chrome or Edge is required");

const TOKENS = { super_admin: "-".padEnd(42, "S") + "E", editor: "-".padEnd(42, "E") + "E", reviewer: "-".padEnd(42, "R") + "Q" };
const ADMINS = Object.fromEntries(Object.entries(TOKENS).map(([role, token], i) => [token, { admin_id: `ADM-${String(i + 1).repeat(8)}-2222-4222-8222-222222222222`, role }]));
const EVENTS = process.argv[2] === "events";
const K = EVENTS
  ? { sheet: "events", id: "event_id", prefix: "EVT-", Name: "Event", word: "กิจกรรม", code: "LIMIT_EVENT", per: "per_event", detail: "event-detail", card: ".event-card", grid: "[data-events-featured]", media: "[data-event-detail-media]", photos: "[data-event-photos]", ready: "[data-event-detail-ready]", nameEn: "title_en" }
  : { sheet: "products", id: "product_id", prefix: "PROD-", Name: "Product", word: "สินค้า", code: "LIMIT_PRODUCT", per: "per_product", detail: "product-detail", card: ".product-card", grid: "[data-products-grid]", media: "[data-product-detail-media]", photos: "[data-product-photos]", ready: "[data-product-detail-ready]", nameEn: "name_en" };
const FIELDS = EVENTS
  ? ["title_th", "title_en", "event_type", "event_date", "start_time", "end_time", "location_th", "location_en", "related_place_id", "description_th", "description_en", "image_url", "contact_name", "contact_phone", "register_url", "google_maps_url", "latitude", "longitude", "is_featured"]
  : ["name_th", "name_en", "category", "producer_name", "related_place_id", "district", "description_th", "description_en", "price_range", "phone", "contact_url", "google_maps_url", "latitude", "longitude", "image_url", "tags", "is_featured", "sort_order"];
const HEADERS = [K.id, ...FIELDS, "status", "created_at", "updated_at"];
const ID = (n) => K.prefix + String(n).padStart(3, "0");
const row = (id, name, status) => HEADERS.map((h) => ({ [K.id]: id, name_th: name, title_th: name, event_type: "festival", event_date: "2099-01-05", location_th: "ลานกิจกรรม", category: "handicraft", description_th: "รายละเอียดสินค้า", related_place_id: "BTK-001", district: "ban_ta_khun", is_featured: id === ID(1), image_url: id === ID(1) ? "https://old.example/photo.jpg" : "", sort_order: 1, status, created_at: "2026-11-28T00:00:00.000Z", updated_at: "2026-11-28T00:00:00.000Z" })[h] ?? "");
const backend = createBackend({ placeId: "BTK-001", admins: ADMINS, extraSheets: { [K.sheet]: {
  rows: [HEADERS, row(ID(1), "ผ้าทอมือ", "published"), row(ID(2), "น้ำผึ้ง", "published"), row(ID(3), "ของเก่า", "archived"), row(ID(4), "สินค้าร่าง", "draft")],
  formats: { is_featured: "0", latitude: "0.###############", longitude: "0.###############", ...(EVENTS ? {} : { sort_order: "0" }) } } } });
const call = (role, action, payload) => JSON.parse(backend.handle(JSON.stringify({ action, token: TOKENS[role], payload })));
const pub = (id) => JSON.parse(backend.handleGet(id ? { action: `get${K.Name}Uploads`, [K.id]: id } : { action: `get${K.Name}Uploads` }));
const active = (id) => backend.table("media_uploads").filter((r) => r.entity_type === K.Name.toLowerCase() && r.entity_id === id && r.status === "active");
const image = async (width, height, color) => sharp({ create: { width, height, channels: 3, background: color } }).webp().toBuffer();
const pair = async (color) => ({ format: "webp", large_b64: (await image(1600, 1200, color)).toString("base64"), small_b64: (await image(800, 600, color)).toString("base64") });

const STUBS = {
  "/js/config.js": `const APP_CONFIG = Object.freeze({ API_URL: "https://script.google.com/macros/s/AKfycbzlF57vzvOiISulDbC7P6Y2CDEqhqC3NUZWFrd-I9KIBDEN6hYfpfhVWkmdlS9RxmXP9g/exec", DEFAULT_LANG: "th", MEDIA_ORIGIN: "https://media.example" });`,
  "/admin/js/admin-shell.js": `window.TakhunAdminShell={init:async()=>{document.querySelector("[data-admin-guard]").hidden=true;document.body.classList.remove("admin-auth-pending");for(const s of ["[data-admin-shell]","[data-admin-content]"].concat(innerWidth>=900?["[data-admin-sidebar]"]:[])){const n=document.querySelector(s);n.hidden=false;n.removeAttribute("aria-hidden");}return{status:"authenticated",admin:{role:window.__role}};}};`,
  "/admin/js/admin-auth.js": `window.TakhunAdminAuth={readSession:()=>({token:window.__token,role:window.__role})};`
};
const PLACES = JSON.stringify({ ok: true, message: "success", data: { items: [{ place_id: "BTK-001", name_th: "เขื่อนรัชชประภา", name_en: "", category: "nature", area_summary: { district: "ban_ta_khun", province: "" }, status: "published", has_active_draft: false, display_state: "published", cover: null, created_at: "2026-11-28T00:00:00.000Z", updated_at: "2026-11-28T00:00:00.000Z" }], page: 1, page_size: 100, total: 1, total_pages: 1 } });
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".webp": "image/webp" };
let apiDown = false, apiDelay = 0;
const server = http.createServer((request, response) => {
  const url = new URL(request.url, "http://x");
  if (url.pathname === "/__api") {
    let body = ""; request.setEncoding("utf8"); request.on("data", (d) => { body += d; });
    request.on("end", () => {
      const query = Object.fromEntries(url.searchParams);
      if (apiDown && query.action === `get${K.Name}Uploads`) { response.writeHead(500); response.end("down"); return; }
      // The fake places sheet has three columns; adminGetPlaces needs the full schema, so its answer is written here.
      const text = request.method === "POST" && JSON.parse(body).action === "adminGetPlaces" ? PLACES : request.method === "POST" ? backend.handle(body) : backend.handleGet(query);
      setTimeout(() => { response.writeHead(200, { "content-type": "application/json" }); response.end(text); }, query.action === `get${K.Name}Uploads` ? apiDelay : 0);
    });
    return;
  }
  const stub = STUBS[url.pathname], file = path.join(PUBLIC, path.normalize(url.pathname));
  if (stub === undefined && (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory())) { response.writeHead(404); response.end(); return; }
  response.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" });
  response.end(stub === undefined ? fs.readFileSync(file) : stub);
});

(async () => {
  let failed = 0;
  const test = async (name, body) => { try { await body(); process.stdout.write("ok - " + name + "\n"); } catch (error) { failed += 1; process.stderr.write("not ok - " + name + "\n" + String(error.stack).split("\n").slice(0, 14).join("\n") + "\n"); } };

  await test("backend: roles, archived products, unknown products", async () => {
    const files = await pair("#123456");
    assert.equal(call("reviewer", `adminUpload${K.Name}Image`, { [K.id]: ID(4), ...files }).error.code, "FORBIDDEN");
    assert.equal(call("editor", `adminUpload${K.Name}Image`, { [K.id]: ID(3), ...files }).error.code, "NOT_FOUND");
    assert.equal(call("editor", `adminUpload${K.Name}Image`, { [K.id]: ID(999), ...files }).error.message, `ไม่พบ${K.word}หรือรูปนี้`);
    assert.equal(call("editor", `adminUpload${K.Name}Image`, { place_id: ID(4), ...files }).error.code, "VALIDATION_ERROR");
    assert.equal(backend.table("media_uploads").length, 0); assert.equal(backend.objects.size, 0);
  });
  await test("backend: 10 photos, the 11th is refused before anything is written; drafts are not public; delete works", async () => {
    for (let i = 0; i < 10; i += 1) assert.equal(call("editor", `adminUpload${K.Name}Image`, { [K.id]: ID(4), ...(await pair(`rgb(${i * 20},10,10)`)) }).ok, true);
    const objects = backend.objects.size;
    const refused = call("editor", `adminUpload${K.Name}Image`, { [K.id]: ID(4), ...(await pair("#00ff00")) });
    assert.deepEqual([refused.error.code, refused.error.message], [K.code, `${K.word}นี้มีรูปครบ 10 รูปแล้ว ลบรูปเดิมก่อนจึงจะเพิ่มได้`]);
    assert.equal(backend.objects.size, objects);
    const list = call("reviewer", `adminGet${K.Name}Uploads`, { [K.id]: ID(4) }).data;
    assert.deepEqual([list.items.length, list.limits[K.per], list.limits.daily_left, list.can_write], [10, 10, 90, false]);
    assert.deepEqual(pub(ID(4)).data, { [K.id]: ID(4), cover: null, gallery: [] });
    const ids = list.items.map((i) => i.upload_id);
    assert.equal(call("editor", `adminDelete${K.Name}Upload`, { [K.id]: ID(4), upload_id: ids[0], expected_ids: ids }).data.file_deleted, true);
    assert.equal(backend.objects.size, objects - 2);
    assert.equal(call("editor", "adminGetPlaceUploads", { place_id: "BTK-001" }).data.limits.per_place, 20, "places keep 20");
    assert.match(active(ID(4))[0].key_large, new RegExp(`^uploads/${K.sheet}/${ID(4).toLowerCase()}/[a-f0-9]{32}-1600\\.webp$`));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    await withCdpBrowser(browser, { timeoutMs: 20000, commandTimeoutMs: 60000 }, async (session) => {
      await session.send("Page.enable"); await session.send("Runtime.enable");
      await session.send("Fetch.enable", { patterns: [{ urlPattern: "https://media.example/*" }] });
      let brokenKey = "";
      session.waitForEvent("Fetch.requestPaused", (event) => {
        const key = new URL(event.request.url).pathname.slice(1), found = key === brokenKey ? null : backend.objects.get(key);
        session.send("Fetch.fulfillRequest", { requestId: event.requestId, responseCode: found ? 200 : 404, responseHeaders: [{ name: "content-type", value: key.endsWith("webp") ? "image/webp" : "image/jpeg" }], body: found ? Buffer.from(found).toString("base64") : "" }).catch(() => {});
        return false;
      }, 600000).catch(() => {});
      const run = async (expression) => { const r = await session.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails.exception)); return r.result.value; };
      const until = async (expression) => { for (let i = 0; i < 400; i += 1) { if (await run(`Boolean(${expression})`).catch(() => false)) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error("timed out: " + expression); };
      const settle = () => new Promise((r) => setTimeout(r, 250));
      const shot = async (name) => { if (process.env.PRODUCT_SHOTS) fs.writeFileSync(path.join(process.env.PRODUCT_SHOTS, name + ".png"), Buffer.from((await session.send("Page.captureScreenshot", { format: "png" })).data, "base64")); };
      let preload = null;
      const open = async (page, { role = "super_admin", width = 1280 } = {}) => {
        if (preload) await session.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: preload });
        preload = (await session.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__role=${JSON.stringify(role)};window.__token=${JSON.stringify(TOKENS[role])};window.confirms=[];window.confirm=(t)=>{confirms.push(t);return true;};
          addEventListener("beforeunload",(e)=>e.stopImmediatePropagation(),true);window.sent=[];window.hold=null;const real=window.fetch.bind(window);
          window.fetch=async(u,o)=>{const s=String(u&&u.url||u);if(!s.startsWith("https://script.google.com/"))return real(u,o);const b=o&&o.body?JSON.parse(o.body):null;sent.push(b?b.action:new URL(s).searchParams.get("action"));if(b&&b.action===window.holdAction)await new Promise(r=>{window.release=r;});return real("/__api"+new URL(s).search,{method:o&&o.method||"GET",body:o&&o.body,signal:o&&o.signal});};` })).identifier;
        await session.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 900, screenWidth: width, screenHeight: 900 });
        await session.send("Page.navigate", { url: base + page });
        await until(`document.readyState === "complete" && location.pathname === ${JSON.stringify(page.split("?")[0])}`);
      };
      const edit = async (name, options) => {
        await open(`/admin/${K.sheet}.html`, options);
        await until(`[...document.querySelectorAll(".content-card")].some((c) => c.querySelector("h3").textContent === ${JSON.stringify(name)})`);
        await run(`[...document.querySelectorAll(".content-card")].find((c) => c.querySelector("h3").textContent === ${JSON.stringify(name)}).querySelector("button").click()`);
        await until(`document.querySelector(".content-editor")`); await settle();
      };
      const pick = (colors) => run(`(async () => { const dt = new DataTransfer(); for (const [i, c] of ${JSON.stringify(colors)}.entries()) { const k = document.createElement("canvas"); k.width = 1800; k.height = 1200; const x = k.getContext("2d"); x.fillStyle = c; x.fillRect(0, 0, 1800, 1200); x.fillStyle = "#fff"; x.fillRect(200, 200, 500, 300); dt.items.add(new File([await new Promise((r) => k.toBlob(r, "image/jpeg", .9))], i + ".jpg", { type: "image/jpeg" })); } const input = document.querySelector(".admin-uploads input[type=file]"); input.files = dt.files; input.dispatchEvent(new Event("change")); })()`);
      const ids = () => run(`[...document.querySelectorAll(".admin-uploads__item")].map((n) => n.dataset.uploadId)`);
      const result = () => run(`document.querySelector(".admin-uploads__result-text").textContent`);
      const click = (selector) => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
      const mainSrc = `(document.querySelector("${K.media} img[data-media-runtime=uploaded]") || {}).currentSrc || ""`;

      await test("admin: Thai place name, product name in the heading, photo section in product wording", async () => {
        await edit("ผ้าทอมือ");
        await until(`document.querySelector("#content-field-related_place_id").selectedOptions[0].textContent === "เขื่อนรัชชประภา"`);
        const text = await run(`document.querySelector("main").innerText`);
        assert.doesNotMatch(text, /PROD-001|EVT-001|BTK-001|รหัสสถานที่/); assert.match(text, new RegExp("รูปภาพ" + K.word)); assert.match(text, /สูงสุด 10 รูป/); assert.match(text, /เพิ่มได้อีก 10 รูป/); assert.doesNotMatch(text, /ลิงก์รูปภาพ|ช่องนี้ไม่แสดงบนเว็บไซต์/); assert.equal(await run(`document.querySelector("#content-field-image_url")`), null, "the unused image link has no input");
        assert.equal(await run(`document.querySelector(".admin-uploads").closest(".admin-content-manager")`), null, "form styles must not reach the photo section");
        assert.doesNotMatch(await run(`document.querySelector(".admin-uploads").textContent`), /รูปปก/);
      });
      await test("admin: upload 3, a product save during the upload keeps the section and the upload", async () => {
        await pick(["#c62828", "#2e7d32"]); await until(`document.querySelectorAll(".admin-uploads__item").length === 2 && document.querySelector(".admin-uploads").getAttribute("aria-busy") === "false"`);
        await run(`window.holdAction = "adminUpload${K.Name}Image"`); await pick(["#1565c0"]); await until(`typeof release === "function"`);
        await run(`(() => { const e = document.querySelector("#content-field-${K.nameEn}"); e.value = "Handwoven"; e.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector(".content-editor").requestSubmit(); })()`);
        await until(`sent.includes("update${K.Name}") && document.querySelector("#content-field-${K.nameEn}").disabled === false`); await settle();
        assert.equal(await run(`document.querySelectorAll(".admin-uploads").length`), 1);
        await run(`window.holdAction = ""; release()`); await until(`document.querySelectorAll(".admin-uploads__item").length === 3 && document.querySelector(".admin-uploads").getAttribute("aria-busy") === "false"`);
        assert.equal(active(ID(1)).length, 3); assert.equal(backend.table(K.sheet).find((r) => r[K.id] === ID(1))[K.nameEn], "Handwoven"); assert.equal(backend.table(K.sheet).find((r) => r[K.id] === ID(1)).image_url, "https://old.example/photo.jpg", "a save leaves the old image link as it was");
      });
      await test("no main photo chosen: the site uses the first one", async () => {
        const first = active(ID(1)).find((r) => r.sort_order === "1");
        assert.equal(pub().data.covers[ID(1)].key_large, first.key_large); assert.equal(pub(ID(1)).data.cover.key_large, first.key_large);
      });
      await test("admin: main photo, order and caption are saved together", async () => {
        const [a, b, c] = await ids();
        await click(`li[data-upload-id="${c}"] [data-role=up]`); await click(`li[data-upload-id="${c}"] [data-role=cover]`);
        await run(`(() => { const f = document.querySelector('li[data-upload-id="${c}"] [data-role=caption][data-lang=th]'); f.value = "ลายดอกไม้"; f.dispatchEvent(new Event("input")); })()`);
        await run(`document.querySelector(".admin-uploads").scrollIntoView({ behavior: "instant" })`); await shot("admin-photos");
        await click(".admin-uploads__save"); await until(`document.querySelector(".admin-uploads__result-text").textContent === "บันทึกลำดับ รูปหลัก และคำบรรยายแล้ว"`);
        assert.deepEqual(await ids(), [a, c, b]);
        assert.equal(pub().data.covers[ID(1)].caption_th, "ลายดอกไม้");
        assert.deepEqual(backend.table("activity_logs").filter((r) => r.entity_id === ID(1) && r.entity_type === K.Name.toLowerCase()).map((r) => r.action).filter((x) => x.startsWith("MEDIA_")), ["MEDIA_UPLOAD", "MEDIA_UPLOAD", "MEDIA_UPLOAD", "MEDIA_REORDER", "MEDIA_SET_COVER", "MEDIA_CAPTION"]);
      });
      await test("leaving with unsaved photo changes asks first", async () => {
        const [a] = await ids(); await click(`li[data-upload-id="${a}"] [data-role=down]`);
        await run(`[...document.querySelectorAll("button")].find((b) => b.textContent === "กลับรายการ").click()`); await settle();
        assert.equal((await run("confirms")).length, 1); assert.equal(await run(`document.querySelectorAll(".admin-uploads").length`), 0);
      });
      await test("admin: new product says save first; archived product: delete only; reviewer: no section", async () => {
        await open(`/admin/${K.sheet}.html`); await until(`document.querySelector(".content-card")`);
        await run(`[...document.querySelectorAll("button")].find((b) => b.textContent === "เพิ่มรายการ").click()`); await settle();
        assert.match(await run(`document.querySelector("[data-admin-content]").innerText`), new RegExp(`เพิ่มรูป${K.word}ได้หลังบันทึกฉบับร่างครั้งแรก`));
        await edit("ของเก่า"); await until(`document.querySelector(".admin-uploads__notice") && !document.querySelector(".admin-uploads__notice").hidden`);
        assert.match(await run(`document.querySelector(".admin-uploads__notice").textContent`), new RegExp(K.word + "นี้เก็บถาวรหรือถูกลบแล้ว"));
        await edit("ผ้าทอมือ", { role: "reviewer" }); assert.equal(await run(`document.querySelectorAll(".admin-uploads").length`), 0);
      });
      await test("site: product page shows the main photo, thumbnails in order, and a click or Enter changes it", async () => {
        const rows = active(ID(1)).sort((x, y) => x.sort_order - y.sort_order), main = rows.find((r) => r.is_cover === "true");
        await open(`/${K.detail}.html?id=${ID(1)}`); await until(`(${mainSrc}) && !document.querySelector("${K.photos}").hidden`); await settle();
        const stem = (key) => key.replace(/-1600.*/, "");
        assert.ok((await run(mainSrc)).includes(stem(main.key_large)));
        assert.deepEqual(await run(`[...document.querySelectorAll(".product-photos__image")].map((i) => i.src)`), rows.map((r) => "https://media.example/" + r.key_large));
        assert.deepEqual(await run(`[...document.querySelectorAll(".product-photos__item")].map((i) => i.getAttribute("aria-pressed"))`), ["false", "true", "false"]);
        assert.equal(await run(`document.querySelector(".product-photos__caption").textContent`), "ลายดอกไม้");
        assert.equal((await run("sent")).filter((x) => x === `get${K.Name}Uploads`).length, 1, "one uploads call");
        await shot("site-detail");
        await run(`document.querySelectorAll(".product-photos__item")[0].focus()`);
        for (const type of ["keyDown", "keyUp"]) await session.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: type === "keyDown" ? "\r" : undefined });
        await until(`(${mainSrc}).includes(${JSON.stringify(stem(rows[0].key_large))})`);
        assert.equal(await run(`document.querySelector(".product-photos__caption").hidden`), true);
      });
      await test("site: cards use the main photo; a product without photos keeps the placeholder", async () => {
        await open(`/${K.sheet}.html`); await until(`document.querySelector("${K.card}__image[data-media-runtime=uploaded]")`); await run(`document.querySelector("${K.grid}").scrollIntoView({ behavior: "instant" })`); await until(`document.querySelector("${K.grid} [data-media-runtime=uploaded]")`);
        const cards = await run(`[...document.querySelectorAll("${K.grid} ${K.card}")].map((c) => [c.querySelector("h3").textContent, c.querySelector("[data-media-runtime]").dataset.mediaRuntime])`);
        assert.deepEqual(cards, [["ผ้าทอมือ", "uploaded"], ["น้ำผึ้ง", "placeholder"]]); await shot("site-list");
        await open(`/${K.detail}.html?id=${ID(2)}`); await until(`!document.querySelector("${K.ready}").hidden`); await settle();
        assert.deepEqual(await run(`[document.querySelector("${K.photos}").hidden, document.querySelector("${K.media} [data-media-runtime]").dataset.mediaRuntime]`), [true, "placeholder"]);
      });
      await test("site: uploads call fails, or a photo is broken: the page still works", async () => {
        apiDown = true; await open(`/${K.detail}.html?id=${ID(1)}`); await until(`!document.querySelector("${K.ready}").hidden`); await settle(); apiDown = false;
        assert.deepEqual(await run(`[document.querySelector("${K.photos}").hidden, document.querySelector("${K.media} [data-media-runtime]").dataset.mediaRuntime]`), [true, "placeholder"]);
        const broken = active(ID(1)).sort((x, y) => x.sort_order - y.sort_order)[2]; const kept = backend.objects.get(broken.key_large), small = backend.objects.get(broken.key_small);
        backend.objects.delete(broken.key_large); backend.objects.delete(broken.key_small);
        await open(`/${K.detail}.html?id=${ID(1)}&x=1`); await until(`document.querySelectorAll(".product-photos__item").length === 2`); backend.objects.set(broken.key_large, kept); backend.objects.set(broken.key_small, small);
      });
      await test("site: a slow answer (6 s, a cold Apps Script) still brings the photos, and the page does not wait for it", async () => {
        apiDelay = 6000; await open(`/${K.detail}.html?id=${ID(1)}&x=2`); await until(`!document.querySelector("${K.ready}").hidden`); await settle();
        assert.equal(await run(`document.querySelector("${K.media} [data-media-runtime]").dataset.mediaRuntime`), "placeholder");
        await until(`(${mainSrc}) && !document.querySelector("${K.photos}").hidden`); apiDelay = 0;
      });
      await test("360 px: no sideways scrolling on the admin page and the product page", async () => {
        await open(`/${K.detail}.html?id=${ID(1)}`, { width: 360 }); await until(`!document.querySelector("${K.photos}").hidden && (${mainSrc})`); await settle();
        assert.ok(await run("document.documentElement.scrollWidth <= innerWidth")); await shot("site-detail-360");
        await edit("ผ้าทอมือ", { width: 360 }); await until(`document.querySelectorAll(".admin-uploads__item").length === 3`);
        assert.ok(await run("document.documentElement.scrollWidth <= innerWidth"), String(await run("document.documentElement.scrollWidth")));
        await shot("admin-top-360"); await run(`document.querySelector(".admin-uploads").scrollIntoView({ behavior: "instant" })`); await shot("admin-photos-360");
        await edit("ผ้าทอมือ"); await until(`document.querySelectorAll(".admin-uploads__item").length === 3`); await run("scrollTo(0,0)"); await shot("admin-top");
      });
      if (EVENTS) await test("event: the status badge stays on the card; a portrait poster is shown whole", async () => {
        const files = async (w, h) => (await image(w, h, "#7b1fa2")).toString("base64");
        assert.equal(call("editor", "adminUploadEventImage", { event_id: ID(2), format: "webp", large_b64: await files(1200, 1800), small_b64: await files(800, 1200) }).ok, true);
        await open("/events.html?p=1"); await run(`document.querySelector("[data-events-featured]").scrollIntoView({ behavior: "instant" })`); await until(`document.querySelectorAll("[data-events-featured] [data-media-runtime=uploaded]").length === 2`);
        assert.equal(await run(`document.querySelectorAll("[data-events-featured] .event-card__media .event-card__status").length`), 2);
        await open("/event-detail.html?id=EVT-002&p=1"); await until(mainSrc); await settle();
        const [fit, box, mount] = await run(`(() => { const i = document.querySelector("[data-event-detail-media] img"), r = (n) => { const b = n.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; }; return [getComputedStyle(i).objectFit, r(i), r(i.parentNode)]; })()`);
        assert.equal(fit, "contain"); assert.deepEqual(box, mount); await shot("event-poster");
        await edit("ผ้าทอมือ"); await until(`document.querySelectorAll(".admin-uploads__item").length === 3`);
      });
      await test("deleting the main photo: the site falls back to the first photo", async () => {
        const main = active(ID(1)).find((r) => r.is_cover === "true"); await click(`li[data-upload-id="${main.upload_id}"] [data-role=delete]`);
        await until(`document.querySelector(".admin-uploads__result-text").textContent === "ลบรูปแล้ว"`);
        assert.equal(pub(ID(1)).data.cover.key_large, active(ID(1)).sort((x, y) => x.sort_order - y.sort_order)[0].key_large); assert.equal(backend.objects.has(main.key_large), false);
      });
    });
  } finally { server.close(); }
  if (failed) { process.stderr.write(failed + " photo checks failed\n"); process.exit(1); }
  process.stdout.write(`${K.Name} photos browser check passed.\n`);
})().catch((error) => { process.stderr.write(error.stack + "\n"); process.exit(1); });
