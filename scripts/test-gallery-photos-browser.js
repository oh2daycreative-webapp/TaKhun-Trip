"use strict";
// Gallery photos (spec D38, criteria 6f) end to end in headless Chrome: the REAL admin/gallery.html and gallery.html with
// their real scripts, against the REAL Apps Script backend in a vm (test-media-backend-fake.js). Only config.js, the
// admin session scripts, the admin place list and the media manifest list are stubbed.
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
const HEADERS = ["media_id", "title_th", "title_en", "media_type", "category", "related_place_id", "image_url", "video_url", "thumbnail_url", "caption_th", "caption_en", "credit", "sort_order", "status", "created_at", "updated_at"];
const STAMP = "2026-11-28T00:00:00.000Z";
const row = (values) => HEADERS.map((h) => ({ media_type: "image", created_at: STAMP, updated_at: STAMP, ...values })[h] ?? "");
const backend = createBackend({ placeId: "BTK-001", admins: ADMINS, extraSheets: { gallery: { formats: { sort_order: "0" }, rows: [HEADERS,
  row({ media_id: "GAL-001", title_th: "บรรยากาศบ้านตาขุน", category: "place", status: "published" }),
  row({ media_id: "GAL-OLD", title_th: "ภาพเก่า", category: "dam_lake", status: "archived" })] } } });
const call = (role, action, payload) => JSON.parse(backend.handle(JSON.stringify({ action, token: TOKENS[role], payload })));
const pubAll = () => JSON.parse(backend.handleGet({ action: "getGalleryUploads" })).data;
const pub = () => pubAll().covers;
const items = () => backend.table("gallery");
const byTitle = (title) => items().find((r) => r.title_th === title);
const active = (id) => backend.table("media_uploads").filter((r) => r.entity_type === "gallery" && r.entity_id === id && r.status === "active");
const image = async (width, height, color) => (await sharp({ create: { width, height, channels: 3, background: color } }).webp().toBuffer()).toString("base64");
const pair = async (color) => ({ format: "webp", large_b64: await image(1600, 1200, color), small_b64: await image(800, 600, color) });

const STUBS = {
  "/js/config.js": `const APP_CONFIG = Object.freeze({ API_URL: "https://script.google.com/macros/s/AKfycbzlF57vzvOiISulDbC7P6Y2CDEqhqC3NUZWFrd-I9KIBDEN6hYfpfhVWkmdlS9RxmXP9g/exec", DEFAULT_LANG: "th", MEDIA_ORIGIN: "https://media.example" });`,
  "/admin/js/admin-shell.js": `window.TakhunAdminShell={init:async()=>{document.querySelector("[data-admin-guard]").hidden=true;document.body.classList.remove("admin-auth-pending");for(const s of ["[data-admin-shell]","[data-admin-content]"].concat(innerWidth>=900?["[data-admin-sidebar]"]:[])){const n=document.querySelector(s);n.hidden=false;n.removeAttribute("aria-hidden");}return{status:"authenticated",admin:{role:window.__role}};}};`,
  "/admin/js/admin-auth.js": `window.TakhunAdminAuth={readSession:()=>({token:window.__token,role:window.__role})};`
};
const envelope = (data) => JSON.stringify({ ok: true, message: "success", data });
const pageOf = (list, size) => ({ items: list, page: 1, page_size: size, total: list.length, total_pages: 1 });
const PLACES = envelope(pageOf([{ place_id: "BTK-001", name_th: "เขื่อนรัชชประภา", name_en: "", category: "nature", area_summary: { district: "ban_ta_khun", province: "" }, status: "published", has_active_draft: false, display_state: "published", cover: null, created_at: STAMP, updated_at: STAMP }], 100));
const APPROVED = envelope(pageOf([], 100)).replace('"total_pages":1', '"total_pages":0');
const PUBLIC_PLACES = envelope({ items: [{ place_id: "BTK-001", name: "เขื่อนรัชชประภา" }], total: 1, page: 1, page_size: 100, total_pages: 1 });
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".webp": "image/webp" };
// lose: actions whose answer is lost after the server did the work; refuse: actions answered with an error, once each.
const lose = [], refuse = [], log = [];
let uploadsDown = false;
const server = http.createServer((request, response) => {
  const url = new URL(request.url, "http://x");
  if (url.pathname === "/__api") {
    let body = ""; request.setEncoding("utf8"); request.on("data", (d) => { body += d; });
    request.on("end", () => {
      const query = Object.fromEntries(url.searchParams), action = request.method === "POST" ? JSON.parse(body).action : query.action;
      log.push(action);
      const send = (text) => { response.writeHead(200, { "content-type": "application/json" }); response.end(text); };
      if (uploadsDown && action === "getGalleryUploads") { response.writeHead(500); response.end("down"); return; }
      if (refuse.includes(action)) { refuse.splice(refuse.indexOf(action), 1); send(JSON.stringify({ ok: false, error: { code: "STORAGE_ERROR", message: "x" } })); return; }
      const text = action === "adminGetPlaces" ? PLACES : action === "adminGetGalleryMediaOptions" ? APPROVED : action === "getPlaces" ? PUBLIC_PLACES : request.method === "POST" ? backend.handle(body) : backend.handleGet(query);
      if (lose.includes(action)) { lose.splice(lose.indexOf(action), 1); response.writeHead(502); response.end("lost"); return; }
      send(text);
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

  await test("backend: roles, closed items, publish needs a photo, order conflicts", async () => {
    const files = await pair("#123456"), id = "gal-" + crypto.randomUUID();
    const fields = { title_th: "ทดสอบหลังบ้าน", title_en: "", category: "dam_lake", related_place_id: "", caption_th: "", caption_en: "", credit: "", sort_order: "" };
    assert.equal(call("reviewer", "adminUploadGalleryImage", { media_id: "GAL-001", ...files }).error.code, "FORBIDDEN");
    assert.equal(call("reviewer", "adminReorderGallery", { expected: ["GAL-001"], order: ["GAL-001"] }).error.code, "FORBIDDEN");
    assert.equal(call("editor", "adminUploadGalleryImage", { media_id: "GAL-OLD", ...files }).error.code, "NOT_FOUND");
    assert.equal(call("editor", "adminUploadGalleryImage", { media_id: id, ...files }).error.message, "ไม่พบแกลเลอรีหรือรูปนี้");
    assert.equal(backend.objects.size, 0);
    const made = call("editor", "createGalleryItem", { media_id: id, ...fields }); assert.equal(made.data.status, "draft");
    assert.equal(call("editor", "updateGalleryItem", { media_id: id, expected_revision: made.data.revision, status: "published" }).ok, false);
    assert.equal(call("editor", "adminUploadGalleryImage", { media_id: id, ...files }).ok, true);
    assert.deepEqual(pub(), {}, "a draft is not public");
    assert.equal(call("editor", "updateGalleryItem", { media_id: id, expected_revision: made.data.revision, status: "published" }).ok, true);
    assert.deepEqual(pubAll().counts, { [id]: 1 }); assert.match(pub()[id].key_large, new RegExp(`^uploads/gallery/${id}/[a-f0-9]{32}-1600\\.webp$`));
    assert.equal(call("editor", "adminReorderGallery", { expected: [id, "GAL-001"], order: ["GAL-001", id] }).error.code, "CONFLICT");
    assert.equal(call("editor", "adminReorderGallery", { expected: ["GAL-001", id], order: ["GAL-001"] }).error.code, "VALIDATION_ERROR");
    assert.deepEqual(items().map((r) => r.sort_order), ["", "", ""]);
    const list = call("reviewer", "adminGetGalleryOverview", {}).data;
    assert.deepEqual([list.can_write, list.daily_left, list.galleries.map((g) => [g.media_id, g.count]), list.published.map((p) => p.media_id)], [false, 99, [[id, 1]], ["GAL-001", id]]);
    assert.equal(call("reviewer", "adminGetGalleryUploads", { media_id: id }).data.limits.per_gallery, 20);
    assert.equal(call("editor", "deleteGalleryItem", { media_id: id, expected_revision: call("editor", "adminGetGalleryDetail", { media_id: id }).data.revision }).ok, true);
    assert.deepEqual(pub(), {}, "a deleted item is not public");
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    await withCdpBrowser(browser, { timeoutMs: 20000, commandTimeoutMs: 60000 }, async (session) => {
      await session.send("Page.enable"); await session.send("Runtime.enable");
      await session.send("Fetch.enable", { patterns: [{ urlPattern: "https://media.example/*" }] });
      session.waitForEvent("Fetch.requestPaused", (event) => {
        const key = new URL(event.request.url).pathname.slice(1), found = backend.objects.get(key);
        session.send("Fetch.fulfillRequest", { requestId: event.requestId, responseCode: found ? 200 : 404, responseHeaders: [{ name: "content-type", value: key.endsWith("webp") ? "image/webp" : "image/jpeg" }], body: found ? Buffer.from(found).toString("base64") : "" }).catch(() => {});
        return false;
      }, 600000).catch(() => {});
      const run = async (expression) => { const r = await session.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails.exception)); return r.result.value; };
      const until = async (expression) => { for (let i = 0; i < 400; i += 1) { if (await run(`Boolean(${expression})`).catch(() => false)) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error("timed out: " + expression + " | " + await run(`document.querySelector("main").innerText.slice(-500)`)); };
      const settle = () => new Promise((r) => setTimeout(r, 300));
      const shot = async (name) => { if (process.env.PRODUCT_SHOTS) fs.writeFileSync(path.join(process.env.PRODUCT_SHOTS, "gallery-" + name + ".png"), Buffer.from((await session.send("Page.captureScreenshot", { format: "png" })).data, "base64")); };
      let preload = null;
      const open = async (page, { role = "editor", width = 1280 } = {}) => {
        if (preload) await session.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: preload });
        preload = (await session.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__role=${JSON.stringify(role)};window.__token=${JSON.stringify(TOKENS[role])};window.confirms=[];window.confirm=(t)=>{confirms.push(t);return true;};
          addEventListener("beforeunload",(e)=>e.stopImmediatePropagation(),true);const real=window.fetch.bind(window);
          window.fetch=async(u,o)=>{const s=String(u&&u.url||u);if(!s.startsWith("https://script.google.com/"))return real(u,o);return real("/__api"+new URL(s).search,{method:o&&o.method||"GET",body:o&&o.body,signal:o&&o.signal});};` })).identifier;
        await session.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 900, screenWidth: width, screenHeight: 900 });
        await session.send("Page.navigate", { url: base + page });
        await until(`document.readyState === "complete" && location.pathname === ${JSON.stringify(page.split("?")[0])}`);
      };
      const admin = async (options) => { await open("/admin/gallery.html", options); await until(`document.querySelector(".content-card .admin-gallery__thumb") && !document.querySelector(".content-card .admin-gallery__thumb").textContent.includes("กำลังโหลด")`); };
      const press = (text, scope = "main") => run(`[...document.querySelectorAll(${JSON.stringify(scope + " button")})].find((b) => b.textContent === ${JSON.stringify(text)} && b.offsetParent).click()`);
      const pick = (scope, files) => run(`(async () => { const dt = new DataTransfer(); for (const [i, [c, w, h]] of ${JSON.stringify(files)}.entries()) { const k = document.createElement("canvas"); k.width = w || 1800; k.height = h || 1200; const x = k.getContext("2d"); x.fillStyle = c; x.fillRect(0, 0, k.width, k.height); x.fillStyle = "#fff"; x.fillRect(200, 200, 500, 300); dt.items.add(new File([await new Promise((r) => k.toBlob(r, "image/jpeg", .9))], i + ".jpg", { type: "image/jpeg" })); } const input = document.querySelector("${scope} input[type=file]"); input.files = dt.files; input.dispatchEvent(new Event("change")); })()`);
      const ADD = "[data-gallery-add-view]", PHOTOS = "[data-gallery-photos-host] .admin-uploads";
      const idle = `document.querySelector("${ADD}").getAttribute("aria-busy") === "false"`;
      const rows = (n) => until(`document.querySelectorAll(".admin-gallery__new").length === ${n} && ${idle}`);
      const fill = (values) => run(`Object.entries(${JSON.stringify(values)}).forEach(([n, v]) => { const f = document.querySelector("[name=new_" + n + "]"); f.value = v; f.dispatchEvent(new Event("input", { bubbles: true })); })`);
      const states = () => run(`[...document.querySelectorAll(".admin-gallery__new-state")].map((n) => n.textContent)`);
      const result = () => run(`document.querySelector("${ADD} .admin-uploads__result-text").textContent`);
      const start = async () => { await press("สร้างแกลเลอรี"); await until(`!document.querySelector("${ADD}").hidden && ${idle}`); };
      const listed = () => until(`!document.querySelector("[data-gallery-list-view]").hidden && !document.querySelector("[data-gallery-photo-notice] .admin-uploads__result").hidden`);
      const photosIdle = `document.querySelector("${PHOTOS}") && document.querySelector("${PHOTOS}").getAttribute("aria-busy") === "false"`;
      const edit = async (title) => { await until(`[...document.querySelectorAll(".content-card h3")].some((n) => n.textContent === ${JSON.stringify(title)})`); await run(`[...document.querySelectorAll(".content-card")].find((c) => c.querySelector("h3").textContent === ${JSON.stringify(title)}).querySelector("button").click()`); await until(`!document.querySelector("[data-gallery-editor-view]").hidden && document.querySelector("[data-gallery-identity]").textContent.startsWith(${JSON.stringify(title)})`); await settle(); };
      const published = () => JSON.parse(backend.handleGet({ action: "getGallery" })).data.items.map((i) => i.media_id);

      await test("admin: a gallery needs a name, a category and a photo; photos have no name field; rules are checked before sending", async () => {
        await admin(); await start(); assert.doesNotMatch(await run(`document.querySelector("${ADD}").innerText`), /ชื่อภาพ/);
        await press("บันทึกและเผยแพร่"); assert.equal(await result(), "กรุณาใส่ชื่อแกลเลอรี");
        await fill({ name: "เช้าที่เขื่อน" }); await press("บันทึกและเผยแพร่"); assert.equal(await result(), "กรุณาเลือกหมวดหมู่");
        await fill({ category: "dam_lake" }); await press("บันทึกและเผยแพร่"); assert.equal(await result(), "กรุณาเลือกรูปอย่างน้อย 1 รูป");
        await pick(ADD, Array(21).fill(["#c62828", 1000, 700])); await until(`document.querySelector("${ADD} .admin-uploads__result-text").textContent.includes("ไม่เกิน 20 รูป")`);
        await pick(ADD, [["#c62828"], ["#2e7d32", 700, 500]]); await rows(1); assert.match(await result(), /1\.jpg: รูปต้องกว้างอย่างน้อย 1000 px/);
        assert.equal(log.includes("createGalleryItem"), false);
      });
      const tiles = () => run(`[...document.querySelectorAll(".admin-gallery__new img")].map((i) => i.alt.replace("รูปที่เลือก ", ""))`);
      await test("admin: chosen photos are reordered with buttons and by dragging; the first one is the cover", async () => {
        await run(`[...document.querySelectorAll(".admin-gallery__new button")].find((b) => b.textContent === "เอาออก").click()`); await rows(0);
        await pick(ADD, [["#c62828"], ["#1565c0"], ["#6a1b9a", 1200, 1800], ["#2e7d32"]]); await rows(4); assert.deepEqual(await tiles(), ["0.jpg", "1.jpg", "2.jpg", "3.jpg"]);
        const tile = (n) => `document.querySelectorAll(".admin-gallery__new")[${n}]`;
        assert.deepEqual(await run(`[...document.querySelectorAll(".admin-gallery__new-number")].map((n) => n.textContent)`), ["★ หน้าปก", "รูปที่ 2", "รูปที่ 3", "รูปที่ 4"]);
        await run(`${tile(0)}.querySelector("[data-role=next]").click()`); assert.deepEqual(await tiles(), ["1.jpg", "0.jpg", "2.jpg", "3.jpg"]); assert.equal(await run(`document.activeElement === ${tile(1)}.querySelector("[data-role=next]")`), true);
        await run(`${tile(3)}.querySelector("[data-role=front]").click()`); assert.deepEqual(await tiles(), ["3.jpg", "1.jpg", "0.jpg", "2.jpg"]); await run(`${tile(3)}.scrollIntoView({ block: "center", behavior: "instant" })`); await settle();
        const point = (expression) => run(`(() => { const r = ${expression}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`), mouse = (type, [x, y]) => session.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
        const from = await point(`${tile(3)}.querySelector(".admin-gallery__handle")`), to = await point(`${tile(1)}.querySelector("img")`);
        await mouse("mousePressed", from); await mouse("mouseMoved", [from[0] - 20, from[1]]); await mouse("mouseMoved", to); await shot("admin-drag"); await mouse("mouseReleased", to);
        assert.deepEqual(await tiles(), ["3.jpg", "2.jpg", "1.jpg", "0.jpg"]);
      });
      await test("admin: one gallery with 4 photos is published in one go", async () => {
        await until(`[...document.querySelector("[name=new_place]").options].some((o) => o.textContent === "เขื่อนรัชชประภา")`);
        await fill({ place: "BTK-001", credit: "ทีมงาน", about: "หมอกยามเช้าเหนือเขื่อน" }); await settle(); await run("scrollTo(0,0)"); await shot("admin-add"); await run(`document.querySelector(".admin-gallery__new-list").scrollIntoView({ behavior: "instant" })`); await shot("admin-add-2");
        const before = items().length; await press("บันทึกและเผยแพร่"); await listed(); assert.equal(items().length, before + 1);
        assert.equal(await run(`document.querySelector("[data-gallery-photo-notice] .admin-uploads__result-text").textContent`), "แกลเลอรี “เช้าที่เขื่อน” 4 รูป เผยแพร่แล้ว ขึ้นเว็บทันที");
        const item = byTitle("เช้าที่เขื่อน"); assert.deepEqual([item.status, item.category, item.related_place_id, item.credit, item.caption_th, active(item.media_id).length, pubAll().counts[item.media_id]], ["published", "dam_lake", "BTK-001", "ทีมงาน", "หมอกยามเช้าเหนือเขื่อน", 4, 4]);
        const colors = []; for (const r of active(item.media_id)) { const px = await sharp(Buffer.from(backend.objects.get(r.key_small))).extract({ left: 700, top: 20, width: 1, height: 1 }).raw().toBuffer(); colors.push(["r", "g", "b"][[...px.subarray(0, 3)].indexOf(Math.max(...px.subarray(0, 3)))]); }
        assert.deepEqual(colors, ["g", "b", "b", "r"], "stored in the order on the page"); assert.equal(pub()[item.media_id].key_large, active(item.media_id)[0].key_large);
        await until(`[...document.querySelectorAll(".admin-gallery__count")].some((n) => n.textContent === "4 รูป")`); await settle(); await run("scrollTo(0,500)"); await shot("admin-list");
      });
      await test("admin: lost answers never make a second gallery or photo; a refused photo can be retried", async () => {
        const before = items().length; await start(); await pick(ADD, [["#ef6c00"], ["#00838f"], ["#4e342e"]]); await rows(3); await fill({ name: "งานบุญ", category: "activity_tradition" });
        lose.push("createGalleryItem", "adminUploadGalleryImage"); refuse.push("adminUploadGalleryImage"); await press("บันทึกและเผยแพร่");
        await until(`${idle} && document.querySelector("${ADD} .admin-uploads__result-text").textContent.startsWith("อัปโหลดสำเร็จ 1 รูป ไม่สำเร็จ 2 รูป จึงยังไม่เผยแพร่")`);
        assert.equal(byTitle("งานบุญ").status, "draft"); await shot("admin-add-failed"); assert.equal((await states())[2], "✓ อัปโหลดแล้ว");
        lose.push("updateGalleryItem", "adminSaveGalleryUploads"); await press("ลองใหม่ (เผยแพร่)"); await until(`${idle} && document.querySelector("${ADD} .admin-uploads__result-text").textContent.startsWith("ยังไม่เสร็จ")`); await press("ลองใหม่ (เผยแพร่)"); await listed(); assert.equal(items().length, before + 1);
        assert.deepEqual([byTitle("งานบุญ").status, active(byTitle("งานบุญ").media_id).length], ["published", 3]); // the refused photo arrived last on the server but keeps its place
        const colors = []; for (const r of active(byTitle("งานบุญ").media_id).sort((a, b) => a.sort_order - b.sort_order)) colors.push((await sharp(Buffer.from(backend.objects.get(r.key_small))).extract({ left: 700, top: 20, width: 1, height: 1 }).raw().toBuffer())[0] > 200 ? 1 : (await sharp(Buffer.from(backend.objects.get(r.key_small))).extract({ left: 700, top: 20, width: 1, height: 1 }).raw().toBuffer())[2] > 100 ? 2 : 3); assert.deepEqual(colors, [1, 2, 3]);
      });
      await test("admin: a refused name can be corrected", async () => {
        await start(); await pick(ADD, [["#37474f"]]); await rows(1); await fill({ name: "=ผิด", category: "food_fruit" }); await press("บันทึกฉบับร่าง"); await until(`${idle} && document.querySelector("${ADD} .admin-uploads__result-text").textContent.startsWith("ยังไม่เสร็จ")`);
        assert.equal(await run(`document.querySelector("[name=new_name]").disabled`), false); await fill({ name: "ผลไม้" }); await press("บันทึกฉบับร่าง"); await listed(); assert.equal(byTitle("ผลไม้").status, "draft"); assert.equal(pub()[byTitle("ผลไม้").media_id], undefined);
      });
      await test("admin: photos are added, ordered and deleted inside the gallery; saving the text leaves them alone", async () => {
        await edit("บรรยากาศบ้านตาขุน"); await until(photosIdle); const text = await run(`document.querySelector("main").innerText`);
        assert.doesNotMatch(text, /GAL-001|กำลังโหลด|: place|ลำดับ \n/); assert.match(text, /ชื่อแกลเลอรี \(ไทย\)/); assert.match(text, /สูงสุด 20 รูป/); assert.equal(await run(`document.querySelector("${PHOTOS}").closest(".admin-content-manager")`), null);
        await pick(PHOTOS, [["#33691e"], ["#bf360c"]]); await until(`document.querySelectorAll(".admin-uploads__item").length === 2 && ${photosIdle}`); assert.equal(active("GAL-001").length, 2); assert.equal(pubAll().counts["GAL-001"], 2);
        await run(`document.querySelectorAll(".admin-uploads__item")[1].querySelector("[data-role=front]").click()`); assert.equal(await run(`document.querySelectorAll(".admin-uploads__cover-badge").length`), 1); await run(`(() => { const f = document.querySelector("[data-gallery-form]").elements; f.namedItem("category").value = "community_life"; f.namedItem("title_en").value = "Ban Ta Khun"; f.namedItem("title_en").dispatchEvent(new Event("input", { bubbles: true })); document.querySelector("[data-gallery-form]").requestSubmit(); })()`);
        await until(`document.querySelector("[data-gallery-editor-status]").textContent === "บันทึกและโหลดข้อมูลล่าสุดแล้ว"`); assert.equal(items().find((r) => r.media_id === "GAL-001").category, "community_life");
        await run(`document.querySelector(".admin-uploads__save").click()`); await until(`document.querySelector("${PHOTOS} .admin-uploads__result-text").textContent.includes("บันทึกลำดับและคำบรรยายแล้ว")`);
        const sorted = active("GAL-001").sort((a, b) => a.sort_order - b.sort_order); assert.equal(sorted[0].upload_id, active("GAL-001")[1].upload_id); assert.equal(pub()["GAL-001"].key_large, sorted[0].key_large); assert.doesNotMatch(await run(`document.querySelector("${PHOTOS}").innerText`), /รูปหลัก/); await run("scrollTo(0,0)"); await shot("admin-edit"); await press("ไปที่รูป"); await settle(); await shot("admin-edit-photos");
        const first = active("GAL-001").sort((a, b) => a.sort_order - b.sort_order)[0]; await run(`document.querySelector(".admin-uploads__item [data-role=delete]").click()`); await until(`document.querySelector("${PHOTOS} .admin-uploads__result-text").textContent === "ลบรูปแล้ว"`); assert.equal(backend.objects.has(first.key_large), false);
        await press("กลับรายการ"); await until(`!document.querySelector("[data-gallery-list-view]").hidden && [...document.querySelectorAll(".content-card")].some((c) => c.querySelector("h3").textContent === "บรรยากาศบ้านตาขุน" && (c.querySelector(".admin-gallery__count") || {}).textContent === "1 รูป")`); assert.equal(await run(`document.querySelectorAll("${PHOTOS}").length`), 0);
      });
      await test("admin: a gallery without photos cannot be published", async () => {
        await edit("ผลไม้"); await until(photosIdle); await run(`document.querySelector(".admin-uploads__item [data-role=delete]").click()`); await until(`document.querySelector("${PHOTOS} .admin-uploads__result-text").textContent === "ลบรูปแล้ว"`);
        await press("เผยแพร่"); await until(`document.querySelector("[data-gallery-editor-status]").textContent === "ยังไม่มีรูป กรุณาเพิ่มรูปก่อนเผยแพร่"`); assert.equal(byTitle("ผลไม้").status, "draft");
      });
      await test("admin: gallery order is saved with buttons; a parallel change is reported, not overwritten", async () => {
        await admin(); await until(`!document.querySelector("[data-gallery-order]").hidden`); await press("จัดลำดับ"); const ids = () => run(`[...document.querySelectorAll(".admin-gallery__order-item")].map((n) => n.dataset.mediaId)`);
        const before = await ids(), last = before[before.length - 1]; await until(`[...document.querySelectorAll(".admin-gallery__order .admin-gallery__thumb-img")].every((i) => i.naturalWidth)`);
        await run(`document.querySelector('[data-media-id="${last}"] [data-role=top]').click()`); await run(`document.querySelector('[data-media-id="${before[0]}"] [data-role=down]').click()`);
        assert.equal(await run(`document.activeElement.closest(".admin-gallery__order-item").dataset.mediaId`), before[0]); const wanted = await ids(); assert.equal(wanted[0], last); await shot("admin-order");
        await press("บันทึกลำดับ"); await listed(); assert.deepEqual(published(), wanted);
        await until(`!document.querySelector("[data-gallery-order]").hidden`); await settle(); await press("จัดลำดับ"); const item = byTitle("งานบุญ"), revision = () => call("editor", "adminGetGalleryDetail", { media_id: item.media_id }).data.revision;
        assert.equal(call("editor", "updateGalleryItem", { media_id: item.media_id, expected_revision: revision(), status: "hidden" }).ok, true);
        await run(`document.querySelector(".admin-gallery__order-item [data-role=down]").click()`); await press("บันทึกลำดับ"); await until(`document.querySelector("[data-gallery-order-view] .admin-uploads__alert")`);
        assert.deepEqual(published(), wanted.filter((id) => id !== item.media_id)); assert.equal(call("editor", "updateGalleryItem", { media_id: item.media_id, expected_revision: revision(), status: "published" }).ok, true);
      });
      await test("reviewer: sees the covers, no buttons", async () => {
        await admin({ role: "reviewer" }); assert.deepEqual(await run(`["[data-gallery-add]","[data-gallery-order]"].map((s) => document.querySelector(s).hidden)`), [true, true]);
        await edit("เช้าที่เขื่อน"); assert.equal(await run(`document.querySelectorAll("${PHOTOS}, [data-gallery-jump]:not([hidden])").length`), 0);
      });
      await test("site: a card per gallery with its name and photo count; the viewer goes through that gallery only", async () => {
        await open("/gallery.html"); await until(`document.querySelectorAll(".gallery-card").length === 3`); await run(`document.querySelector("[data-gallery-grid]").scrollIntoView({ behavior: "instant" })`);
        await until(`document.querySelectorAll(".gallery-card [data-media-runtime=uploaded]").length === 3`); await settle(); await shot("site");
        const text = await run(`document.querySelector("main").innerText`); assert.doesNotMatch(text, /gallery\.|BTK-001|ไม่ใช้สื่อภายนอก/);
        const cards = await run(`[...document.querySelectorAll(".gallery-card")].map((c) => [c.querySelector("h2").textContent, c.querySelector(".gallery-card__badge").textContent, c.querySelector("button").textContent])`);
        assert.deepEqual(cards.sort(), [["งานบุญ", "3 ภาพ", "ดูแกลเลอรี"], ["บรรยากาศบ้านตาขุน", "รูปภาพ", "ดูภาพ"], ["เช้าที่เขื่อน", "4 ภาพ", "ดูแกลเลอรี"]].sort());
        const openCard = (name) => run(`[...document.querySelectorAll(".gallery-card")].find((c) => c.querySelector("h2").textContent === ${JSON.stringify(name)}).querySelector("button").click()`), counter = `document.querySelector("[data-gallery-viewer-count]").textContent`, src = `document.querySelector("[data-gallery-viewer-media] img").src`;
        await openCard("เช้าที่เขื่อน"); await until(`${counter} === "ภาพที่ 1 จาก 4"`); assert.equal(await run(`document.querySelector("[data-gallery-viewer-title]").textContent`), "เช้าที่เขื่อน"); await settle(); await shot("site-viewer"); assert.equal(await run(`getComputedStyle(document.querySelector("[data-gallery-next]")).color`), "rgb(255, 255, 255)");
        const seen = [await run(src)]; for (let i = 0; i < 3; i += 1) { await run(`document.querySelector("[data-gallery-next]").click()`); seen.push(await run(src)); }
        assert.deepEqual(seen.map((u) => u.replace("https://media.example/", "")).sort(), active(byTitle("เช้าที่เขื่อน").media_id).map((r) => r.key_large).sort()); assert.equal(await run(counter), "ภาพที่ 4 จาก 4");
        await run(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }))`); assert.equal(await run(src), seen[0]); assert.equal(await run(`document.querySelector("[data-gallery-viewer-caption]").textContent`), "หมอกยามเช้าเหนือเขื่อน");
        const thumbs = `[...document.querySelectorAll(".gallery-viewer__thumb")]`; assert.deepEqual(await run(`${thumbs}.map((b) => b.querySelector("img").src)`), seen); assert.deepEqual(await run(`${thumbs}.map((b) => b.getAttribute("aria-current"))`), ["true", null, null, null]);
        await run(`${thumbs}[2].click()`); assert.equal(await run(src), seen[2]); assert.equal(await run(counter), "ภาพที่ 3 จาก 4"); assert.deepEqual(await run(`${thumbs}.map((b) => b.getAttribute("aria-current"))`), [null, null, "true", null]);
        await until(`document.querySelector("[data-gallery-viewer-media] img").naturalWidth && ${thumbs}.every((b) => b.querySelector("img").naturalWidth)`); assert.ok(await run(`(() => { const p = document.querySelector(".gallery-viewer__panel"); return p.scrollHeight <= p.clientHeight + 1; })()`), "everything fits without scrolling"); await shot("site-viewer-thumbs");
        await run(`document.querySelector("[data-gallery-next]").click()`); assert.equal(await run(`${thumbs}.findIndex((b) => b.getAttribute("aria-current"))`), 3);
        await run(`document.querySelector("[data-gallery-viewer-close]").click()`); await openCard("บรรยากาศบ้านตาขุน"); await settle(); assert.equal(await run(`document.querySelector("[data-gallery-viewer-thumbs]").hidden`), true); assert.deepEqual(await run(`[document.querySelector(".gallery-viewer__nav").hidden, ${counter}]`), [true, ""]);
        await run(`document.querySelector("[data-gallery-viewer-close]").click(); (() => { const s = document.querySelector("[data-gallery-filter=related_place_id]"); s.value = "BTK-001"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`); await until(`document.querySelectorAll(".gallery-card").length === 1`);
        await open("/gallery.html?related_place_id=BTK-001"); await until(`document.querySelectorAll(".gallery-card").length === 1 && document.querySelector("[data-gallery-filter=related_place_id]").selectedOptions[0].textContent === "เขื่อนรัชชประภา"`);
      });
      await test("site: the uploads call fails: the page and the viewer still work with placeholders", async () => {
        uploadsDown = true; await open("/gallery.html?x=1"); await until(`document.querySelectorAll(".gallery-card").length === 3`); await settle();
        assert.equal(await run(`document.querySelectorAll(".gallery-card [data-media-runtime=placeholder]").length`), 3); await run(`document.querySelector(".gallery-card button").click()`); await settle(); uploadsDown = false;
        assert.deepEqual(await run(`[document.querySelector("[data-gallery-viewer]").hidden, document.querySelector(".gallery-viewer__nav").hidden, document.querySelector("[data-gallery-viewer-count]").textContent]`), [false, true, ""]);
      });
      await test("360 px: no sideways scrolling", async () => {
        const fits = async () => assert.ok(await run("document.documentElement.scrollWidth <= innerWidth"), String(await run("document.documentElement.scrollWidth")));
        await open("/gallery.html?y=1", { width: 360 }); await until(`document.querySelector(".gallery-card [data-media-runtime=uploaded]")`); await fits(); await run(`[...document.querySelectorAll(".gallery-card")].find((c) => c.querySelector("h2").textContent === "งานบุญ").querySelector("button").click()`); await until(`document.querySelector("[data-gallery-viewer-count]").textContent === "ภาพที่ 1 จาก 3"`); await settle(); await shot("site-viewer-360"); await fits(); await run(`document.querySelectorAll(".gallery-viewer__thumb")[2].click()`); await until(`document.querySelector("[data-gallery-viewer-count]").textContent === "ภาพที่ 3 จาก 3"`);
        for (let i = 0; i < 9; i += 1) assert.equal(call("editor", "adminUploadGalleryImage", { media_id: byTitle("งานบุญ").media_id, ...(await pair(`rgb(${i * 25},90,140)`)) }).ok, true);
        await open("/gallery.html?z=1", { width: 360 }); await until(`document.querySelector(".gallery-card [data-media-runtime=uploaded]")`); await run(`[...document.querySelectorAll(".gallery-card")].find((c) => c.querySelector("h2").textContent === "งานบุญ").querySelector("button").click()`); await until(`document.querySelectorAll(".gallery-viewer__thumb").length === 12`); await run(`document.querySelector("[data-gallery-previous]").click()`); await settle();
        assert.ok(await run(`(() => { const t = document.querySelectorAll(".gallery-viewer__thumb")[11].getBoundingClientRect(), b = document.querySelector(".gallery-viewer__thumbs").getBoundingClientRect(); return t.left >= b.left && t.right <= b.right + 1; })()`), "the current small photo is in view"); await fits(); await shot("site-viewer-many-360");
        await admin({ width: 360 }); await fits(); await start(); await pick(ADD, [["#c62828"], ["#1565c0"], ["#2e7d32"]]); await rows(3); await fits(); await run("scrollTo(0,0)"); await shot("admin-add-360"); await run(`document.querySelector(".admin-gallery__new-list").scrollIntoView({ behavior: "instant" })`); await shot("admin-add-row-360");
        await admin({ width: 360 }); await until(`!document.querySelector("[data-gallery-order]").hidden`); await press("จัดลำดับ"); await fits(); await admin({ width: 360 }); await edit("งานบุญ"); await until(photosIdle); await fits(); await run(`document.querySelector("${PHOTOS}").scrollIntoView({ behavior: "instant" })`); await shot("admin-edit-360");
      });
    });
  } finally { server.close(); }
  if (failed) { process.stderr.write(failed + " gallery photo checks failed\n"); process.exit(1); }
  process.stdout.write("Gallery photos browser check passed.\n");
})().catch((error) => { process.stderr.write(error.stack + "\n"); process.exit(1); });
