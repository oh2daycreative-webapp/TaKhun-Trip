"use strict";
// public/admin/js/admin-api.js (phase 2a task 6): the 5 route-upload wrappers. Same rules as the place wrappers:
// requests checked before sending, responses validated strictly with the ROUTE's own key prefix
// (uploads/routes/<lower-case route id>/…) and route_id / per_route fields, upload errors keep their codes
// (LIMIT_ROUTE instead of LIMIT_PLACE), the upload gets the 90 s timeout, and no write is ever sent twice.
// The place wrappers must not accept route-shaped answers (and vice versa).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../public/admin/js/admin-api.js"), "utf8");
const ENDPOINT = "https://api.example/exec";
const TOKEN = "-".padEnd(43, "A");
const ROUTE_ID = "ROUTE-fab58d1a735d4691bcbf5bb110a53640";
const PLACE_ID = "PLC-dd3b43b8-b698-416f-8494-4b44f1659654";
const PREFIX = "uploads/routes/route-fab58d1a735d4691bcbf5bb110a53640/";
const STEM = PREFIX + "a".repeat(32);
let passed = 0;
async function test(name, body) {
  try { await body(); passed += 1; process.stdout.write(`ok - ${name}\n`); }
  catch (error) { process.stderr.write(`not ok - ${name}\n${error.stack}\n`); process.exitCode = 1; }
}

function item(overrides = {}) {
  return Object.assign({
    upload_id: "UPL-bee619e1-0000-4000-8000-000000000001", route_id: ROUTE_ID, sort_order: 1, is_cover: false, format: "webp",
    key_large: STEM + "-1600.webp", key_small: STEM + "-800.webp", width_large: 1600, height_large: 1000, width_small: 800, height_small: 500,
    caption_th: "เส้นทาง", caption_en: "Route", created_at: "2026-11-28T05:00:00.000Z"
  }, overrides);
}
const listData = (overrides = {}) => Object.assign({ enabled: true, can_write: true, limits: { per_route: 20, daily_left: 97, max_bytes_large: 2097152, max_bytes_small: 614400 }, items: [item()], delete_pending: 0 }, overrides);
const ok = (data) => ({ ok: true, data });
const fail = (code, extra = {}) => ({ ok: false, error: Object.assign({ code, message: "ข้อความ" }, extra) });

function load(respond) {
  const calls = [], timers = [];
  const context = {
    URL, location: { href: "https://site.example/admin/routes.html" },
    AbortController: class { constructor() { this.signal = { aborted: false, addEventListener() {} }; this.abort = () => { this.signal.aborted = true; }; } },
    setTimeout(callback, delay) { timers.push(delay); return timers.length; },
    clearTimeout() {},
    fetch: async (url, options) => { const body = JSON.parse(options.body); calls.push(body); const result = respond(body, calls.length); if (result instanceof Error) throw result; return { ok: true, status: 200, text: async () => JSON.stringify(result) }; },
    console: { log() {}, info() {}, warn() {}, error() {} }
  };
  context.APP_CONFIG = Object.freeze({ API_URL: ENDPOINT, DEFAULT_LANG: "th" });
  context.window = context;
  vm.createContext(context);
  vm.runInContext(source, context, { filename: "admin-api.js" });
  return { api: context.TakhunAdminApi, calls, timers };
}
async function codeOf(run) { try { await (typeof run === "function" ? run() : run); return "OK"; } catch (error) { return error.code; } }
const plain = (v) => JSON.parse(JSON.stringify(v));

(async () => {
  await test("exports the 5 route wrappers next to the 6 place wrappers", () => {
    const { api } = load(() => ok({}));
    for (const name of ["getRouteUploads", "uploadRouteImage", "deleteRouteUpload", "retryRouteUploadDeletes", "saveRouteUploads",
      "getPlaceUploads", "uploadPlaceImage", "deletePlaceUpload", "retryPlaceUploadDeletes", "savePlaceUploads", "testMediaStorage"]) assert.equal(typeof api[name], "function", name);
  });

  await test("getRouteUploads: exact request, live response shape (no message) accepted, read timeout", async () => {
    const env = load(() => ok(listData()));
    assert.deepEqual(plain(await env.api.getRouteUploads(TOKEN, { route_id: ROUTE_ID })), listData());
    assert.deepEqual(env.calls[0], { action: "adminGetRouteUploads", token: TOKEN, payload: { route_id: ROUTE_ID } });
    assert.notEqual(env.timers[0], 90000, "a read is not an upload");
    const withMessage = load(() => Object.assign(ok(listData({ items: [] })), { message: "success" }));
    assert.equal(plain(await withMessage.api.getRouteUploads(TOKEN, { route_id: ROUTE_ID })).items.length, 0);
    for (const bad of [{ route_id: "bad id" }, { route_id: "" }, { route_id: ROUTE_ID, extra: 1 }, { place_id: PLACE_ID }, null]) {
      assert.equal(await codeOf(() => env.api.getRouteUploads(TOKEN, bad)), "VALIDATION_ERROR", JSON.stringify(bad));
    }
    assert.equal(env.calls.length, 1, "invalid requests are never sent");
  });

  await test("getRouteUploads: items must be this route's (route_id, uploads/routes/<id>/ keys, per_route limit)", async () => {
    const bad = [
      listData({ extra: 1 }),
      listData({ limits: { per_place: 20, daily_left: 97, max_bytes_large: 2097152, max_bytes_small: 614400 } }),
      listData({ items: [item({ key_large: "uploads/places/" + PLACE_ID.toLowerCase() + "/" + "a".repeat(32) + "-1600.webp", key_small: "uploads/places/" + PLACE_ID.toLowerCase() + "/" + "a".repeat(32) + "-800.webp" })] }),
      listData({ items: [item({ key_large: "uploads/routes/route-other/" + "a".repeat(32) + "-1600.webp", key_small: "uploads/routes/route-other/" + "a".repeat(32) + "-800.webp" })] }),
      listData({ items: [item({ key_small: STEM + "-800.jpg" })] }),
      listData({ items: [item({ route_id: "ROUTE-other" })] }),
      listData({ items: [Object.assign(item(), { place_id: ROUTE_ID })] }),
      listData({ items: [(() => { const value = item(); delete value.route_id; value.place_id = ROUTE_ID; return value; })()] }),
      listData({ items: [item({ caption_en: "a".repeat(201) })] }),
      listData({ items: [item(), item()] }),
      listData({ items: Array.from({ length: 21 }, (_, i) => item({ upload_id: "UPL-" + i, key_large: PREFIX + String(i).padStart(32, "0") + "-1600.webp", key_small: PREFIX + String(i).padStart(32, "0") + "-800.webp" })) })
    ];
    for (const data of bad) {
      const env = load(() => ok(data));
      assert.equal(await codeOf(() => env.api.getRouteUploads(TOKEN, { route_id: ROUTE_ID })), "MALFORMED_RESPONSE", JSON.stringify(data).slice(0, 160));
    }
  });

  await test("place wrappers still refuse route-shaped answers (place validation unchanged)", async () => {
    const env = load(() => ok(listData()));
    assert.equal(await codeOf(() => env.api.getPlaceUploads(TOKEN, { place_id: PLACE_ID })), "MALFORMED_RESPONSE");
  });

  await test("uploadRouteImage: exact payload, 90 s timeout, one attempt only, result validated", async () => {
    const payload = { route_id: ROUTE_ID, format: "jpeg", large_b64: "/9j/4A==", small_b64: "/9j/4A==", caption_th: "ปก", caption_en: "Cover" };
    const jpeg = item({ format: "jpeg", key_large: STEM + "-1600.jpg", key_small: STEM + "-800.jpg" });
    const env = load(() => ok({ item: jpeg, duplicate: false, audit_status: "recorded", files_verified: true }));
    const result = plain(await env.api.uploadRouteImage(TOKEN, payload));
    assert.deepEqual(env.calls[0], { action: "adminUploadRouteImage", token: TOKEN, payload });
    assert.deepEqual(env.timers, [90000]);
    assert.deepEqual(result, { item: jpeg, duplicate: false, audit_status: "recorded", files_verified: true });
    const dup = load(() => ok({ item: jpeg, duplicate: true, audit_status: "not_needed" }));
    assert.equal(plain(await dup.api.uploadRouteImage(TOKEN, payload)).duplicate, true);
    const placeItem = load(() => ok({ item: Object.assign({}, jpeg, { route_id: undefined }), duplicate: false, audit_status: "recorded", files_verified: true }));
    assert.equal(await codeOf(() => placeItem.api.uploadRouteImage(TOKEN, payload)), "MALFORMED_RESPONSE");
    const bounce = load(() => fail("UNKNOWN_ACTION"));
    assert.equal(await codeOf(() => bounce.api.uploadRouteImage(TOKEN, payload)), "REDIRECT_BOUNCE");
    assert.equal(bounce.calls.length, 1, "a write is never repeated");
    const network = load(() => new TypeError("Failed to fetch"));
    assert.equal(await codeOf(() => network.api.uploadRouteImage(TOKEN, payload)), "NETWORK_ERROR");
    assert.equal(network.calls.length, 1);
    const unknown = load(() => fail("OUTCOME_UNKNOWN"));
    assert.equal(await codeOf(() => unknown.api.uploadRouteImage(TOKEN, payload)), "OUTCOME_UNKNOWN");
    assert.equal(unknown.calls.length, 1);
  });

  await test("uploadRouteImage: bad payloads are refused before sending", async () => {
    const env = load(() => ok({}));
    const good = { route_id: ROUTE_ID, format: "webp", large_b64: "AAAA", small_b64: "AAAA" };
    for (const bad of [{ ...good, format: "png" }, { ...good, large_b64: "" }, { ...good, small_b64: "not base64!" }, { ...good, extra: 1 },
      { ...good, caption_en: "a".repeat(201) }, { ...good, route_id: "" }, { place_id: PLACE_ID, format: "webp", large_b64: "AAAA", small_b64: "AAAA" }]) {
      assert.equal(await codeOf(() => env.api.uploadRouteImage(TOKEN, bad)), "VALIDATION_ERROR", JSON.stringify(bad).slice(0, 80));
    }
    assert.equal(env.calls.length, 0);
  });

  await test("route upload errors keep their codes (LIMIT_ROUTE included); IMAGE_REJECTED carries its reason", async () => {
    const payload = { route_id: ROUTE_ID, format: "webp", large_b64: "AAAA", small_b64: "AAAA" };
    for (const code of ["UPLOAD_DISABLED", "LIMIT_ROUTE", "LIMIT_DAILY", "STORAGE_ERROR", "BUSY", "OUTCOME_UNKNOWN", "NOT_FOUND", "FORBIDDEN", "CONFLICT"]) {
      const env = load(() => fail(code));
      assert.equal(await codeOf(() => env.api.uploadRouteImage(TOKEN, payload)), code);
    }
    const env = load(() => fail("IMAGE_REJECTED", { reason: "aspect" }));
    const error = await env.api.uploadRouteImage(TOKEN, payload).catch((e) => e);
    assert.deepEqual([error.code, error.reason], ["IMAGE_REJECTED", "aspect"]);
    assert.equal(await codeOf(() => load(() => fail("SOMETHING_NEW")).api.uploadRouteImage(TOKEN, payload)), "SERVER_ERROR");
  });

  await test("deleteRouteUpload / retryRouteUploadDeletes: payloads, results, write timeout, never resent", async () => {
    const env = load((body) => body.action === "adminDeleteRouteUpload" ? ok({ deleted: true, file_deleted: true, audit_status: "recorded" }) : ok({ retried: 0, still_pending: 0 }));
    const ids = [item().upload_id];
    assert.deepEqual(plain(await env.api.deleteRouteUpload(TOKEN, { route_id: ROUTE_ID, upload_id: ids[0], expected_ids: ids })), { deleted: true, file_deleted: true, audit_status: "recorded" });
    assert.deepEqual(env.calls[0], { action: "adminDeleteRouteUpload", token: TOKEN, payload: { route_id: ROUTE_ID, upload_id: ids[0], expected_ids: ids } });
    assert.deepEqual(plain(await env.api.retryRouteUploadDeletes(TOKEN, { route_id: ROUTE_ID })), { retried: 0, still_pending: 0 });
    assert.deepEqual(env.calls[1], { action: "adminRetryRouteUploadDeletes", token: TOKEN, payload: { route_id: ROUTE_ID } });
    assert.equal(await codeOf(() => env.api.deleteRouteUpload(TOKEN, { route_id: ROUTE_ID, upload_id: "x", expected_ids: ids })), "VALIDATION_ERROR");
    assert.equal(await codeOf(() => env.api.deleteRouteUpload(TOKEN, { route_id: ROUTE_ID, upload_id: ids[0], expected_ids: [ids[0], ids[0]] })), "VALIDATION_ERROR");
    assert.equal(env.calls.length, 2);
    const bounce = load(() => fail("UNKNOWN_ACTION"));
    assert.equal(await codeOf(() => bounce.api.deleteRouteUpload(TOKEN, { route_id: ROUTE_ID, upload_id: ids[0], expected_ids: ids })), "REDIRECT_BOUNCE");
    assert.equal(bounce.calls.length, 1, "a delete is never repeated");
  });

  await test("saveRouteUploads: payload rules as for places, result validated with the route prefix", async () => {
    const a = item().upload_id, b = "UPL-b";
    const items = [item({ upload_id: b, sort_order: 1, is_cover: true, format: "jpeg", key_large: PREFIX + "b".repeat(32) + "-1600.jpg", key_small: PREFIX + "b".repeat(32) + "-800.jpg" }), item({ sort_order: 2 })];
    const env = load(() => ok({ items, changed: ["MEDIA_REORDER", "MEDIA_SET_COVER", "MEDIA_CAPTION"], audit_status: "recorded" }));
    const payload = { route_id: ROUTE_ID, expected_ids: [a, b], order: [b, a], cover_id: b, captions: { [a]: { th: "ก", en: "a" } } };
    const result = plain(await env.api.saveRouteUploads(TOKEN, payload));
    assert.deepEqual(env.calls[0], { action: "adminSaveRouteUploads", token: TOKEN, payload });
    assert.deepEqual(result, { items, changed: ["MEDIA_REORDER", "MEDIA_SET_COVER", "MEDIA_CAPTION"], audit_status: "recorded" });
    for (const bad of [{ ...payload, order: [a] }, { ...payload, cover_id: "UPL-c" }, { ...payload, captions: { [a]: { th: "ก".repeat(201), en: "" } } }, { ...payload, route_id: "bad id" }]) {
      assert.equal(await codeOf(() => env.api.saveRouteUploads(TOKEN, bad)), "VALIDATION_ERROR");
    }
    assert.equal(env.calls.length, 1);
    const placeKeys = load(() => ok({ items: [item({ key_large: "uploads/places/x/" + "a".repeat(32) + "-1600.webp", key_small: "uploads/places/x/" + "a".repeat(32) + "-800.webp" })], changed: [], audit_status: "not_needed" }));
    assert.equal(await codeOf(() => placeKeys.api.saveRouteUploads(TOKEN, { ...payload, expected_ids: [a], order: [a], cover_id: null, captions: {} })), "MALFORMED_RESPONSE");
  });

  if (!process.exitCode) process.stdout.write(`${passed} admin route uploads API tests passed\n`);
})();
