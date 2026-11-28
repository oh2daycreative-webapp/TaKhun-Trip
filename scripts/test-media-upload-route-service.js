"use strict";
// Phase 2a task 3 (spec v6.0 D31): route photo admin actions adminGetRouteUploads_, adminUploadRouteImage_,
// adminSaveRouteUploads_, adminDeleteRouteUpload_, adminRetryRouteUploadDeletes_. Same rules as places (roles, switch,
// 20 per route, shared daily limit, no R2 call under the lock, audit, delete always allowed). Uses the same harness as
// test-media-upload-service.js (real Config, SheetService, R2SigV4, MediaImageCheck, MediaUploadSchema, MediaUploadService,
// MediaUploadPublicService in a vm) with a routes sheet added.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const sharp = require("sharp");

const ROOT = path.join(__dirname, "..");
const FILES = ["Config.gs", "SheetService.gs", "R2SigV4.gs", "MediaImageCheck.gs", "MediaUploadSchema.gs", "MediaUploadService.gs", "MediaUploadPublicService.gs"];
const SOURCES = FILES.map((name) => [name, fs.readFileSync(path.join(ROOT, "apps-script", name), "utf8")]);
let passed = 0;
async function test(name, body) {
  try { await body(); passed += 1; process.stdout.write(`ok - ${name}\n`); }
  catch (error) { process.stderr.write(`not ok - ${name}\n${error.stack}\n`); process.exitCode = 1; }
}
const code = (fn) => { try { fn(); return "OK"; } catch (error) { return error.message; } };
const toSigned = (buffer) => Array.from(buffer, (b) => (b > 127 ? b - 256 : b));
const toBuffer = (bytes) => Buffer.from(Array.from(bytes, (b) => b & 0xff));

const UPLOAD_HEADERS = [
  "upload_id", "entity_type", "entity_id", "status", "object_state", "is_cover", "sort_order", "format", "sha256",
  "key_large", "key_small", "width_large", "height_large", "bytes_large", "width_small", "height_small", "bytes_small",
  "caption_th", "caption_en", "created_at", "created_by", "updated_at", "updated_by", "deleted_at", "deleted_by"
];
const AUDIT_HEADERS = ["log_id", "admin_id", "action", "entity_type", "entity_id", "description", "created_at", "audit_id", "actor_admin_id", "occurred_at"];
const PLACE_HEADERS = ["place_id", "name_th", "status"];
const PROPS = {
  SPREADSHEET_ID: "staging-spreadsheet-id", MEDIA_UPLOAD_ENABLED: "true",
  R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef", R2_BUCKET: "takhun-media-staging", R2_ACCESS_KEY_ID: "AKIDTEST", R2_SECRET_ACCESS_KEY: "sEcReT/test+key="
};

// Fake sheet with Apps Script bounds: rows past getMaxRows() do not exist until insertRowsAfter adds them.
// newRowFormat: number format of inserted rows (worst case "" = Automatic).
function fakeSheet(name, rows, log, { maxRows = 1000, format = "@", newRowFormat = "" } = {}) {
  const values = rows.map((row) => row.slice());
  const width = rows.length ? rows[0].length : 0;
  let max = maxRows;
  const formats = Array.from({ length: max }, () => Array(Math.max(width, 1)).fill(format));
  const inBounds = (r, nr) => { if (r < 1 || r + nr - 1 > max) throw new Error("Those rows are out of bounds."); };
  const cell = (r, c) => (values[r - 1] && values[r - 1][c - 1] !== undefined ? values[r - 1][c - 1] : "");
  const sheet = {
    name, values, formats,
    getName: () => name,
    getMaxRows: () => max,
    getLastRow: () => { let last = 0; values.forEach((row, i) => { if (row.some((v) => v !== "")) last = i + 1; }); return last; },
    getLastColumn: () => width,
    insertRowsAfter: (after, count) => {
      log.push(["insertRowsAfter", name, after, count]);
      assert.equal(after, max, "rows are only added at the end");
      for (let i = 0; i < count; i += 1) formats.push(Array(width).fill(newRowFormat));
      max += count;
    },
    getDataRange: () => sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), Math.max(width, 1)),
    getRange(r, c, nr = 1, nc = 1) {
      inBounds(r, nr);
      return {
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => cell(r + i, c + j))),
        getNumberFormats: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => formats[r + i - 1][c + j - 1] ?? "")),
        getFormulas: () => Array.from({ length: nr }, () => Array(nc).fill("")),
        setNumberFormat: (f) => { log.push(["setNumberFormat", name, r, c, nr, nc, f]); for (let i = 0; i < nr; i += 1) for (let j = 0; j < nc; j += 1) formats[r + i - 1][c + j - 1] = f; },
        setValues: (grid) => {
          log.push(["setValues", name, r, nr]);
          grid.forEach((line, i) => line.forEach((v, j) => {
            // Apps Script: a leading apostrophe in a plain-text cell is consumed (spec T5, F-26).
            const stored = typeof v === "string" && v.startsWith("'") ? v.slice(1) : v;
            values[r + i - 1] = values[r + i - 1] || Array(width).fill(""); values[r + i - 1][c + j - 1] = stored;
          }));
        },
        clearContent: () => { log.push(["clearContent", name, r]); for (let i = 0; i < nr; i += 1) values[r + i - 1] = Array(width).fill(""); }
      };
    }
  };
  return sheet;
}

const PLACE_ID = "plc-6d706013-ce22-46a6-b2e1-061a8da902b7";
function load({ props = PROPS, admin = { admin_id: "ADM-editor", role: "editor" }, uploads = [], places, routes, statuses = [], lock = true, uploadSheetOptions, now = "2026-10-30T14:00:00.000Z", onFetch, onUploadWrite, noUploadSheet = false } = {}) {
  const log = [], fetches = [], lockEvents = [], objects = new Set(), cacheStore = new Map(), cacheRemovals = [], sleeps = [], warnings = [];
  let lockHeld = false;
  const queue = statuses.slice();
  const store = Object.assign({}, props); // Script Properties of this run (R2 storage events are written here)
  const sheets = {
    places: fakeSheet("places", [PLACE_HEADERS, ...(places || [[PLACE_ID, "สถานที่ทดสอบ", "published"], ["BTK-001", "บ้าน", "draft"], ["plc_under", "x", "published"]])], log),
    routes: fakeSheet("routes", [ROUTE_HEADERS, ...(routes || ROUTES)], log),
    media_uploads: fakeSheet("media_uploads", [UPLOAD_HEADERS, ...uploads], log, uploadSheetOptions),
    activity_logs: fakeSheet("activity_logs", [AUDIT_HEADERS], log)
  };
  if (noUploadSheet) delete sheets.media_uploads;
  if (onUploadWrite && sheets.media_uploads) {
    const original = sheets.media_uploads.getRange;
    sheets.media_uploads.getRange = (...args) => {
      const range = original(...args);
      const setValues = range.setValues;
      range.setValues = (grid) => { setValues(grid); onUploadWrite(sheets.media_uploads, args[0]); };
      return range;
    };
  }
  let uuid = 0;
  const context = {
    console: { log() {}, warn: (...parts) => warnings.push(parts.join(" ")) }, JSON, Date: class extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return Date.parse(now); } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null), setProperty: (k, v) => { store[k] = String(v); } }) },
    SpreadsheetApp: { openById: () => ({ getSheetByName: (n) => sheets[n] || null }), flush: () => log.push(["flush"]) },
    CacheService: { getScriptCache: () => ({
      get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
      put: (k, v) => cacheStore.set(k, v),
      remove: (k) => { cacheRemovals.push({ key: k, lockHeld }); cacheStore.delete(k); }
    }) },
    LockService: { getScriptLock: () => ({
      tryLock: (ms) => { lockEvents.push(["tryLock", ms]); if (lock) lockHeld = true; return lock; },
      releaseLock: () => { lockEvents.push(["release"]); lockHeld = false; }
    }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: "SHA_256" },
      newBlob: (text) => ({ getBytes: () => toSigned(Buffer.from(String(text), "utf8")) }),
      base64Decode: (text) => { if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4) throw new Error("Invalid argument: base64"); return toSigned(Buffer.from(text, "base64")); },
      computeDigest: (_a, bytes) => toSigned(crypto.createHash("sha256").update(toBuffer(bytes)).digest()),
      computeHmacSha256Signature: (value, key) => toSigned(crypto.createHmac("sha256", toBuffer(key)).update(toBuffer(value)).digest()),
      formatDate: (date) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""),
      getUuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, "0")}`,
      sleep: (ms) => sleeps.push({ ms, lockHeld })
    },
    UrlFetchApp: { fetch: (url, options) => {
      const key = url.split("/takhun-media-staging/")[1];
      fetches.push({ url, method: options.method, lockHeld, bytes: options.payload ? options.payload.length : 0, key });
      if (onFetch) onFetch(sheets, fetches.length, objects, options.method, key);
      // Queued statuses first; otherwise a stateful bucket: PUT stores, DELETE removes, ranged GET = 206 / 404.
      const next = queue.length ? queue.shift() : null;
      if (next instanceof Error) throw next;
      let status = next;
      if (status === null) {
        if (options.method === "put") { objects.add(key); status = 200; }
        else if (options.method === "delete") { objects.delete(key); status = 204; }
        else status = objects.has(key) ? 206 : 404;
      } else if (options.method === "put" && status === 200) objects.add(key);
      return { getResponseCode: () => status, getHeaders: () => ({}) };
    } },
    AuthService_requireAdmin_: (token) => { if (token !== "good-token") throw new Error("UNAUTHORIZED"); return admin; }
  };
  vm.createContext(context);
  for (const [name, source] of SOURCES) vm.runInContext(source, context, { filename: `apps-script/${name}` });
  return { context, sheets, log, fetches, lockEvents, objects, cacheRemovals, sleeps, warnings, store };
}


// ---- phase 2a: route photo actions ----
const ROUTE_HEADERS = ["route_id", "name_th", "status"];
const ROUTE_ID = "ROUTE-751cf96727614215a919effd3e80f159";
const ROUTE_SEG = ROUTE_ID.toLowerCase();
const ROUTES = [[ROUTE_ID, "เส้นทางทดสอบ", "draft"], ["ROUTE-BTK-CORE", "r", "published"], ["ROUTE-HID", "h", "hidden"], ["ROUTE-ARC", "a", "archived"],
  ["ROUTE-DEL", "d", "deleted"], [PLACE_ID, "same id as a place", "published"], ["route_under", "u", "published"]];

(async () => {
  const pic = (w, h, format) => sharp({ create: { width: w, height: h, channels: 3, background: "#2a7a50" } })[format === "jpeg" ? "jpeg" : "webp"]().toBuffer();
  const LARGE = await pic(1600, 1200, "webp"), SMALL = await pic(800, 600, "webp");
  const SHA = crypto.createHash("sha256").update(LARGE).digest("hex");
  const keysFor = (seg) => ({ large: `uploads/routes/${seg}/${SHA.slice(0, 32)}-1600.webp`, small: `uploads/routes/${seg}/${SHA.slice(0, 32)}-800.webp` });
  const KEYS = keysFor(ROUTE_SEG);
  const routePayload = (extra = {}) => ({ route_id: ROUTE_ID, format: "webp", large_b64: LARGE.toString("base64"), small_b64: SMALL.toString("base64"), ...extra });
  const row = (values) => UPLOAD_HEADERS.map((h) => (values[h] !== undefined ? String(values[h]) : ""));
  const routeRow = (n, extra = {}) => row({ upload_id: `UPL-route-${n}`, entity_type: "route", entity_id: ROUTE_ID, status: "active", object_state: "stored", is_cover: "false", sort_order: n,
    format: "webp", sha256: String(n).padStart(64, "b"), key_large: `uploads/routes/${ROUTE_SEG}/${String(n).padStart(32, "b")}-1600.webp`, key_small: `uploads/routes/${ROUTE_SEG}/${String(n).padStart(32, "b")}-800.webp`,
    width_large: 1600, height_large: 1200, width_small: 800, height_small: 600, created_at: "2026-10-01T00:00:00.000Z", ...extra });
  const placeRow = (n, extra = {}) => row({ upload_id: `UPL-place-${n}`, entity_type: "place", entity_id: PLACE_ID, status: "active", object_state: "stored", is_cover: "false", sort_order: n,
    format: "webp", sha256: String(n).padStart(64, "c"), key_large: `uploads/places/${PLACE_ID}/${String(n).padStart(32, "c")}-1600.webp`, key_small: `uploads/places/${PLACE_ID}/${String(n).padStart(32, "c")}-800.webp`,
    width_large: 1600, height_large: 1200, width_small: 800, height_small: 600, created_at: "2026-10-01T00:00:00.000Z", ...extra });
  const rows = (env) => env.sheets.media_uploads.values.slice(1).filter((r) => r.some((v) => v !== ""));
  const asObject = (r) => Object.fromEntries(UPLOAD_HEADERS.map((h, i) => [h, r[i]]));
  const audits = (env) => env.sheets.activity_logs.values.slice(1).filter((r) => r.some((v) => v !== "")).map((r) => Object.fromEntries(AUDIT_HEADERS.map((h, i) => [h, r[i]])));
  const writes = (env) => env.log.filter((e) => e[0] === "setValues" || e[0] === "clearContent");
  const json = (value) => JSON.parse(JSON.stringify(value));
  const call = (env, name, payload, token = "good-token") => json(env.context[name](token, payload));

  await test("editor uploads a route photo: uploads/routes/<lower id>/ keys, row entity_type route, audit entity_type route, no R2 under the lock", () => {
    const env = load({ routes: ROUTES });
    const res = call(env, "adminUploadRouteImage_", routePayload({ caption_th: "จุดชมวิว" }));
    assert.equal(res.ok, true, JSON.stringify(res));
    const item = res.data.item;
    assert.deepEqual(Object.keys(item), ["upload_id", "route_id", "sort_order", "is_cover", "format", "key_large", "key_small", "width_large", "height_large", "width_small", "height_small", "caption_th", "caption_en", "created_at"]);
    assert.equal(item.route_id, ROUTE_ID);
    assert.equal(item.key_large, KEYS.large);
    assert.equal(item.key_small, KEYS.small);
    assert.equal(item.caption_th, "จุดชมวิว");
    assert.deepEqual(env.fetches.map((f) => [f.method, f.key, f.lockHeld]), [["put", KEYS.large, false], ["put", KEYS.small, false], ["get", KEYS.large, false], ["get", KEYS.small, false]]);
    const stored = asObject(rows(env)[0]);
    assert.equal(stored.entity_type, "route");
    assert.equal(stored.entity_id, ROUTE_ID);
    assert.equal(stored.sort_order, "1");
    const audit = audits(env)[0];
    assert.deepEqual([audit.action, audit.entity_type, audit.entity_id, audit.description], ["MEDIA_UPLOAD", "route", ROUTE_ID, item.upload_id]);
    assert.ok(env.cacheRemovals.length >= 1 && env.cacheRemovals.every((r) => r.lockHeld), "public cache generation cleared under the lock");
  });

  await test("roles: super_admin may upload; reviewer and viewer get FORBIDDEN on every route write with nothing written; bad token UNAUTHORIZED", () => {
    assert.equal(call(load({ routes: ROUTES, admin: { admin_id: "ADM-root", role: "super_admin" } }), "adminUploadRouteImage_", routePayload()).ok, true);
    for (const role of ["reviewer", "viewer"]) {
      const env = load({ routes: ROUTES, admin: { admin_id: "ADM-r", role }, uploads: [routeRow(1)] });
      for (const [name, payload] of [["adminUploadRouteImage_", routePayload()], ["adminSaveRouteUploads_", { route_id: ROUTE_ID, expected_ids: ["UPL-route-1"], order: ["UPL-route-1"], cover_id: null, captions: {} }],
        ["adminDeleteRouteUpload_", { route_id: ROUTE_ID, upload_id: "UPL-route-1", expected_ids: ["UPL-route-1"] }], ["adminRetryRouteUploadDeletes_", { route_id: ROUTE_ID }]]) {
        const res = call(env, name, payload);
        assert.equal(res.error.code, "FORBIDDEN", `${role} ${name}`);
      }
      assert.deepEqual([env.fetches.length, writes(env).length, env.lockEvents.length], [0, 0, 0]);
      const read = call(env, "adminGetRouteUploads_", { route_id: ROUTE_ID });
      assert.equal(read.ok, true);
      assert.equal(read.data.can_write, false);
    }
    assert.equal(call(load({ routes: ROUTES }), "adminUploadRouteImage_", routePayload(), "bad").error.code, "UNAUTHORIZED");
  });

  await test("switch off: route upload UPLOAD_DISABLED with no R2 call; save and delete still work (D11, C4)", () => {
    const off = { ...PROPS, MEDIA_UPLOAD_ENABLED: "false" };
    const env = load({ routes: ROUTES, props: off, uploads: [routeRow(1), routeRow(2)] });
    assert.equal(call(env, "adminUploadRouteImage_", routePayload()).error.code, "UPLOAD_DISABLED");
    assert.equal(env.fetches.length, 0);
    const saved = call(env, "adminSaveRouteUploads_", { route_id: ROUTE_ID, expected_ids: ["UPL-route-1", "UPL-route-2"], order: ["UPL-route-2", "UPL-route-1"], cover_id: "UPL-route-2", captions: {} });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const deleted = call(env, "adminDeleteRouteUpload_", { route_id: ROUTE_ID, upload_id: "UPL-route-1", expected_ids: ["UPL-route-2", "UPL-route-1"] });
    assert.equal(deleted.ok, true, JSON.stringify(deleted));
  });

  await test("20 photos per route: the 21st is LIMIT_ROUTE (route wording) before any PUT; the same id's place photos do not count", () => {
    const full = Array.from({ length: 20 }, (_, i) => routeRow(i + 1));
    const env = load({ routes: ROUTES, uploads: full });
    const res = call(env, "adminUploadRouteImage_", routePayload());
    assert.equal(res.error.code, "LIMIT_ROUTE");
    assert.equal(res.error.message, "เส้นทางนี้มีรูปครบ 20 รูปแล้ว ลบรูปเดิมก่อนจึงจะเพิ่มได้");
    assert.equal(env.fetches.length, 0);
    // A route whose id equals a place id: 20 place photos of that id leave the route free.
    const placeFull = Array.from({ length: 20 }, (_, i) => placeRow(i + 1));
    const same = load({ routes: ROUTES, uploads: placeFull });
    const ok = call(same, "adminUploadRouteImage_", routePayload({ route_id: PLACE_ID }));
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.equal(ok.data.item.key_large, keysFor(PLACE_ID.toLowerCase()).large);
    // And a full place keeps its own code and text.
    const placeRes = call(load({ uploads: placeFull }), "adminUploadPlaceImage_", { place_id: PLACE_ID, format: "webp", large_b64: LARGE.toString("base64"), small_b64: SMALL.toString("base64") });
    assert.equal(placeRes.error.code, "LIMIT_PLACE");
    assert.equal(placeRes.error.message, "สถานที่นี้มีรูปครบ 20 รูปแล้ว ลบรูปเดิมก่อนจึงจะเพิ่มได้");
  });

  await test("one shared daily limit for places and routes (D31): 2 place + 1 route rows today with limit 3 -> both kinds get LIMIT_DAILY", () => {
    const props = { ...PROPS, MEDIA_UPLOAD_DAILY_LIMIT: "3" };
    const today = "2026-10-30T02:00:00.000Z";
    const uploads = [placeRow(1, { created_at: today }), placeRow(2, { created_at: today, status: "deleted", object_state: "deleted" }), routeRow(1, { created_at: today })];
    const env = load({ routes: ROUTES, props, uploads });
    assert.equal(call(env, "adminUploadRouteImage_", routePayload()).error.code, "LIMIT_DAILY");
    const placePayload = { place_id: PLACE_ID, format: "webp", large_b64: LARGE.toString("base64"), small_b64: SMALL.toString("base64") };
    assert.equal(call(env, "adminUploadPlaceImage_", placePayload).error.code, "LIMIT_DAILY");
    assert.equal(env.fetches.length, 0);
    assert.equal(call(env, "adminGetRouteUploads_", { route_id: ROUTE_ID }).data.limits.daily_left, 0);
    assert.equal(call(env, "adminGetPlaceUploads_", { place_id: PLACE_ID }).data.limits.daily_left, 0);
    // With one slot left, a route upload takes it and the place is then refused.
    const two = load({ routes: ROUTES, props, uploads: uploads.slice(0, 2) });
    assert.equal(call(two, "adminUploadRouteImage_", routePayload()).ok, true);
    assert.equal(call(two, "adminUploadPlaceImage_", placePayload).error.code, "LIMIT_DAILY");
  });

  await test("route status: draft, published and hidden accept upload and save; archived, deleted and unknown are NOT_FOUND (route wording)", () => {
    for (const id of [ROUTE_ID, "ROUTE-BTK-CORE", "ROUTE-HID"]) {
      const env = load({ routes: ROUTES });
      assert.equal(call(env, "adminUploadRouteImage_", routePayload({ route_id: id })).ok, true, id);
      const id1 = call(env, "adminGetRouteUploads_", { route_id: id }).data.items[0].upload_id;
      assert.equal(call(env, "adminSaveRouteUploads_", { route_id: id, expected_ids: [id1], order: [id1], cover_id: id1, captions: {} }).ok, true, id);
    }
    for (const id of ["ROUTE-ARC", "ROUTE-DEL", "ROUTE-NOPE", "BTK-001"]) {
      const env = load({ routes: ROUTES });
      const res = call(env, "adminUploadRouteImage_", routePayload({ route_id: id }));
      assert.equal(res.error.code, "NOT_FOUND", id);
      assert.equal(res.error.message, "ไม่พบเส้นทางหรือรูปนี้");
      assert.equal(env.fetches.length, 0);
    }
    const arc = load({ routes: ROUTES, uploads: [routeRow(1, { entity_id: "ROUTE-ARC", key_large: `uploads/routes/route-arc/${"1".padStart(32, "b")}-1600.webp`, key_small: `uploads/routes/route-arc/${"1".padStart(32, "b")}-800.webp` })] });
    assert.equal(call(arc, "adminSaveRouteUploads_", { route_id: "ROUTE-ARC", expected_ids: ["UPL-route-1"], order: ["UPL-route-1"], cover_id: null, captions: {} }).error.code, "NOT_FOUND");
  });

  await test("archived and deleted routes: read, delete and retry still work (C4: removal requests always work)", () => {
    for (const id of ["ROUTE-ARC", "ROUTE-DEL"]) {
      const seg = id.toLowerCase();
      const env = load({ routes: ROUTES, uploads: [routeRow(1, { entity_id: id, key_large: `uploads/routes/${seg}/${"1".padStart(32, "b")}-1600.webp`, key_small: `uploads/routes/${seg}/${"1".padStart(32, "b")}-800.webp` })] });
      const read = call(env, "adminGetRouteUploads_", { route_id: id });
      assert.equal(read.data.items.length, 1, id);
      const del = call(env, "adminDeleteRouteUpload_", { route_id: id, upload_id: "UPL-route-1", expected_ids: ["UPL-route-1"] });
      assert.equal(del.ok, true, `${id} ${JSON.stringify(del)}`);
      assert.equal(del.data.file_deleted, true);
      assert.deepEqual(call(env, "adminRetryRouteUploadDeletes_", { route_id: id }).data, { retried: 0, still_pending: 0 });
    }
  });

  await test("read: active route photos in order with route_id, per_route limit, delete_pending counts only this route's rows", () => {
    const env = load({ routes: ROUTES, uploads: [routeRow(2), routeRow(1, { is_cover: "true", caption_th: "'=ปก" }), routeRow(3, { status: "deleted", object_state: "delete_pending" }),
      placeRow(1, { entity_id: ROUTE_ID, object_state: "delete_pending", status: "deleted" }), placeRow(2, { entity_id: ROUTE_ID })] });
    const res = call(env, "adminGetRouteUploads_", { route_id: ROUTE_ID });
    assert.equal(res.ok, true);
    assert.deepEqual(Object.keys(res.data), ["enabled", "can_write", "limits", "items", "delete_pending"]);
    assert.deepEqual(res.data.limits, { per_route: 20, daily_left: 100, max_bytes_large: 2097152, max_bytes_small: 614400 });
    assert.deepEqual(res.data.items.map((i) => [i.upload_id, i.route_id, i.is_cover, i.caption_th]), [["UPL-route-1", ROUTE_ID, true, "=ปก"], ["UPL-route-2", ROUTE_ID, false, ""]]);
    assert.equal(res.data.items.some((i) => "place_id" in i), false);
    assert.equal(res.data.delete_pending, 1);
  });

  await test("a route and a place with the same id never see each other's photos (both directions)", () => {
    const env = load({ routes: ROUTES, uploads: [placeRow(1), routeRow(1, { entity_id: PLACE_ID, key_large: `uploads/routes/${PLACE_ID}/${"1".padStart(32, "b")}-1600.webp`, key_small: `uploads/routes/${PLACE_ID}/${"1".padStart(32, "b")}-800.webp` })] });
    assert.deepEqual(call(env, "adminGetPlaceUploads_", { place_id: PLACE_ID }).data.items.map((i) => i.upload_id), ["UPL-place-1"]);
    assert.deepEqual(call(env, "adminGetRouteUploads_", { route_id: PLACE_ID }).data.items.map((i) => i.upload_id), ["UPL-route-1"]);
    // The same bytes uploaded to a place and a route are two photos with different keys (no cross-kind duplicate).
    const both = load({ routes: ROUTES });
    const p = call(both, "adminUploadPlaceImage_", { place_id: PLACE_ID, format: "webp", large_b64: LARGE.toString("base64"), small_b64: SMALL.toString("base64") });
    const r = call(both, "adminUploadRouteImage_", routePayload({ route_id: PLACE_ID }));
    assert.equal(p.data.duplicate, false);
    assert.equal(r.data.duplicate, false);
    assert.notEqual(p.data.item.key_large, r.data.item.key_large);
    assert.equal(rows(both).length, 2);
  });

  await test("save: reorder + cover + captions in one save, audits with entity_type route; stale list CONFLICT", () => {
    const env = load({ routes: ROUTES, uploads: [routeRow(1), routeRow(2)] });
    const res = call(env, "adminSaveRouteUploads_", { route_id: ROUTE_ID, expected_ids: ["UPL-route-1", "UPL-route-2"], order: ["UPL-route-2", "UPL-route-1"], cover_id: "UPL-route-2",
      captions: { "UPL-route-1": { th: "ทาง", en: "Trail" } } });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.deepEqual(res.data.changed, ["MEDIA_REORDER", "MEDIA_SET_COVER", "MEDIA_CAPTION"]);
    assert.deepEqual(res.data.items.map((i) => [i.upload_id, i.sort_order, i.is_cover, i.route_id]), [["UPL-route-2", 1, true, ROUTE_ID], ["UPL-route-1", 2, false, ROUTE_ID]]);
    assert.deepEqual(audits(env).map((a) => [a.action, a.entity_type, a.entity_id]), [["MEDIA_REORDER", "route", ROUTE_ID], ["MEDIA_SET_COVER", "route", ROUTE_ID], ["MEDIA_CAPTION", "route", ROUTE_ID]]);
    const stale = call(env, "adminSaveRouteUploads_", { route_id: ROUTE_ID, expected_ids: ["UPL-route-1", "UPL-route-2"], order: ["UPL-route-1", "UPL-route-2"], cover_id: null, captions: {} });
    assert.equal(stale.error.code, "CONFLICT");
  });

  await test("delete: row first (photo leaves at once), files outside the lock, audit MEDIA_DELETE route; R2 refusal -> delete_pending, retry finishes", () => {
    const env = load({ routes: ROUTES, uploads: [routeRow(1)], statuses: [403, 403] });
    const res = call(env, "adminDeleteRouteUpload_", { route_id: ROUTE_ID, upload_id: "UPL-route-1", expected_ids: ["UPL-route-1"] });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.data.file_deleted, false);
    assert.equal(env.fetches.every((f) => !f.lockHeld), true);
    const stored = asObject(rows(env)[0]);
    assert.deepEqual([stored.status, stored.object_state], ["deleted", "delete_pending"]);
    assert.deepEqual(audits(env).map((a) => [a.action, a.entity_type]), [["MEDIA_DELETE", "route"]]);
    assert.equal(call(env, "adminGetRouteUploads_", { route_id: ROUTE_ID }).data.delete_pending, 1);
    assert.deepEqual(call(env, "adminRetryRouteUploadDeletes_", { route_id: ROUTE_ID }).data, { retried: 1, still_pending: 0 });
    assert.equal(asObject(rows(env)[0]).object_state, "deleted");
    assert.equal(audits(env).length, 1, "retry writes no audit row");
    const gone = call(env, "adminDeleteRouteUpload_", { route_id: ROUTE_ID, upload_id: "UPL-route-1", expected_ids: [] });
    assert.equal(gone.error.code, "NOT_FOUND");
    assert.equal(gone.error.message, "ไม่พบเส้นทางหรือรูปนี้");
  });

  await test("payloads: exact keys with route_id; place_id in a route payload, a bad id or an id with _ are VALIDATION_ERROR before any R2 call", () => {
    const env = load({ routes: ROUTES });
    for (const payload of [{ ...routePayload(), route_id: undefined, place_id: ROUTE_ID }, routePayload({ extra: 1 }), routePayload({ route_id: "a b" }), routePayload({ route_id: "route_under" })]) {
      const clean = JSON.parse(JSON.stringify(payload));
      assert.equal(call(env, "adminUploadRouteImage_", clean).error.code, "VALIDATION_ERROR", JSON.stringify(Object.keys(clean)));
    }
    for (const [name, payload] of [["adminGetRouteUploads_", { place_id: ROUTE_ID }], ["adminGetRouteUploads_", { route_id: ROUTE_ID, x: 1 }], ["adminRetryRouteUploadDeletes_", { place_id: ROUTE_ID }],
      ["adminDeleteRouteUpload_", { place_id: ROUTE_ID, upload_id: "UPL-route-1", expected_ids: [] }], ["adminSaveRouteUploads_", { place_id: ROUTE_ID, expected_ids: [], order: [], cover_id: null, captions: {} }]]) {
      assert.equal(call(env, name, payload).error.code, "VALIDATION_ERROR", name);
    }
    assert.equal(env.fetches.length, 0);
    assert.equal(writes(env).length, 0);
  });

  await test("Router: the 5 route actions are POST-only exact branches (no GET, no prefix match)", () => {
    const router = fs.readFileSync(path.join(ROOT, "apps-script", "Router.gs"), "utf8");
    for (const action of ["adminUploadRouteImage", "adminGetRouteUploads", "adminDeleteRouteUpload", "adminRetryRouteUploadDeletes", "adminSaveRouteUploads"]) {
      assert.match(router, new RegExp(`if \\(action === "${action}"\\) return createJsonResponse_\\(${action}_\\(body\\.token, body\\.payload\\)\\);`), action);
      assert.doesNotMatch(router, new RegExp(`case "${action}"`), `${action} must not be a GET case`);
    }
  });

  if (process.exitCode) process.exit(process.exitCode);
  process.stdout.write(`${passed} MediaUploadService route tests passed\n`);
})();
