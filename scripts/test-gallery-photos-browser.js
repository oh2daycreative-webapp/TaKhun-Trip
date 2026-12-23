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
const pub = () => JSON.parse(backend.handleGet({ action: "getGalleryUploads" })).data.covers;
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
    assert.equal(call("editor", "adminUploadGalleryImage", { media_id: id, ...files }).error.message, "ไม่พบรายการแกลเลอรีหรือรูปนี้");
    assert.equal(backend.objects.size, 0);
    const made = call("editor", "createGalleryItem", { media_id: id, ...fields }); assert.equal(made.data.status, "draft");
    assert.equal(call("editor", "updateGalleryItem", { media_id: id, expected_revision: made.data.revision, status: "published" }).ok, false);
    assert.equal(call("editor", "adminUploadGalleryImage", { media_id: id, ...files }).ok, true);
    assert.deepEqual(pub(), {}, "a draft is not public");
    assert.equal(call("editor", "updateGalleryItem", { media_id: id, expected_revision: made.data.revision, status: "published" }).ok, true);
    assert.match(pub()[id].key_large, new RegExp(`^uploads/gallery/${id}/[a-f0-9]{32}-1600\\.webp$`));
    assert.equal(call("editor", "adminReorderGallery", { expected: [id, "GAL-001"], order: ["GAL-001", id] }).error.code, "CONFLICT");
    assert.equal(call("editor", "adminReorderGallery", { expected: ["GAL-001", id], order: ["GAL-001"] }).error.code, "VALIDATION_ERROR");
    assert.deepEqual(items().map((r) => r.sort_order), ["", "", ""]);
    const list = call("reviewer", "adminGetGalleryUploads", {}).data;
    assert.deepEqual([list.can_write, list.daily_left, list.items.length, list.published.map((p) => p.media_id)], [false, 99, 1, ["GAL-001", id]]);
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
      const ADD = "[data-gallery-add-view]", PANEL = "[data-gallery-photo]";
      const idle = `document.querySelector("${ADD}").getAttribute("aria-busy") === "false"`;
      const rows = (n) => until(`document.querySelectorAll(".admin-gallery__new").length === ${n} && ${idle}`);
      const titles = (names) => run(`${JSON.stringify(names)}.forEach((t, i) => { const f = document.querySelectorAll("${ADD} [data-role=title]")[i]; if (!f.disabled) { f.value = t; f.dispatchEvent(new Event("input")); } })`);
      const states = () => run(`[...document.querySelectorAll(".admin-gallery__new-state")].map((n) => n.textContent)`);
      const result = (scope) => run(`document.querySelector("${scope} .admin-uploads__result-text").textContent`);
      const listed = () => until(`!document.querySelector("[data-gallery-list-view]").hidden && document.querySelector("[data-gallery-photo-notice] .admin-uploads__result") && !document.querySelector("[data-gallery-photo-notice] .admin-uploads__result").hidden`);
      const edit = async (title) => { await until(`[...document.querySelectorAll(".content-card h3")].some((n) => n.textContent === ${JSON.stringify(title)})`); await run(`[...document.querySelectorAll(".content-card")].find((c) => c.querySelector("h3").textContent === ${JSON.stringify(title)}).querySelector("button").click()`); await until(`!document.querySelector("${PANEL}").hidden && document.querySelector("${PANEL}").getAttribute("aria-busy") === "false"`); };
      const panelIdle = `document.querySelector("${PANEL}").getAttribute("aria-busy") === "false"`;

      await test("admin: pick rules are checked before anything is sent", async () => {
        await admin(); await press("เพิ่มภาพ"); await until(`!document.querySelector("${ADD}").hidden && ${idle}`);
        await pick(ADD, Array(11).fill(["#c62828"])); await until(`document.querySelector("${ADD} .admin-uploads__result-text").textContent.includes("ไม่เกิน 10 รูป")`);
        await pick(ADD, [["#c62828"], ["#2e7d32", 700, 500]]); await rows(1); assert.match(await result(ADD), /1\.jpg: รูปต้องกว้างอย่างน้อย 1000 px/);
        await press("บันทึกและเผยแพร่"); assert.equal(await result(ADD), "กรุณาใส่ชื่อภาพให้ครบทุกรูป");
        await titles(["เช้าที่เขื่อน"]); await press("บันทึกและเผยแพร่"); assert.equal(await result(ADD), "กรุณาเลือกหมวดหมู่");
        assert.equal(log.includes("createGalleryItem"), false);
      });
      await test("admin: 3 photos published in one go with shared category, place and credit", async () => {
        await pick(ADD, [["#1565c0"], ["#6a1b9a", 1200, 1800]]); await rows(3); await titles(["เช้าที่เขื่อน", "ตลาดคลองแสง", "ป้ายงาน"]);
        await until(`[...document.querySelector("[name=new_place]").options].some((o) => o.textContent === "เขื่อนรัชชประภา")`);
        await run(`document.querySelector("[name=new_category]").value = "dam_lake"; document.querySelector("[name=new_place]").value = "BTK-001"; document.querySelector("[name=new_credit]").value = "ทีมงาน"`);
        await settle(); assert.equal(await run(`getComputedStyle(document.querySelector("${ADD} .admin-uploads__pick")).opacity`), "1"); await shot("admin-add"); await press("บันทึกและเผยแพร่"); await listed();
        assert.match(await run(`document.querySelector("[data-gallery-photo-notice]").textContent`), /เผยแพร่แล้ว 3 รูป/);
        for (const title of ["เช้าที่เขื่อน", "ตลาดคลองแสง", "ป้ายงาน"]) { const item = byTitle(title); assert.deepEqual([item.status, item.category, item.related_place_id, item.credit, active(item.media_id).length], ["published", "dam_lake", "BTK-001", "ทีมงาน", 1]); assert.ok(pub()[item.media_id]); }
        await until(`[...document.querySelectorAll(".content-card .admin-gallery__thumb-img")].filter((i) => i.naturalWidth).length >= 3`); await run("scrollTo(0,0)"); await shot("admin-list"); await run("scrollTo(0,400)"); await shot("admin-list-2");
      });
      await test("admin: lost answers never make a second item; a refused photo does not stop the others; retry finishes it", async () => {
        await press("เพิ่มภาพ"); await pick(ADD, [["#ef6c00"], ["#00838f"]]); await rows(2); await titles(["ผลไม้", "ล่องเรือ"]);
        await run(`document.querySelector("[name=new_category]").value = "food_fruit"`);
        lose.push("createGalleryItem", "adminUploadGalleryImage"); refuse.push(); const before = items().length;
        await press("บันทึกฉบับร่าง"); await listed(); assert.equal(items().length, before + 2); assert.equal(active(byTitle("ผลไม้").media_id).length, 1); assert.equal(byTitle("ผลไม้").status, "draft");
        await press("เพิ่มภาพ"); await pick(ADD, [["#4e342e"], ["#37474f"]]); await rows(2); await titles(["งานบุญ", "เด็กๆ"]);
        await run(`document.querySelector("[name=new_category]").value = "activity_tradition"`);
        refuse.push("adminUploadGalleryImage"); lose.push("updateGalleryItem"); await press("บันทึกและเผยแพร่");
        await until(`${idle} && document.querySelector("${ADD} .admin-uploads__result-text").textContent.startsWith("สำเร็จ 1 รูป ไม่สำเร็จ 1 รูป")`);
        assert.deepEqual(await states(), ["✕ เชื่อมต่อที่เก็บรูปไม่สำเร็จ กรุณาลองใหม่", "✓ เผยแพร่แล้ว"]); await shot("admin-add-failed");
        const count = items().length; await press("ลองใหม่ (เผยแพร่)"); await listed(); assert.equal(items().length, count);
        assert.deepEqual([byTitle("งานบุญ").status, byTitle("เด็กๆ").status], ["published", "published"]);
      });
      await test("admin: the old item gets a real photo; changing it removes the old file", async () => {
        await edit("บรรยากาศบ้านตาขุน"); assert.doesNotMatch(await run(`document.querySelector("[data-gallery-editor-view]").innerText`), /GAL-001|ลำดับ|กำลังโหลด|: place/);
        for (const color of ["#33691e", "#bf360c"]) {
          const old = active("GAL-001")[0]; await pick(PANEL, [[color]]); await until(`${panelIdle} && document.querySelector("${PANEL}").textContent.includes("ตัวอย่างรูปใหม่")`);
          await press("ใช้รูปนี้"); await until(`${panelIdle} && document.querySelector("${PANEL}").textContent.includes("เปลี่ยนรูปแล้ว ขึ้นเว็บทันที")`);
          assert.equal(active("GAL-001").length, 1); if (old) { assert.notEqual(active("GAL-001")[0].key_large, old.key_large); assert.equal(backend.objects.has(old.key_large), false); }
        }
        assert.equal(pub()["GAL-001"].key_large, active("GAL-001")[0].key_large);
        assert.equal(await run(`[...document.querySelectorAll("${PANEL} button")].some((b) => b.textContent === "ลบไฟล์รูป")`), false, "a published item keeps its photo");
        await run("scrollTo(0,0)"); await shot("admin-edit");
      });
      await test("admin: a change that stopped half way can be finished", async () => {
        const id = byTitle("ผลไม้").media_id; assert.equal(call("editor", "adminUploadGalleryImage", { media_id: id, ...(await pair("#0d47a1")) }).ok, true);
        assert.equal(call("editor", "adminUploadGalleryImage", { media_id: id, ...(await pair("#0d47a2")) }).error.code, "LIMIT_GALLERY"); const keep = active(id)[1].upload_id;
        await admin(); await edit("ผลไม้"); await until(`document.querySelector("${PANEL}").textContent.includes("เปลี่ยนรูปยังไม่เสร็จ")`); await press("ใช้รูปใหม่และลบรูปเก่า");
        await until(`${panelIdle} && document.querySelector("${PANEL}").textContent.includes("เปลี่ยนรูปแล้ว")`); assert.deepEqual(active(id).map((r) => r.upload_id), [keep]);
      });
      await test("admin: a draft photo file can be removed, and an item without a photo cannot be published", async () => {
        await press("ลบไฟล์รูป"); await until(`${panelIdle} && document.querySelector("${PANEL}").textContent.includes("ลบไฟล์รูปแล้ว")`); assert.equal(active(byTitle("ผลไม้").media_id).length, 0);
        await press("เผยแพร่"); await until(`document.querySelector("[data-gallery-editor-status]").textContent === "ยังไม่มีรูป กรุณาเลือกรูปก่อนเผยแพร่"`); assert.equal(byTitle("ผลไม้").status, "draft");
      });
      await test("admin: saving the text keeps a picked photo; the place shows its name", async () => {
        await admin(); await edit("ล่องเรือ"); await pick(PANEL, [["#880e4f"]]); await until(`${panelIdle} && document.querySelector("${PANEL}").textContent.includes("ตัวอย่างรูปใหม่")`);
        await run(`(() => { const f = document.querySelector("[data-gallery-form]").elements.title_en; f.value = "Boat"; f.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector("[data-gallery-form]").requestSubmit(); })()`);
        await until(`document.querySelector("[data-gallery-editor-status]").textContent === "บันทึกและโหลดข้อมูลล่าสุดแล้ว"`); assert.equal(byTitle("ล่องเรือ").title_en, "Boat");
        assert.ok(await run(`document.querySelector("${PANEL}").textContent.includes("ตัวอย่างรูปใหม่")`));
        await admin(); await edit("เช้าที่เขื่อน"); await until(`document.querySelector("[data-gallery-place-current]").textContent === "เขื่อนรัชชประภา"`);
      });
      await test("admin: order is saved with buttons and shown on the site; a parallel change is reported, not overwritten", async () => {
        await admin(); await until(`!document.querySelector("[data-gallery-order]").hidden`); await press("จัดลำดับ"); const ids = () => run(`[...document.querySelectorAll(".admin-gallery__order-item")].map((n) => n.dataset.mediaId)`);
        const before = await ids(), last = before[before.length - 1]; await until(`[...document.querySelectorAll(".admin-gallery__order .admin-gallery__thumb-img")].every((i) => i.naturalWidth)`);
        await run(`document.querySelector('[data-media-id="${last}"] [data-role=top]').click()`); await run(`document.querySelector('[data-media-id="${before[0]}"] [data-role=down]').click()`);
        assert.equal(await run(`document.activeElement.dataset.role`), "down"); const wanted = await ids(); assert.equal(wanted[0], last); await shot("admin-order");
        await press("บันทึกลำดับ"); await listed(); assert.deepEqual(JSON.parse(backend.handleGet({ action: "getGallery" })).data.items.map((i) => i.media_id), wanted);
        await until(`!document.querySelector("[data-gallery-order]").hidden`); await settle(); await press("จัดลำดับ"); const item = byTitle("ป้ายงาน");
        assert.equal(call("editor", "updateGalleryItem", { media_id: item.media_id, expected_revision: call("editor", "adminGetGalleryDetail", { media_id: item.media_id }).data.revision, status: "hidden" }).ok, true);
        await run(`document.querySelector(".admin-gallery__order-item [data-role=down]").click()`); await press("บันทึกลำดับ"); await until(`document.querySelector("[data-gallery-order-view] .admin-uploads__alert")`);
        assert.deepEqual(JSON.parse(backend.handleGet({ action: "getGallery" })).data.items.map((i) => i.media_id), wanted.filter((id) => id !== item.media_id)); assert.equal((await ids()).length, wanted.length - 1);
      });
      await test("reviewer: sees the photos, no buttons", async () => {
        await admin({ role: "reviewer" }); assert.deepEqual(await run(`["[data-gallery-add]","[data-gallery-order]"].map((s) => document.querySelector(s).hidden)`), [true, true]);
        await edit("เช้าที่เขื่อน"); assert.equal(await run(`document.querySelectorAll("${PANEL} button, ${PANEL} input").length`), 0); assert.ok(await run(`document.querySelector("${PANEL} img")`) !== null);
      });
      await test("site: real photos in cards and viewer, no codes, places by name", async () => {
        await open("/gallery.html"); await until(`document.querySelectorAll(".gallery-card").length === 5`); await run(`document.querySelector("[data-gallery-grid]").scrollIntoView({ behavior: "instant" })`);
        await until(`document.querySelectorAll(".gallery-card [data-media-runtime=uploaded]").length >= 3`); await settle(); await shot("site");
        const text = await run(`document.querySelector("main").innerText`); assert.doesNotMatch(text, /gallery\.categories|BTK-001|ไม่ใช้สื่อภายนอก/);
        await until(`[...document.querySelector("[data-gallery-filter=related_place_id]").options].map((o) => o.textContent).join() === "ทุกสถานที่,เขื่อนรัชชประภา"`);
        await run(`document.querySelector(".gallery-card__actions button").click()`); await until(`document.querySelector("[data-gallery-viewer-media] [data-media-runtime=uploaded]")`); await settle(); await shot("site-viewer");
        await run(`document.querySelector("[data-gallery-viewer-close]").click(); (() => { const s = document.querySelector("[data-gallery-filter=related_place_id]"); s.value = "BTK-001"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`); await until(`document.querySelectorAll(".gallery-card").length === 2`);
        await open("/gallery.html?related_place_id=BTK-001"); await until(`document.querySelectorAll(".gallery-card").length === 2 && document.querySelector("[data-gallery-filter=related_place_id]").selectedOptions[0].textContent === "เขื่อนรัชชประภา"`);
      });
      await test("site: the uploads call fails: the page still works with placeholders", async () => {
        uploadsDown = true; await open("/gallery.html?x=1"); await until(`document.querySelectorAll(".gallery-card").length === 5`); await settle(); uploadsDown = false;
        assert.equal(await run(`document.querySelectorAll(".gallery-card [data-media-runtime=placeholder]").length`), 5);
      });
      await test("360 px: no sideways scrolling", async () => {
        const fits = async () => assert.ok(await run("document.documentElement.scrollWidth <= innerWidth"), String(await run("document.documentElement.scrollWidth")));
        await open("/gallery.html?y=1", { width: 360 }); await until(`document.querySelector(".gallery-card [data-media-runtime]")`); await fits();
        await admin({ width: 360 }); await fits(); await shot("admin-list-360"); await press("เพิ่มภาพ"); await until(`!document.querySelector("${ADD}").hidden && ${idle}`); await pick(ADD, [["#c62828"]]); await rows(1); await fits(); await shot("admin-add-360");
        await run(`document.querySelector(".admin-gallery__new").scrollIntoView({ behavior: "instant" })`); await shot("admin-add-row-360");
        await admin({ width: 360 }); await until(`!document.querySelector("[data-gallery-order]").hidden`); await press("จัดลำดับ"); await fits(); await shot("admin-order-360");
      });
    });
  } finally { server.close(); }
  if (failed) { process.stderr.write(failed + " gallery photo checks failed\n"); process.exit(1); }
  process.stdout.write("Gallery photos browser check passed.\n");
})().catch((error) => { process.stderr.write(error.stack + "\n"); process.exit(1); });
