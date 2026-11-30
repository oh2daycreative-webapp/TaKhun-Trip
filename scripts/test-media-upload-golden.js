"use strict";
// Phase 2a task 0 (spec v6.0 D31, plan §4 task 0): the place photo responses are frozen byte for byte.
// getPlaceUploads_ (public, list + detail) and adminGetPlaceUploads_ (admin read) are run over a fixed fixture and
// their JSON text must equal scripts/fixtures/place-uploads-golden.json, which was written from the phase 1 code
// (origin/main 35930c6) before any phase 2a change. A second run adds route rows to the same sheet (including a route
// whose id equals a place id, created on another day so the shared daily count does not change) and must give the
// same bytes: route rows never leak into a place answer.
// Regenerate only on purpose: node scripts/test-media-upload-golden.js --write (and say why in the commit).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const GOLDEN = path.join(__dirname, "fixtures", "place-uploads-golden.json");
const FILES = ["Config.gs", "SheetService.gs", "R2SigV4.gs", "MediaImageCheck.gs", "MediaUploadSchema.gs", "MediaUploadService.gs", "MediaUploadPublicService.gs"];
const SOURCES = FILES.map((name) => [name, fs.readFileSync(path.join(ROOT, "apps-script", name), "utf8")]);
const NOW = "2026-11-28T05:00:00.000Z"; // Bangkok 2026-11-28

const HEADERS = [
  "upload_id", "entity_type", "entity_id", "status", "object_state", "is_cover", "sort_order", "format", "sha256",
  "key_large", "key_small", "width_large", "height_large", "bytes_large", "width_small", "height_small", "bytes_small",
  "caption_th", "caption_en", "created_at", "created_by", "updated_at", "updated_by", "deleted_at", "deleted_by"
];
const P1 = "PLC-6d706013-ce22-46a6-b2e1-061a8da902b7";
const P2 = "BTK-001";
const P3 = "BTK-002"; // draft
const P4 = "BTK-003"; // archived
const hex = (n) => (String(n) + "abcdef0123456789").repeat(4).slice(0, 32);

function row(type, id, n, extra = {}) {
  const folder = type === "place" ? "places" : "routes";
  const seg = String(id).toLowerCase();
  const ext = extra.format === "jpeg" ? "jpg" : "webp";
  const values = {
    upload_id: `UPL-0000000${n}-${type}`, entity_type: type, entity_id: id, status: "active", object_state: "stored", is_cover: "false",
    sort_order: String(n), format: "webp", sha256: (hex(n) + hex(n)).slice(0, 64),
    key_large: `uploads/${folder}/${seg}/${hex(n)}-1600.${ext}`, key_small: `uploads/${folder}/${seg}/${hex(n)}-800.${ext}`,
    width_large: "1600", height_large: "1067", bytes_large: String(100000 + n), width_small: "800", height_small: "533", bytes_small: String(30000 + n),
    caption_th: "", caption_en: "", created_at: "2026-11-28T01:00:00.000Z", created_by: "ADM-editor",
    updated_at: "2026-11-28T01:00:00.000Z", updated_by: "ADM-editor", deleted_at: "", deleted_by: "", ...extra
  };
  return HEADERS.map((h) => values[h]);
}

const PLACE_ROWS = [
  row("place", P1, 3, { caption_th: "'=สูตร", caption_en: "Lake view" }),
  row("place", P1, 1, { is_cover: "true", format: "jpeg", caption_th: "ทะเลสาบ", width_large: "1200", height_large: "800", width_small: "800", height_small: "533" }),
  row("place", P1, 2, { status: "deleted", object_state: "delete_pending", deleted_at: "2026-11-27T01:00:00.000Z", deleted_by: "ADM-editor", created_at: "2026-11-27T01:00:00.000Z" }),
  row("place", P1, 4, { status: "deleted", object_state: "deleted", created_at: "2026-10-01T01:00:00.000Z" }),
  row("place", P1, 5, { key_small: "https://evil.example/x.webp" }),
  row("place", P2, 6, { created_at: "2026-11-01T01:00:00.000Z" }),
  row("place", P3, 7, { is_cover: "true" }),
  row("place", P4, 8, { is_cover: "true" })
];
// Route rows: another day (shared daily count unchanged), one with an id equal to a place id.
const ROUTE_ROWS = [
  row("route", "ROUTE-BTK-CORE", 11, { is_cover: "true", created_at: "2026-10-02T01:00:00.000Z" }),
  row("route", "ROUTE-BTK-CORE", 12, { created_at: "2026-10-02T01:00:00.000Z" }),
  row("route", P1, 13, { is_cover: "true", created_at: "2026-10-02T01:00:00.000Z" }),
  row("route", P1, 14, { status: "deleted", object_state: "delete_pending", created_at: "2026-10-02T01:00:00.000Z" })
];

function fakeSheet(name, rows) {
  const values = rows.map((r) => r.slice());
  const width = rows[0].length;
  const sheet = {
    getName: () => name,
    getMaxRows: () => 1000,
    getLastRow: () => values.length,
    getLastColumn: () => width,
    getDataRange: () => sheet.getRange(1, 1, values.length, width),
    getRange: (r, c, nr = 1, nc = 1) => ({
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (values[r + i - 1] ? values[r + i - 1][c + j - 1] : ""))),
      getNumberFormats: () => Array.from({ length: nr }, () => Array(nc).fill("@")),
      getFormulas: () => Array.from({ length: nr }, () => Array(nc).fill(""))
    })
  };
  return sheet;
}

function run(uploads) {
  const sheets = {
    places: fakeSheet("places", [["place_id", "name_th", "status"], [P1, "A", "published"], [P2, "B", "published"], [P3, "C", "draft"], [P4, "D", "archived"]]),
    routes: fakeSheet("routes", [["route_id", "name_th", "status"], ["ROUTE-BTK-CORE", "R", "published"], [P1, "R2", "published"]]),
    media_uploads: fakeSheet("media_uploads", [HEADERS, ...uploads])
  };
  const cache = new Map();
  let uuid = 0;
  const context = {
    console: { log() {}, warn() {} }, JSON,
    Date: class extends Date { constructor(...a) { if (a.length) super(...a); else super(NOW); } static now() { return Date.parse(NOW); } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => ({ SPREADSHEET_ID: "sid", MEDIA_UPLOAD_ENABLED: "true" })[k] || null, setProperty() {} }) },
    SpreadsheetApp: { openById: () => ({ getSheetByName: (n) => sheets[n] || null }) },
    CacheService: { getScriptCache: () => ({ get: (k) => (cache.has(k) ? cache.get(k) : null), put: (k, v) => cache.set(k, v), remove: (k) => cache.delete(k) }) },
    Utilities: { getUuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, "0")}` },
    AuthService_requireAdmin_: (token) => {
      if (token === "editor") return { admin_id: "ADM-editor", role: "editor" };
      if (token === "reviewer") return { admin_id: "ADM-reviewer", role: "reviewer" };
      throw new Error("UNAUTHORIZED");
    }
  };
  vm.createContext(context);
  for (const [name, source] of SOURCES) vm.runInContext(source, context, { filename: `apps-script/${name}` });
  const out = {};
  const pub = (params) => JSON.stringify(context.getPlaceUploads_(params));
  const adm = (token, payload) => JSON.stringify(context.adminGetPlaceUploads_(token, payload));
  out["public list"] = pub({});
  out["public detail P1"] = pub({ place_id: P1 });
  out["public detail P2"] = pub({ place_id: P2 });
  out["public detail draft"] = pub({ place_id: P3 });
  out["public detail unknown"] = pub({ place_id: "ROUTE-BTK-CORE" });
  out["public bad id"] = pub({ place_id: "a b" });
  out["admin editor P1"] = adm("editor", { place_id: P1 });
  out["admin reviewer P1"] = adm("reviewer", { place_id: P1 });
  out["admin editor archived"] = adm("editor", { place_id: P4 });
  out["admin editor route id"] = adm("editor", { place_id: "ROUTE-BTK-CORE" });
  out["admin bad payload"] = adm("editor", { place_id: P1, extra: 1 });
  out["admin no token"] = adm("", { place_id: P1 });
  return out;
}

const placeOnly = run(PLACE_ROWS);
if (process.argv.includes("--write")) {
  fs.mkdirSync(path.dirname(GOLDEN), { recursive: true });
  fs.writeFileSync(GOLDEN, JSON.stringify(placeOnly, null, 2) + "\n");
  process.stdout.write(`wrote ${path.relative(ROOT, GOLDEN)} (${Object.keys(placeOnly).length} cases)\n`);
  process.exit(0);
}

const golden = JSON.parse(fs.readFileSync(GOLDEN, "utf8"));
let passed = 0;
function check(label, actual) {
  assert.deepEqual(Object.keys(actual), Object.keys(golden), `${label}: same cases`);
  for (const name of Object.keys(golden)) {
    assert.equal(actual[name], golden[name], `${label}: "${name}" must be byte-identical to the phase 1 answer`);
    passed += 1;
  }
}
try {
  check("place rows only", placeOnly);
  check("place + route rows", run(PLACE_ROWS.concat(ROUTE_ROWS)));
  check("route rows first", run(ROUTE_ROWS.concat(PLACE_ROWS)));
} catch (error) {
  process.stderr.write(`not ok - place upload golden\n${error.stack}\n`);
  process.exit(1);
}
process.stdout.write(`${passed} place upload golden checks passed (getPlaceUploads_ + adminGetPlaceUploads_ byte-identical)\n`);
