"use strict";
// Phase 2a task 8: the photo section on the admin route editor, in headless Chrome, on the REAL public/admin/routes.html
// with the REAL admin-api.js, admin-image-resize.js, admin-place-uploads.js and admin-routes.js. Every fetch goes over a
// CDP binding to the REAL backend (apps-script/*.gs via routeRequest_; fakes only for Sheets/R2/Lock/Cache, see
// test-media-backend-fake.js) with routes + route_places sheets. Only config.js, admin-auth.js and admin-shell.js are
// replaced by small stubs (signed-in session). Covers: reviewer sees no section and sends nothing; create mode has no
// section; editor uploads, reorders, sets the cover, captions, deletes; a route save while a photo upload is still
// running works (criterion 11); back to the list unmounts; another route re-mounts with its own id; an archived route
// gets delete only; the Q3 note under "URL ภาพปก"; 360 px without sideways scroll.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const sharp = require("sharp");
const { withCdpBrowser } = require("./test-admin-reviews-cdp.js");
const { createBackend } = require("./test-media-backend-fake.js");

const root = path.join(__dirname, "..");
const browser = [process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Google/Chrome/Application/chrome.exe"),
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe"),
  process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Microsoft/Edge/Application/msedge.exe")].find((p) => p && fs.existsSync(p));
assert.ok(browser, "Chrome or Edge is required");
const url = (file) => pathToFileURL(path.join(root, file)).href;

const PLACE = "PLC-dd3b43b8-b698-416f-8494-4b44f1659654";
const ROUTE_A = "ROUTE-fab58d1a735d4691bcbf5bb110a53640", ROUTE_B = "ROUTE-0b1b2b3b4b5b6b7b8b9babbbcbdbebfb", ROUTE_C = "ROUTE-0c1c2c3c4c5c6c7c8c9cacbcccdcecfc";
const TOKENS = { editor: "-".padEnd(42, "E") + "E", reviewer: "-".padEnd(42, "R") + "Q" };
const ADMINS = { [TOKENS.editor]: { admin_id: "ADM-22222222-2222-4222-8222-222222222222", role: "editor" }, [TOKENS.reviewer]: { admin_id: "ADM-33333333-3333-4333-8333-333333333333", role: "reviewer" } };
const ROUTE_FIELDS = ["name_th", "name_en", "slug", "short_description_th", "short_description_en", "description_th", "description_en", "duration", "travel_style",
  "cover_image_url", "map_focus_lat", "map_focus_lng", "is_featured", "sort_order"];
const ROUTE_HEADERS = ["route_id", ...ROUTE_FIELDS, "status", "created_at", "updated_at"];
const STOP_HEADERS = ["route_place_id", "route_id", "place_id", "day_number", "stop_order", "start_time", "end_time", "note_th", "note_en", "status"];
const routeRow = (id, name, status) => ROUTE_HEADERS.map((h) => ({ route_id: id, name_th: name, short_description_th: "สั้น", description_th: "รายละเอียด", is_featured: false,
  status, created_at: "2026-11-28T00:00:00.000Z", updated_at: "2026-11-28T00:00:00.000Z" })[h] ?? "");

async function photo(width, height, color) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${color}"/><rect width="40%" height="20%" fill="#fff"/></svg>`;
  return (await sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toBuffer()).toString("base64");
}

// The real routes.html with absolute file URLs; config/auth/shell replaced; fetch → backend over the CDP binding.
function page(role) {
  const html = fs.readFileSync(path.join(root, "public/admin/routes.html"), "utf8");
  const stubs = `<script>
  const APP_CONFIG = Object.freeze({ API_URL: "https://script.google.com/macros/s/AKfycbzlF57vzvOiISulDbC7P6Y2CDEqhqC3NUZWFrd-I9KIBDEN6hYfpfhVWkmdlS9RxmXP9g/exec", DEFAULT_LANG: "th", MEDIA_ORIGIN: "https://media.example" });
  // Like the real js/config.js: a top-level const only (a global binding, NOT a window property; staging bug 2026-11-29).
  window.TakhunAdminAuth = { readSession: () => ({ token: ${JSON.stringify(TOKENS[role])}, role: ${JSON.stringify(role)} }) };
  window.TakhunAdminShell = { init: async () => {
    document.querySelector("[data-admin-guard]").hidden = true;
    for (const node of document.querySelectorAll("[data-admin-shell], [data-admin-content]")) { node.hidden = false; node.setAttribute("aria-hidden", "false"); }
    document.body.classList.remove("admin-auth-pending"); document.body.classList.add("admin-authenticated");
    return { status: "authenticated", admin: { role: ${JSON.stringify(role)} } };
  } };
  window.confirm = () => true;
  window.pageErrors = []; window.addEventListener("error", (event) => pageErrors.push(String(event.message)));
  window.pending = {}; window.requests = []; window.held = {}; window.holdUpload = false; let next = 0;
  window.fetch = (address, options) => new Promise((resolve) => {
    const body = JSON.parse(options.body); requests.push({ action: body.action, payload: body.payload || {} });
    const id = ++next; pending[id] = { resolve, hold: body.action === "adminUploadRouteImage" && holdUpload };
    window.__backend(JSON.stringify({ id, body: options.body }));
  });
  window.__reply = (id, text) => { const entry = pending[id]; delete pending[id]; const answer = () => entry.resolve({ ok: true, status: 200, text: async () => text }); if (entry.hold) held[id] = answer; else answer(); };
  window.release = () => { for (const id of Object.keys(held)) { held[id](); delete held[id]; } holdUpload = false; };
</script>`;
  let out = html
    .replace(/href="\.\.\/css\/([^"]+)"/g, (_m, file) => `href="${url("public/css/" + file)}"`)
    .replace(/href="\.\.\/favicon\.svg"/, "")
    .replace(/<script src="\.\.\/js\/config\.js" defer><\/script>/, "")
    .replace(/<script src="js\/admin-(?:auth|shell)\.js" defer><\/script>/g, "")
    .replace(/src="js\/([^"]+)"/g, (_m, file) => `src="${url("public/admin/js/" + file)}"`)
    .replace("</head>", stubs + "</head>");
  return out;
}

const prelude = `
  const settle = async () => { for (let i = 0; i < 30; i += 1) await new Promise((r) => setTimeout(r, 20)); };
  const until = async (test, what) => { for (let i = 0; i < 600 && !test(); i += 1) await new Promise((r) => setTimeout(r, 25)); if (!test()) throw new Error("timed out: " + what + " | list status: " + (($("[data-route-list-status]") || {}).textContent || "") + " | editor status: " + (($("[data-route-editor-status]") || {}).textContent || "") + " | requests: " + JSON.stringify(requests.map((r) => r.action)) + " | errors: " + JSON.stringify(window.pageErrors || [])); };
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const shown = (n) => Boolean(n) && !n.hidden && !n.closest("[hidden]") && n.getClientRects().length > 0;
  const section = () => $("[data-route-uploads]");
  const uploadReads = () => requests.filter((r) => r.action === "adminGetRouteUploads");
  const queue = () => $$(".admin-uploads__queue-item", section()).map((n) => n.textContent);
  const thumbs = () => $$(".admin-uploads__item", section()).map((li) => { const img = li.querySelector("img.admin-uploads__thumb"); return img ? img.getAttribute("src") : "none"; });
  const items = () => $$(".admin-uploads__item", section()).map((n) => n.dataset.uploadId);
  async function open(name) {
    await until(() => $$("[data-route-list] article").some((a) => a.querySelector("h3").textContent === name), "list shows " + name);
    const card = $$("[data-route-list] article").find((a) => a.querySelector("h3").textContent === name);
    card.querySelector("button").click();
    await until(() => !$("[data-route-editor-view]").hidden && $("[data-route-identity]").textContent.length > 0, "editor open");
    await settle();
  }
  async function back() { $("[data-route-back]").click(); await until(() => !$("[data-route-list-view]").hidden, "list view"); await settle(); }
  function pick(files) {
    const dt = new DataTransfer();
    for (const [name, b64] of files) { const raw = atob(b64); const u = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i += 1) u[i] = raw.charCodeAt(i); dt.items.add(new File([u], name, { type: "image/jpeg" })); }
    const input = $("input[type=file]", section()); input.files = dt.files; input.dispatchEvent(new Event("change"));
  }
  const roundDone = () => queue().length > 0 && queue().every((t) => !/รอคิว|กำลังย่อรูป|กำลังอัปโหลด/.test(t)) && section().getAttribute("aria-busy") === "false";
`;

const editorScenario = (photos) => `(async () => {
  ${prelude}
  const out = {};
  // Create mode: no section, no photo request.
  await until(() => $$("[data-route-list] article").length === 3, "3 routes listed");
  $("[data-route-create]").click(); await settle();
  out.create = { section: shown(section()), reads: uploadReads().length };
  await back();
  // Route A (draft): the section mounts after the form with route A's id.
  await open("ทดสอบรูปเส้นทาง");
  await until(() => shown($(".admin-uploads__picker", section())), "picker shown");
  const form = $("[data-route-editor]");
  out.mountA = { reads: uploadReads().map((r) => r.payload.route_id), outsideForm: !form.contains(section()), afterForm: Boolean(form.compareDocumentPosition(section()) & Node.DOCUMENT_POSITION_FOLLOWING),
    title: $("h2", section()).textContent, quota: $(".admin-uploads__quota", section()).textContent,
    note: (form.elements.namedItem("cover_image_url").closest("label").querySelector("small") || {}).textContent || "" };
  // Upload two photos (real resize, real server checks).
  const files = ${JSON.stringify(photos)};
  pick([["one.jpg", files.one], ["two.jpg", files.two]]);
  await until(roundDone, "upload round");
  out.upload = { queue: queue(), items: items(), thumbs: thumbs() };
  // Reorder, cover, caption, save.
  const [first, second] = items();
  $("li[data-upload-id='" + first + "'] [data-role=down]", section()).click();
  $("li[data-upload-id='" + first + "'] [data-role=cover]", section()).click();
  const caption = $("li[data-upload-id='" + first + "'] [data-role=caption][data-lang=th]", section());
  caption.value = "จุดชมวิว"; caption.dispatchEvent(new Event("input"));
  out.routeDirtyAfterCaption = { saveDisabled: $("[data-route-save]").disabled };
  $(".admin-uploads__save", section()).click();
  await until(() => $(".admin-uploads__result-text", section()).textContent === "บันทึกลำดับ รูปปก และคำบรรยายแล้ว", "photo save");
  out.save = { items: items(), cover: ($("[data-role=cover]:checked", section()) || {}).value };
  // Criterion 11: the route itself is saved while a photo upload is still running.
  holdUpload = true;
  pick([["three.jpg", files.three]]);
  await until(() => requests.filter((r) => r.action === "adminUploadRouteImage").length === 3, "third upload sent");
  const name = form.elements.namedItem("name_en"); name.value = "Photo test route"; name.dispatchEvent(new Event("input", { bubbles: true }));
  $("[data-route-save]").click();
  await until(() => /^บันทึกแล้ว/.test($("[data-route-editor-status]").textContent), "route saved");
  out.concurrent = { routeStatus: $("[data-route-editor-status]").textContent, queueDuringSave: queue(), updates: requests.filter((r) => r.action === "updateRoute").length };
  release();
  await until(roundDone, "held upload finished");
  out.concurrent.after = { queue: queue(), items: items().length };
  // Delete one photo.
  $("li[data-upload-id='" + second + "'] [data-role=delete]", section()).click();
  await until(() => $(".admin-uploads__result-text", section()).textContent === "ลบรูปแล้ว", "photo delete");
  out.remove = { items: items() };
  // Reopen the same route: no local previews any more, thumbnails come from the media origin.
  await back();
  await open("ทดสอบรูปเส้นทาง");
  await until(() => items().length === 2, "route A reopened");
  out.reopen = { items: items(), thumbs: thumbs() };
  // Back to the list: unmounted. Route B: re-mounted with route B's id.
  await back();
  out.unmounted = { hidden: section().hidden, children: section().children.length };
  const readsBefore = uploadReads().length;
  await open("เส้นทางเผยแพร่");
  await until(() => uploadReads().length > readsBefore && shown($(".admin-uploads__empty", section())), "route B list");
  out.routeB = { reads: uploadReads().slice(readsBefore).map((r) => r.payload.route_id), items: items().length };
  await back();
  // Route C (archived): delete only.
  await open("เส้นทางเก็บถาวร");
  await until(() => shown($(".admin-uploads__notice", section())), "archived notice");
  out.routeC = { notice: $(".admin-uploads__notice", section()).textContent, picker: shown($(".admin-uploads__picker", section())) };
  out.requests = requests.map((r) => r.action);
  return JSON.stringify(out);
})()`;

const reviewerScenario = `(async () => {
  ${prelude}
  await open("ทดสอบรูปเส้นทาง");
  return JSON.stringify({ section: shown(section()), reads: uploadReads().length, identity: $("[data-route-identity]").textContent, requests: requests.map((r) => r.action) });
})()`;

const phoneScenario = `(async () => {
  ${prelude}
  await open("ทดสอบรูปเส้นทาง");
  await until(() => items().length === 2, "2 photos");
  const widest = Math.max(...$$("*", section()).map((n) => n.getBoundingClientRect().right));
  const sizes = $$("button, .admin-uploads__pick", section()).filter(shown).map((b) => Math.round(b.getBoundingClientRect().height));
  return JSON.stringify({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, widest, minButton: Math.min(...sizes) });
})()`;

async function runPage(backend, role, width, scenario) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "takhun-route-uploads-real-"));
  const file = path.join(directory, "routes.html");
  fs.writeFileSync(file, page(role));
  try {
    return JSON.parse(await withCdpBrowser(browser, { timeoutMs: 20000, commandTimeoutMs: 180000 }, async (session) => {
      await session.send("Page.enable");
      await session.send("Runtime.enable");
      await session.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 900 });
      await session.send("Runtime.addBinding", { name: "__backend" });
      session.waitForEvent("Runtime.bindingCalled", (event) => {
        if (event.name !== "__backend") return false;
        const { id, body } = JSON.parse(event.payload);
        const text = backend.handle(body);
        session.send("Runtime.evaluate", { expression: `window.__reply(${id}, ${JSON.stringify(text)})` }).catch(() => {});
        return false;
      }, 600000).catch(() => {});
      const loaded = session.waitForEvent("Page.loadEventFired");
      await session.send("Page.navigate", { url: pathToFileURL(file).href });
      await loaded;
      return session.evaluate(`${scenario}.catch((error) => JSON.stringify({ pageError: String(error && error.stack || error) }))`);
    }));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

(async () => {
  const html = fs.readFileSync(path.join(root, "public/admin/routes.html"), "utf8");
  const order = ["js/admin-api.js", "js/admin-image-resize.js", "js/admin-place-uploads.js", "js/admin-routes.js"].map((src) => html.indexOf(`src="${src}"`));
  assert.ok(order.every((index) => index > 0) && order.every((index, i) => i === 0 || index > order[i - 1]), "routes.html loads the photo scripts before admin-routes.js");
  assert.match(html, /href="\.\.\/css\/admin-places\.css"/, "routes.html loads the photo section styles");

  const backend = createBackend({ placeId: PLACE, admins: ADMINS, extraSheets: {
    routes: { rows: [ROUTE_HEADERS, routeRow(ROUTE_A, "ทดสอบรูปเส้นทาง", "draft"), routeRow(ROUTE_B, "เส้นทางเผยแพร่", "published"), routeRow(ROUTE_C, "เส้นทางเก็บถาวร", "archived")],
      formats: { is_featured: "0", map_focus_lat: "0.###############", map_focus_lng: "0.###############", sort_order: "0" } },
    route_places: [STOP_HEADERS]
  } });
  const photos = { one: await photo(2400, 1600, "#1565c0"), two: await photo(1600, 1200, "#2e7d32"), three: await photo(2000, 1300, "#6a1b9a") };

  const reviewer = await runPage(backend, "reviewer", 1280, reviewerScenario);
  assert.equal(reviewer.pageError, undefined, reviewer.pageError);
  assert.deepEqual([reviewer.section, reviewer.reads], [false, 0], "reviewer: no photo section, no photo request: " + JSON.stringify(reviewer));
  assert.ok(reviewer.requests.every((action) => !/Upload/.test(action)), JSON.stringify(reviewer.requests));

  const out = await runPage(backend, "editor", 1280, editorScenario(photos));
  assert.equal(out.pageError, undefined, out.pageError);
  assert.deepEqual(out.create, { section: false, reads: 0 }, "create mode: no section, nothing sent");
  assert.deepEqual(out.mountA.reads, [ROUTE_A]);
  assert.deepEqual([out.mountA.outsideForm, out.mountA.afterForm], [true, true], "section after and outside the route form");
  assert.equal(out.mountA.title, "รูปภาพที่อัปโหลด");
  assert.match(out.mountA.quota, /เพิ่มได้อีก 20 รูป · วันนี้อัปโหลดได้อีก 100 รูป/);
  assert.match(out.mountA.note, /รูปภาพที่อัปโหลด/, "Q3: the cover URL field points to the uploaded photos section");

  assert.deepEqual(out.upload.queue, ["one.jpgอัปโหลดแล้ว", "two.jpgอัปโหลดแล้ว"]);
  assert.equal(out.upload.items.length, 2);
  assert.ok(out.upload.thumbs.length === 2 && out.upload.thumbs.every((src) => /^blob:/.test(src)), "new photos previewed from the local file: " + JSON.stringify(out.upload.thumbs));
  const prefix = "https://media.example/uploads/routes/" + ROUTE_A.toLowerCase() + "/";
  assert.ok(out.reopen.thumbs.length === 2 && out.reopen.thumbs.every((src) => src.startsWith(prefix) && /^[a-f0-9]{32}-800.(?:webp|jpg)$/.test(src.slice(prefix.length))), "reopened route: thumbnails from the media origin (staging bug 2026-11-29): " + JSON.stringify(out.reopen.thumbs));
  assert.equal(out.routeDirtyAfterCaption.saveDisabled, false, "typing a caption does not lock the route form");
  assert.deepEqual(out.save.items, [out.upload.items[1], out.upload.items[0]]);
  assert.equal(out.save.cover, out.upload.items[0]);

  assert.match(out.concurrent.routeStatus, /^บันทึกแล้ว/, "criterion 11: route saved while a photo upload runs");
  assert.equal(out.concurrent.updates, 1);
  assert.ok(out.concurrent.queueDuringSave.some((t) => t.startsWith("three.jpgกำลังอัปโหลด")), JSON.stringify(out.concurrent.queueDuringSave));
  assert.deepEqual(out.concurrent.after, { queue: ["three.jpgอัปโหลดแล้ว"], items: 3 }, "the photo section kept its state through the route save");
  assert.deepEqual(out.remove.items.length, 2);
  assert.deepEqual(out.unmounted, { hidden: true, children: 0 }, "back to the list unmounts the section");
  assert.deepEqual(out.routeB, { reads: [ROUTE_B], items: 0 }, "another route re-mounts with its own id");
  assert.match(out.routeC.notice, /เส้นทางนี้เก็บถาวรหรือถูกลบแล้ว/);
  assert.equal(out.routeC.picker, false, "archived route: no upload (delete-only is checked in test-admin-uploads-f32.js)");

  const rows = backend.table("media_uploads");
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.entity_type === "route" && r.entity_id === ROUTE_A && r.key_large.startsWith("uploads/routes/" + ROUTE_A.toLowerCase() + "/")), "route rows, route keys");
  assert.deepEqual(rows.map((r) => r.status), ["active", "deleted", "active"]);
  const saved = rows.find((r) => r.upload_id === out.upload.items[0]);
  assert.deepEqual([saved.is_cover, saved.caption_th], ["true", "จุดชมวิว"]);
  assert.deepEqual(backend.table("activity_logs").filter((r) => r.entity_type === "route" && r.action.startsWith("MEDIA_")).map((r) => r.action),
    ["MEDIA_UPLOAD", "MEDIA_UPLOAD", "MEDIA_REORDER", "MEDIA_SET_COVER", "MEDIA_CAPTION", "MEDIA_UPLOAD", "MEDIA_DELETE"]);
  assert.equal(backend.table("routes").find((r) => r.route_id === ROUTE_A).name_en, "Photo test route");
  assert.equal(backend.objects.size, 4, "2 active photos × 2 files");
  assert.equal(out.requests.filter((a) => a === "adminUploadRouteImage").length, 3, "never resent");

  const phone = await runPage(backend, "editor", 360, phoneScenario);
  assert.equal(phone.pageError, undefined, phone.pageError);
  assert.ok(phone.scrollWidth <= phone.clientWidth && phone.widest <= phone.clientWidth + 1, "360 px: no sideways scroll " + JSON.stringify(phone));
  assert.ok(phone.minButton >= 44, "touch-size buttons " + JSON.stringify(phone));
  console.log("Admin route uploads real-path browser check passed (real routes.html + admin-api.js + resize + backend; 1280 and 360 px).");
})().catch((error) => { console.error(error.stack || error); process.exitCode = 1; });
