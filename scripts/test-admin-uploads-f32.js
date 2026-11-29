"use strict";
// public/admin/js/admin-place-uploads.js, phase 2a task 7, in real headless Chrome/Edge (CDP helper):
// F-32: after "ไม่แน่ใจผล" the list reloads at once (as before). If it does not yet show the intended result, the
// component checks again after 5 s and 20 s (scheduler injected, fired by hand here), with writes disabled and the note
// "กำลังตรวจผลอีกครั้ง กรุณารอสักครู่"; a check that sees the result says "ตรวจแล้ว: …สำเร็จ"; after 20 s without it,
// "ยังไม่เห็นผล · รอประมาณ 1 นาที…" with a reload button. Nothing is ever sent again. Leaving the section cancels.
// The status box itself keeps saying "ไม่แน่ใจผล" (place UI tests unchanged).
// Also the route adapter (TakhunAdminRouteUploads.init): route_id payloads, route API methods, route wording.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { withCdpBrowser } = require("./test-admin-reviews-cdp.js");

const root = path.join(__dirname, "..");
const browsers = [
  process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Google/Chrome/Application/chrome.exe"),
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe"),
  process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Microsoft/Edge/Application/msedge.exe")
];
const browser = browsers.find((candidate) => candidate && fs.existsSync(candidate));
assert.ok(browser, "Chrome or Edge is required for the F-32 check");
const url = (file) => pathToFileURL(path.join(root, file)).href;

const harness = `
const PLACE = "PLC-dd3b43b8-b698-416f-8494-4b44f1659654", ROUTE = "ROUTE-fab58d1a735d4691bcbf5bb110a53640";
const hex = (n) => n.toString(16).padStart(32, "0");
function item(kind, owner, n, extra) {
  const prefix = "uploads/" + (kind === "route" ? "routes/" : "places/") + owner.toLowerCase() + "/";
  return Object.assign({ upload_id: "UPL-" + n, [kind === "route" ? "route_id" : "place_id"]: owner, sort_order: n, is_cover: false, format: "webp", key_large: prefix + hex(n) + "-1600.webp", key_small: prefix + hex(n) + "-800.webp",
    width_large: 1600, height_large: 1067, width_small: 800, height_small: 533, caption_th: "", caption_en: "", created_at: "2026-11-29T01:00:00.000Z" }, extra || {});
}
let server, timers;
// The server applies an uncertain write only when the test says so (finish()), like Apps Script finishing late.
function reset(kind) {
  const owner = kind === "route" ? ROUTE : PLACE;
  server = { kind, owner, items: [item(kind, owner, 1), item(kind, owner, 2, { is_cover: true })], calls: [], payloads: [], late: null, plan: [], seq: 10 };
  timers = [];
}
const finish = () => { if (server.late) { server.late(); server.late = null; } };
const count = (name) => server.calls.filter((c) => c === name).length;
const fail = (code) => Object.assign(new Error("x"), { code });
function list() { server.calls.push("list"); return Promise.resolve({ enabled: true, can_write: true, limits: { [server.kind === "route" ? "per_route" : "per_place"]: 20, daily_left: 50, max_bytes_large: 2097152, max_bytes_small: 614400 }, items: server.items.map((i) => Object.assign({}, i)), delete_pending: 0 }); }
function upload(token, p) {
  server.calls.push("upload"); server.payloads.push(p);
  const plan = server.plan.shift() || "ok";
  const make = () => { server.seq += 1; const created = item(server.kind, server.owner, server.seq, { sort_order: server.items.length + 1 }); server.items.push(created); return created; };
  if (plan === "late") { server.late = make; return Promise.reject(fail("TIMEOUT")); }
  if (typeof plan === "object") return Promise.reject(fail(plan.code));
  return Promise.resolve({ item: make(), duplicate: false, audit_status: "recorded", files_verified: true });
}
function remove(token, p) {
  server.calls.push("delete"); server.payloads.push(p);
  const plan = server.plan.shift() || "ok";
  const apply = () => { server.items = server.items.filter((i) => i.upload_id !== p.upload_id); };
  if (plan === "late") { server.late = apply; return Promise.reject(fail("TIMEOUT")); }
  apply(); return Promise.resolve({ deleted: true, file_deleted: true, audit_status: "recorded" });
}
function save(token, p) {
  server.calls.push("save"); server.payloads.push(p);
  const plan = server.plan.shift() || "ok";
  const apply = () => { server.items = p.order.map((id, index) => Object.assign({}, server.items.find((i) => i.upload_id === id), { sort_order: index + 1, is_cover: id === p.cover_id, caption_th: p.captions[id].th, caption_en: p.captions[id].en })); };
  if (plan === "late") { server.late = apply; return Promise.reject(fail("OUTCOME_UNKNOWN")); }
  apply(); return Promise.resolve({ items: server.items.map((i) => Object.assign({}, i)), changed: ["MEDIA_REORDER"], audit_status: "recorded" });
}
window.placeApi = { getPlaceUploads: list, uploadPlaceImage: upload, deletePlaceUpload: remove, savePlaceUploads: save, retryPlaceUploadDeletes: () => Promise.resolve({ retried: 0, still_pending: 0 }) };
window.routeApi = { getRouteUploads: list, uploadRouteImage: upload, deleteRouteUpload: remove, saveRouteUploads: save, retryRouteUploadDeletes: () => Promise.resolve({ retried: 0, still_pending: 0 }) };
const resize = { MESSAGES: { DECODE: "เปิดรูปนี้ไม่ได้" }, toBase64: () => "UklGRg==",
  prepare: async () => ({ format: "webp", large: { bytes: new Uint8Array([82, 73, 70, 70]), width: 1600, height: 1067 }, small: { bytes: new Uint8Array([82, 73, 70, 70]), width: 800, height: 533 } }) };
const schedule = (fn, ms) => { const timer = { fn, ms, cancelled: false }; timers.push(timer); return () => { timer.cancelled = true; }; };
const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() { for (let i = 0; i < 30; i += 1) await tick(); }
// Fires the next scheduled check even if it was cancelled: the component itself must also ignore a stale check.
async function fire() { const timer = timers.shift(); if (!timer) return null; timer.fn(); await settle(); return timer.ms; }
async function mount(kind, extra) {
  reset(kind);
  const host = document.getElementById("host");
  host.innerHTML = '<section hidden></section>';
  const base = { root: host.firstChild, resize, token: "T".repeat(43), archived: false, mediaOrigin: "https://media.example", confirm: () => true, schedule };
  const c = kind === "route"
    ? await window.TakhunAdminRouteUploads.init(Object.assign(base, { api: window.routeApi, routeId: ROUTE }, extra || {}))
    : await window.TakhunAdminPlaceUploads.init(Object.assign(base, { api: window.placeApi, placeId: PLACE }, extra || {}));
  return { r: host.firstChild, c };
}
const $ = (r, s) => r.querySelector(s);
const shown = (n) => Boolean(n) && !n.hidden && !n.closest("[hidden]");
function pickFiles(r, names) {
  const input = $(r, "input[type=file]"); const dt = new DataTransfer();
  names.forEach((n) => dt.items.add(new File([new Uint8Array([1, 2, 3])], n, { type: "image/jpeg" })));
  input.files = dt.files; input.dispatchEvent(new Event("change", { bubbles: true }));
}
const recheck = (r) => { const node = $(r, ".admin-uploads__recheck"); return shown(node) ? $(node, ".admin-uploads__recheck-text").textContent : ""; };
const reloadShown = (r) => shown($(r, ".admin-uploads__recheck-reload"));
const statusText = (r) => $(r, ".admin-uploads__result-text").textContent;
function locks(r) {
  return { pick: $(r, "input[type=file]").disabled, del: Array.from(r.querySelectorAll("[data-role=delete]")).every((b) => b.disabled), cover: Array.from(r.querySelectorAll("[data-role=cover]")).every((b) => b.disabled) };
}
// Starts one uncertain action of the given type; the server applies it late (or never).
async function uncertain(kind, action) {
  const m = await mount(kind);
  server.plan = ["late"];
  if (action === "delete") { $(m.r, "li[data-upload-id='UPL-1'] [data-role=delete]").click(); }
  else if (action === "upload") { pickFiles(m.r, ["a.jpg"]); }
  else { $(m.r, "li[data-upload-id='UPL-1'] [data-role=down]").click(); $(m.r, ".admin-uploads__save").click(); }
  await settle(); await settle();
  return m;
}
const writes = () => count("delete") + count("upload") + count("save");
`;

const scenarios = `
window.__run = async () => {
  const out = {};
  for (const kind of ["place", "route"]) {
    for (const action of ["delete", "upload", "save"]) {
      const key = kind + "_" + action;
      // a) the server finishes before the immediate reload: confirmed at once, no further check scheduled
      {
        const m = await mount(kind);
        server.plan = ["late"];
        const original = server.kind === "route" ? window.routeApi : window.placeApi;
        const listName = kind === "route" ? "getRouteUploads" : "getPlaceUploads";
        const realList = original[listName];
        original[listName] = (...args) => { finish(); return realList(...args); };
        if (action === "delete") $(m.r, "li[data-upload-id='UPL-1'] [data-role=delete]").click();
        else if (action === "upload") pickFiles(m.r, ["a.jpg"]);
        else { $(m.r, "li[data-upload-id='UPL-1'] [data-role=down]").click(); $(m.r, ".admin-uploads__save").click(); }
        await settle(); await settle();
        original[listName] = realList;
        out[key + "_immediate"] = { status: statusText(m.r), recheck: recheck(m.r), timers: timers.length, lists: count("list"), writes: writes(), busy: m.c.snapshot().busy };
      }
      // b) the server finishes at 3 s: the 5 s check sees it
      {
        const m = await uncertain(kind, action);
        const during = { status: statusText(m.r), recheck: recheck(m.r), locks: locks(m.r), lists: count("list"), delays: timers.map((t) => t.ms), busy: m.c.snapshot().busy };
        finish();
        const fired = await fire();
        out[key + "_at5"] = { during, fired, after: { recheck: recheck(m.r), locks: locks(m.r), lists: count("list"), timers: timers.length, writes: writes(), status: statusText(m.r), order: m.c.snapshot().order } };
      }
      // c) the server finishes at 15 s: the 5 s check does not see it, the 20 s check does
      {
        const m = await uncertain(kind, action);
        const first = await fire();
        const mid = { recheck: recheck(m.r), locks: locks(m.r), delays: timers.map((t) => t.ms) };
        finish();
        const second = await fire();
        out[key + "_at20"] = { first, mid, second, after: { recheck: recheck(m.r), locks: locks(m.r), lists: count("list"), timers: timers.length, writes: writes() } };
      }
      // d) never finishes: "รอประมาณ 1 นาที" + reload button; the reload button reloads and clears the note
      {
        const m = await uncertain(kind, action);
        await fire(); await fire();
        const end = { recheck: recheck(m.r), reload: reloadShown(m.r), locks: locks(m.r), lists: count("list"), timers: timers.length, writes: writes() };
        $(m.r, ".admin-uploads__recheck-reload").click(); await settle();
        end.afterReload = { recheck: recheck(m.r), lists: count("list"), writes: writes(), status: statusText(m.r) };
        out[key + "_never"] = end;
      }
    }
  }
  // e) leaving cancels: destroy() and a detached section both stop pending checks (no further list call)
  {
    let m = await uncertain("place", "delete");
    m.c.destroy();
    const listsBefore = count("list");
    await fire(); await fire();
    out.destroyed = { lists: count("list") - listsBefore, writes: writes() };
    m = await uncertain("route", "delete");
    const stale = timers.slice(); const staleServer = server;
    document.getElementById("host").innerHTML = "";
    timers = stale; server = staleServer;
    const before = count("list");
    await fire(); await fire();
    out.detached = { lists: count("list") - before };
    const leaving = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(leaving);
    out.detached.leaveAsked = leaving.defaultPrevented;
  }
  // f) a new action is impossible while checking; once the checks end, normal work resumes
  {
    const m = await uncertain("route", "delete");
    $(m.r, "li[data-upload-id='UPL-2'] [data-role=delete]").click(); await settle();
    const blocked = writes();
    await m.c.remove("UPL-2"); await settle();
    out.blocked = { clicks: blocked, api: writes() };
    finish(); await fire();
    await m.c.remove("UPL-2"); await settle();
    out.blocked.afterChecks = { writes: writes(), items: m.c.snapshot().items };
  }
  // g) route adapter: route_id payloads, route wording, route thumbnails, archived/deleted route notice
  {
    let m = await mount("route");
    out.route = { thumb: $(m.r, "li img") && $(m.r, "li img").getAttribute("src"), quota: $(m.r, ".admin-uploads__quota").textContent };
    $(m.r, "li[data-upload-id='UPL-1'] [data-role=delete]").click(); await settle();
    out.route.deletePayload = server.payloads[0];
    pickFiles(m.r, ["a.jpg"]); await settle(); await settle();
    out.route.uploadPayloadKeys = Object.keys(server.payloads[1]);
    out.route.uploadRouteId = server.payloads[1].route_id;
    server.plan = [{ code: "LIMIT_ROUTE" }];
    pickFiles(m.r, ["b.jpg"]); await settle(); await settle();
    out.route.limit = Array.from(m.r.querySelectorAll(".admin-uploads__queue-item")).map((n) => n.textContent);
    server.plan = [{ code: "NOT_FOUND" }];
    pickFiles(m.r, ["c.jpg"]); await settle(); await settle();
    out.route.notFound = Array.from(m.r.querySelectorAll(".admin-uploads__queue-item")).map((n) => n.textContent);
    const many = Array.from({ length: 19 }, (_, i) => item("route", ROUTE, i + 1));
    m = await mount("route"); server.items = many; await m.c.load();
    pickFiles(m.r, ["x.jpg", "y.jpg"]); await settle(); await settle();
    out.route.room = Array.from(m.r.querySelectorAll(".admin-uploads__queue-item")).map((n) => n.textContent);
    m = await mount("route", { archived: true });
    out.route.archived = { notice: $(m.r, ".admin-uploads__notice").textContent, upload: shown($(m.r, ".admin-uploads__picker")), deleteEnabled: !$(m.r, "[data-role=delete]").disabled };
    out.route.messages = window.TakhunAdminRouteUploads.ERROR_MESSAGES;
    out.place = { messages: window.TakhunAdminPlaceUploads.ERROR_MESSAGES };
  }
  return JSON.stringify(out);
};
`;

function page() {
  const css = ["main.css", "components.css", "mobile.css", "admin.css", "admin-places.css"].map((name) => `<link rel="stylesheet" href="${url("public/css/" + name)}">`).join("");
  return `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${css}</head>
<body class="admin-body"><main class="admin-main"><div id="host"></div></main>
<script src="${url("public/admin/js/admin-place-uploads.js")}"></script><script>${harness}${scenarios}</script></body></html>`;
}

async function run() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "takhun-uploads-f32-"));
  const file = path.join(directory, "f32.html");
  fs.writeFileSync(file, page());
  try {
    return JSON.parse(await withCdpBrowser(browser, { timeoutMs: 20000, commandTimeoutMs: 120000 }, async (session) => {
      await session.send("Page.enable");
      await session.send("Runtime.enable");
      await session.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      const loaded = session.waitForEvent("Page.loadEventFired");
      await session.send("Page.navigate", { url: pathToFileURL(file).href });
      await loaded;
      return session.evaluate("window.__run().catch((error) => JSON.stringify({ pageError: String(error && error.stack || error) }))");
    }));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

const CHECKING = "กำลังตรวจผลอีกครั้ง กรุณารอสักครู่";
const SEEN = { delete: "ตรวจแล้ว: ลบรูปสำเร็จ", upload: "ตรวจแล้ว: อัปโหลดรูปสำเร็จ", save: "ตรวจแล้ว: บันทึกลำดับ รูปปก และคำบรรยายสำเร็จ" };
const NOT_SEEN = "ยังไม่เห็นผล · รอประมาณ 1 นาทีแล้วกด 'โหลดรายการล่าสุด' ก่อนลองอีกครั้ง";
const LOCKED = { pick: true, del: true, cover: true };
const FREE = { pick: false, del: false, cover: false };

(async () => {
  const out = await run();
  if (out.pageError) throw new Error("page: " + out.pageError);
  let passed = 0;
  const check = (name, body) => { body(); passed += 1; process.stdout.write(`ok - ${name}\n`); };
  for (const kind of ["place", "route"]) {
    for (const action of ["delete", "upload", "save"]) {
      const key = kind + "_" + action, tag = ` (${kind} ${action})`;
      check("server done before the immediate reload → confirmed at once, no check scheduled" + tag, () => {
        const entry = out[key + "_immediate"];
        assert.deepEqual(entry, { status: "ไม่แน่ใจผล", recheck: SEEN[action], timers: 0, lists: 2, writes: 1, busy: false }, JSON.stringify(entry));
      });
      check("server done at 3 s → the 5 s check sees it; writes locked meanwhile; nothing resent" + tag, () => {
        const entry = out[key + "_at5"];
        assert.deepEqual(entry.during, { status: "ไม่แน่ใจผล", recheck: CHECKING, locks: LOCKED, lists: 2, delays: [5000], busy: false }, JSON.stringify(entry.during));
        assert.equal(entry.fired, 5000);
        assert.deepEqual(entry.after.recheck, SEEN[action]);
        assert.deepEqual([entry.after.lists, entry.after.timers, entry.after.writes], [3, 0, 1]);
        assert.deepEqual(entry.after.locks, FREE);
        assert.equal(entry.after.status, "ไม่แน่ใจผล");
      });
      check("server done at 15 s → the 20 s check sees it" + tag, () => {
        const entry = out[key + "_at20"];
        assert.deepEqual([entry.first, entry.second], [5000, 15000], "checks at 5 s and 20 s");
        assert.deepEqual(entry.mid, { recheck: CHECKING, locks: LOCKED, delays: [15000] });
        assert.deepEqual(entry.after, { recheck: SEEN[action], locks: FREE, lists: 4, timers: 0, writes: 1 });
      });
      check("never done → 'รอประมาณ 1 นาที' + reload button; never resent; reload clears the note" + tag, () => {
        const entry = out[key + "_never"];
        assert.deepEqual({ recheck: entry.recheck, reload: entry.reload, locks: entry.locks, lists: entry.lists, timers: entry.timers, writes: entry.writes },
          { recheck: NOT_SEEN, reload: true, locks: FREE, lists: 4, timers: 0, writes: 1 });
        assert.deepEqual(entry.afterReload, { recheck: "", lists: 5, writes: 1, status: "โหลดรายการล่าสุดแล้ว" });
      });
    }
  }
  check("leaving cancels: destroy() and a detached section send no further list call; leaving is never blocked by a check", () => {
    assert.deepEqual(out.destroyed, { lists: 0, writes: 1 });
    assert.deepEqual(out.detached, { lists: 0, leaveAsked: false });
  });
  check("no new write while checking (clicks and controller calls ignored); work resumes after the checks", () => {
    assert.deepEqual(out.blocked, { clicks: 1, api: 1, afterChecks: { writes: 2, items: [] } });
  });
  check("route adapter: route_id payloads, route thumbnails, route wording, archived/deleted notice", () => {
    const r = out.route;
    assert.equal(r.thumb, "https://media.example/uploads/routes/route-fab58d1a735d4691bcbf5bb110a53640/" + "1".padStart(32, "0") + "-800.webp");
    assert.match(r.quota, /เพิ่มได้อีก 18 รูป · วันนี้อัปโหลดได้อีก 50 รูป/);
    assert.deepEqual(r.deletePayload, { route_id: "ROUTE-fab58d1a735d4691bcbf5bb110a53640", upload_id: "UPL-1", expected_ids: ["UPL-1", "UPL-2"] });
    assert.deepEqual(r.uploadPayloadKeys, ["route_id", "format", "large_b64", "small_b64"]);
    assert.equal(r.uploadRouteId, "ROUTE-fab58d1a735d4691bcbf5bb110a53640");
    assert.deepEqual(r.limit, ["b.jpgไม่สำเร็จ: เส้นทางนี้มีรูปครบ 20 รูปแล้ว ลบรูปเดิมก่อนจึงจะเพิ่มได้"]);
    assert.deepEqual(r.notFound, ["c.jpgไม่สำเร็จ: ไม่พบเส้นทางหรือรูปนี้ กรุณาโหลดรายการใหม่"]);
    assert.deepEqual(r.room, ["x.jpgอัปโหลดแล้ว", "y.jpgไม่สำเร็จ: เกินจำนวนสูงสุด 20 รูปต่อเส้นทาง"]);
    assert.match(r.archived.notice, /เส้นทางนี้เก็บถาวรหรือถูกลบแล้ว/);
    assert.deepEqual([r.archived.upload, r.archived.deleteEnabled], [false, true], "closed route: no upload, delete still works");
    assert.equal(r.messages.LIMIT_ROUTE, "เส้นทางนี้มีรูปครบ 20 รูปแล้ว ลบรูปเดิมก่อนจึงจะเพิ่มได้");
    assert.equal(r.messages.LIMIT_PLACE, undefined);
    assert.equal(r.messages.FORBIDDEN, "คุณไม่มีสิทธิ์จัดการรูปของเส้นทางนี้");
    assert.equal(out.place.messages.LIMIT_PLACE, "สถานที่นี้มีรูปครบ 20 รูปแล้ว ลบรูปเดิมก่อนจึงจะเพิ่มได้", "place messages unchanged");
    assert.equal(out.place.messages.NOT_FOUND, "ไม่พบสถานที่หรือรูปนี้ กรุณาโหลดรายการใหม่");
  });
  process.stdout.write(`${passed} admin uploads F-32 + route adapter checks passed\n`);
})().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1; });
