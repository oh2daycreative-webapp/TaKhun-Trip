"use strict";
// Phase 2a task 4 (spec v6.0 D31, D20): public GET getRouteUploads and its share of the cache generation.
// Loads the real Config.gs, SheetService.gs, R2SigV4.gs, MediaUploadSchema.gs and MediaUploadPublicService.gs with a
// fake spreadsheet (counts reads) and a fake CacheService. The place answer is covered by test-media-upload-public.js
// and frozen byte for byte by test-media-upload-golden.js.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const FILES = ["Config.gs", "SheetService.gs", "R2SigV4.gs", "MediaUploadSchema.gs", "MediaUploadPublicService.gs"];
const SOURCES = FILES.map((name) => [name, fs.readFileSync(path.join(ROOT, "apps-script", name), "utf8")]);
let passed = 0;
function test(name, body) {
  try { body(); passed += 1; process.stdout.write(`ok - ${name}\n`); }
  catch (error) { process.stderr.write(`not ok - ${name}\n${error.stack}\n`); process.exitCode = 1; }
}

const HEADERS = [
  "upload_id", "entity_type", "entity_id", "status", "object_state", "is_cover", "sort_order", "format", "sha256",
  "key_large", "key_small", "width_large", "height_large", "bytes_large", "width_small", "height_small", "bytes_small",
  "caption_th", "caption_en", "created_at", "created_by", "updated_at", "updated_by", "deleted_at", "deleted_by"
];
const R1 = "ROUTE-751cf96727614215a919effd3e80f159";
const SHARED = "BTK-001"; // a place id that is also used as a route id
const hex = (n) => String(n).repeat(32).slice(0, 32);
const photo = (type, id, n, extra = {}) => {
  const folder = type === "route" ? "routes" : "places";
  const seg = id.toLowerCase();
  const values = { upload_id: `UPL-${type}-${id}-${n}`, entity_type: type, entity_id: id, status: "active", object_state: "stored", is_cover: "false",
    sort_order: String(n), format: "webp", sha256: hex(n).repeat(2), key_large: `uploads/${folder}/${seg}/${hex(n)}-1600.webp`, key_small: `uploads/${folder}/${seg}/${hex(n)}-800.webp`,
    width_large: "1600", height_large: "1200", bytes_large: "1000", width_small: "800", height_small: "600", bytes_small: "500",
    caption_th: "", caption_en: "", created_at: "2026-11-28T00:00:00.000Z", created_by: "ADM-secret-admin", updated_at: "", updated_by: "ADM-secret-admin", deleted_at: "", deleted_by: "", ...extra };
  return HEADERS.map((h) => values[h]);
};
const route = (id, n, extra) => photo("route", id, n, extra);
const place = (id, n, extra) => photo("place", id, n, extra);

function sheet(rows, reads, name) {
  return {
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows[0].length,
    getDataRange: () => ({ getValues: () => { reads.push(name); return rows.map((r) => r.slice()); } })
  };
}

function load({ uploads = [], noUploads = false, cacheThrows = false } = {}) {
  const reads = [], store = new Map(), cacheOps = [];
  const routeRows = [["route_id", "name_th", "status"], [R1, "A", "published"], [SHARED, "B", "published"], ["ROUTE-DRAFT", "C", "draft"],
    ["ROUTE-HID", "D", "hidden"], ["ROUTE-ARC", "E", "archived"], ["ROUTE-DEL", "F", "deleted"]];
  const placeRows = [["place_id", "name_th", "status"], [SHARED, "P", "published"], ["PLC-2", "Q", "published"]];
  const uploadRows = [HEADERS, ...uploads];
  const sheets = { routes: sheet(routeRows, reads, "routes"), places: sheet(placeRows, reads, "places") };
  if (!noUploads) sheets.media_uploads = sheet(uploadRows, reads, "media_uploads");
  let uuid = 0;
  const cache = {
    get: (k) => { cacheOps.push(["get", k]); if (cacheThrows) throw new Error("cache down"); return store.has(k) ? store.get(k) : null; },
    put: (k, v, ttl) => { cacheOps.push(["put", k, ttl]); if (cacheThrows) throw new Error("cache down"); store.set(k, v); },
    remove: (k) => { cacheOps.push(["remove", k]); if (cacheThrows) throw new Error("cache down"); store.delete(k); }
  };
  const context = {
    console: { log() {} }, JSON,
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === "SPREADSHEET_ID" ? "sid" : null) }) },
    SpreadsheetApp: { openById: () => ({ getSheetByName: (n) => sheets[n] || null }) },
    CacheService: { getScriptCache: () => cache },
    Utilities: { getUuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, "0")}` }
  };
  vm.createContext(context);
  for (const [name, source] of SOURCES) vm.runInContext(source, context, { filename: `apps-script/${name}` });
  const get = (params = {}) => JSON.parse(JSON.stringify(context.getRouteUploads_(params)));
  const getPlace = (params = {}) => JSON.parse(JSON.stringify(context.getPlaceUploads_(params)));
  return { context, get, getPlace, reads, store, cacheOps, uploadRows };
}

test("list (no route_id): covers of published routes only (not draft, hidden, archived, deleted), active rows; keys and sizes only", () => {
  const env = load({ uploads: [
    route(R1, 1), route(R1, 2, { is_cover: "true", caption_th: "'=วิว", caption_en: "View" }),
    route("ROUTE-DRAFT", 3, { is_cover: "true" }), route("ROUTE-HID", 4, { is_cover: "true" }), route("ROUTE-ARC", 5, { is_cover: "true" }),
    route("ROUTE-DEL", 6, { is_cover: "true" }), route(SHARED, 7, { is_cover: "true", status: "deleted" })
  ] });
  const res = env.get();
  assert.equal(res.ok, true);
  assert.equal(res.message, "success");
  assert.deepEqual(Object.keys(res.data), ["covers"]);
  assert.deepEqual(Object.keys(res.data.covers), [R1]);
  const seg = R1.toLowerCase();
  assert.deepEqual(res.data.covers[R1], { format: "webp", key_large: `uploads/routes/${seg}/${hex(2)}-1600.webp`, key_small: `uploads/routes/${seg}/${hex(2)}-800.webp`,
    width: 1600, height: 1200, width_small: 800, height_small: 600, caption_th: "=วิว", caption_en: "View" });
  assert.equal(JSON.stringify(res).includes("ADM-secret-admin"), false);
  assert.equal(JSON.stringify(res).includes("UPL-"), false);
});

test("detail (route_id): { route_id, cover, gallery } in sort order; unpublished or unknown routes get an empty result (D20)", () => {
  const env = load({ uploads: [route(R1, 3), route(R1, 1, { is_cover: "true" }), route(R1, 2, { status: "deleted" }), route("ROUTE-HID", 4)] });
  const res = env.get({ route_id: R1 });
  assert.deepEqual(Object.keys(res.data), ["route_id", "cover", "gallery"]);
  assert.equal(res.data.route_id, R1);
  assert.equal(res.data.cover.key_large, `uploads/routes/${R1.toLowerCase()}/${hex(1)}-1600.webp`);
  assert.deepEqual(res.data.gallery.map((g) => g.key_small), [1, 3].map((n) => `uploads/routes/${R1.toLowerCase()}/${hex(n)}-800.webp`));
  for (const id of ["ROUTE-DRAFT", "ROUTE-HID", "ROUTE-ARC", "ROUTE-DEL", "ROUTE-NOPE", "PLC-2"]) {
    assert.deepEqual(env.get({ route_id: id }).data, { route_id: id, cover: null, gallery: [] }, id);
  }
});

test("only keys in the route's own uploads/routes/<id>/ folder are published (never a place key or another route's)", () => {
  const env = load({ uploads: [
    route(R1, 1, { is_cover: "true", key_large: `uploads/places/${R1.toLowerCase()}/${hex(1)}-1600.webp` }),
    route(R1, 2, { key_small: `uploads/routes/route-other/${hex(2)}-800.webp` }),
    route(R1, 3, { key_small: "https://evil.example/x.webp" }), route(R1, 4)
  ] });
  assert.deepEqual(env.get().data.covers, {});
  assert.deepEqual(env.get({ route_id: R1 }).data.gallery.map((g) => g.key_large), [`uploads/routes/${R1.toLowerCase()}/${hex(4)}-1600.webp`]);
});

test("a route and a place with the same id never see each other's photos (both public reads)", () => {
  const env = load({ uploads: [place(SHARED, 1, { is_cover: "true" }), route(SHARED, 2, { is_cover: "true" })] });
  assert.deepEqual(env.get({ route_id: SHARED }).data.gallery.map((g) => g.key_large), [`uploads/routes/btk-001/${hex(2)}-1600.webp`]);
  assert.deepEqual(env.getPlace({ place_id: SHARED }).data.gallery.map((g) => g.key_large), [`uploads/places/btk-001/${hex(1)}-1600.webp`]);
  assert.deepEqual(Object.keys(env.get().data.covers), [SHARED]);
  assert.equal(env.get().data.covers[SHARED].key_large.startsWith("uploads/routes/"), true);
  assert.equal(env.getPlace().data.covers[SHARED].key_large.startsWith("uploads/places/"), true);
});

test("bad route_id -> VALIDATION_ERROR; missing media_uploads sheet -> ok and empty (C2)", () => {
  const env = load();
  for (const id of ["a b", "x".repeat(101), "<script>", "route:1"]) assert.equal(env.get({ route_id: id }).error.code, "VALIDATION_ERROR", id);
  const missing = load({ noUploads: true });
  assert.deepEqual(missing.get().data, { covers: {} });
  assert.deepEqual(missing.get({ route_id: R1 }).data, { route_id: R1, cover: null, gallery: [] });
});

test("cache: route answers have their own scope (route:*, route:<id>); a cached read does no sheet read; one shared generation clears both kinds", () => {
  const env = load({ uploads: [route(R1, 1, { is_cover: "true" }), place("PLC-2", 1, { is_cover: "true" })] });
  env.get(); env.getPlace();
  const puts = env.cacheOps.filter((op) => op[0] === "put" && op[1].startsWith("media-uploads-public:")).map((op) => op[1].split(":").slice(2).join(":"));
  assert.deepEqual(puts, ["route:*", "*"]);
  assert.ok(env.cacheOps.filter((op) => op[0] === "put" && op[1].startsWith("media-uploads-public:")).every((op) => op[2] === 300));
  const readsAfter = env.reads.length;
  env.get(); env.getPlace();
  assert.equal(env.reads.length, readsAfter, "both served from cache");
  env.uploadRows.push(route(SHARED, 2, { is_cover: "true" }), place(SHARED, 3, { is_cover: "true" }));
  assert.deepEqual(Object.keys(env.get().data.covers), [R1], "stale until a writer clears the generation");
  env.context.MediaUploadPublicService_invalidateUnderLock_();
  assert.deepEqual(Object.keys(env.get().data.covers).sort(), [R1, SHARED].sort());
  assert.deepEqual(Object.keys(env.getPlace().data.covers).sort(), ["PLC-2", SHARED].sort());
});

test("cache failures never break the route read", () => {
  const env = load({ uploads: [route(R1, 1, { is_cover: "true" })], cacheThrows: true });
  assert.deepEqual(Object.keys(env.get().data.covers), [R1]);
});

test("Router: getRouteUploads is a public GET case only (never a POST action)", () => {
  const router = fs.readFileSync(path.join(ROOT, "apps-script", "Router.gs"), "utf8");
  assert.match(router, /case "getRouteUploads":\s*\n\s*return createJsonResponse_\(getRouteUploads_\(parameters\)\);/);
  assert.doesNotMatch(router, /action === "getRouteUploads"/);
});

if (process.exitCode) process.exit(process.exitCode);
process.stdout.write(`${passed} MediaUploadPublicService route tests passed\n`);
