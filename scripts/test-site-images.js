"use strict";
// Hero photo and logo from the Settings page (spec v7.0 D35, criteria 6c): the REAL backend through routeRequest_
// (scripts/test-media-backend-fake.js), the PNG byte check, the storage key allowlist and the media Worker's keys.
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const sharp = require("sharp");
const { createBackend } = require("./test-media-backend-fake.js");

const TOKENS = Object.fromEntries(["super_admin", "editor", "reviewer", "viewer"].map((role) => [role, { admin_id: "ADM-" + role, role }]));
const b64 = (buffer) => buffer.toString("base64");
const svg = (w, h, color, extra = "") => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 3}" fill="${color}"/>${extra}</svg>`);
const hero = async (color, w = 1600, h = 900) => ({ slot: "hero", format: "webp",
  large_b64: b64(await sharp(svg(w, h, color)).flatten({ background: "#fff" }).webp().toBuffer()), small_b64: b64(await sharp(svg(800, Math.round(h * 800 / w), color)).flatten({ background: "#fff" }).webp().toBuffer()) });
const png = (w, h, color) => sharp(svg(w, h, color)).png().toBuffer().then(cleanPng);
const logo = async (color, w = 512, h = 512) => ({ slot: "logo", format: "png", large_b64: b64(await png(w, h, color)), small_b64: b64(await png(160, Math.round(h * 160 / w), color)) });

function chunk(type, data) { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, "latin1"); data.copy(out, 8); return out; } // the CRC is not checked
function cleanPng(buffer) { // like the browser side: picture chunks only
  const keep = [buffer.subarray(0, 8)];
  for (let at = 8; at < buffer.length;) { const end = at + 12 + buffer.readUInt32BE(at); if (["IHDR", "PLTE", "tRNS", "IDAT", "IEND"].includes(buffer.toString("latin1", at + 4, at + 8))) keep.push(buffer.subarray(at, end)); at = end; }
  return Buffer.concat(keep);
}
const withChunk = (buffer, type) => Buffer.concat([buffer.subarray(0, 33), chunk(type, Buffer.from("secret")), buffer.subarray(33)]);

const backend = (options = {}) => createBackend(Object.assign({ placeId: "BTK-001", admins: TOKENS }, options));
const call = (env, action, payload, token = "super_admin") => JSON.parse(env.handle(JSON.stringify({ action, token, payload })));
const live = (env) => JSON.parse(env.handleGet({ action: "getSiteImages" }));
const rows = (env) => env.table("media_uploads");
const tests = [];
const test = (name, run) => tests.push([name, run]);

test("nothing uploaded: public answer is null/null, admin list is empty, and every role can read", () => {
  const env = backend();
  assert.deepEqual(live(env), { ok: true, data: { hero: null, logo: null }, message: "success" });
  for (const role of Object.keys(TOKENS)) {
    const list = call(env, "adminGetSiteImages", {}, role);
    assert.deepEqual(list, { ok: true, data: { enabled: true, can_write: role === "super_admin", daily_left: 100, images: { hero: null, logo: null }, delete_pending: 0 } });
  }
  assert.equal(call(env, "adminGetSiteImages", {}, "nobody").error.code, "UNAUTHORIZED");
});

test("editor, reviewer and viewer cannot change anything; nothing is written or stored", async () => {
  const env = backend();
  for (const role of ["editor", "reviewer", "viewer"]) {
    assert.equal(call(env, "adminSetSiteImage", { ...(await hero("#0a0")), expected_id: null }, role).error.code, "FORBIDDEN");
    assert.equal(call(env, "adminClearSiteImage", { slot: "hero", expected_id: "UPL-x" }, role).error.code, "FORBIDDEN");
    assert.equal(call(env, "adminRetrySiteImageDeletes", {}, role).error.code, "FORBIDDEN");
  }
  assert.deepEqual([rows(env).length, env.objects.size, env.table("activity_logs").length], [0, 0, 0]);
});

test("set Hero and logo: live at once (also over a cached empty answer), keys under uploads/site/, audited", async () => {
  const env = backend();
  live(env); // cached "nothing"
  const h = call(env, "adminSetSiteImage", { ...(await hero("#0a0")), expected_id: null });
  assert.equal(h.ok, true, JSON.stringify(h));
  assert.deepEqual([h.data.duplicate, h.data.audit_status, h.data.old_files_deleted], [false, "recorded", true]);
  assert.match(h.data.item.key_large, /^uploads\/site\/hero\/[a-f0-9]{32}-1600\.webp$/);
  const l = call(env, "adminSetSiteImage", { ...(await logo("#00a")), expected_id: null });
  assert.equal(l.ok, true, JSON.stringify(l));
  assert.match(l.data.item.key_small, /^uploads\/site\/logo\/[a-f0-9]{32}-800\.png$/);
  const data = live(env).data;
  assert.deepEqual([data.hero.key_large, data.hero.width, data.logo.key_large, data.logo.width, data.logo.width_small], [h.data.item.key_large, 1600, l.data.item.key_large, 512, 160]);
  assert.equal(env.objects.size, 4);
  assert.deepEqual(env.table("activity_logs").map((a) => [a.action, a.entity_type, a.entity_id]), [["SITE_IMAGE_SET", "site", "hero"], ["SITE_IMAGE_SET", "site", "logo"]]);
});

test("replace: one active photo per slot, the old files are deleted; the other slot is untouched; the same photo again is a duplicate", async () => {
  const env = backend();
  const first = call(env, "adminSetSiteImage", { ...(await hero("#0a0")), expected_id: null }).data.item;
  const mark = call(env, "adminSetSiteImage", { ...(await logo("#00a")), expected_id: null }).data.item;
  const picture = await hero("#a00");
  const second = call(env, "adminSetSiteImage", { ...picture, expected_id: first.upload_id }).data.item;
  assert.deepEqual(rows(env).filter((r) => r.entity_id === "hero").map((r) => [r.status, r.object_state]), [["deleted", "deleted"], ["active", "stored"]]);
  assert.equal(env.objects.has(first.key_large) || env.objects.has(first.key_small), false);
  assert.equal(env.objects.has(second.key_large) && env.objects.has(mark.key_large), true);
  const count = rows(env).length;
  const again = call(env, "adminSetSiteImage", { ...picture, expected_id: second.upload_id });
  assert.deepEqual([again.data.duplicate, again.data.item.upload_id, rows(env).length], [true, second.upload_id, count]);
  // Going back to a photo used before stores its files again.
  const back = call(env, "adminSetSiteImage", { ...(await hero("#0a0")), expected_id: second.upload_id }).data.item;
  assert.equal(back.key_large, first.key_large);
  assert.equal(env.objects.has(back.key_large) && env.objects.has(back.key_small), true);
  assert.equal(live(env).data.hero.key_large, back.key_large);
});

test("clear: back to the site's own picture, files deleted; works with the switch off, where uploads are refused", async () => {
  const env = backend();
  const item = call(env, "adminSetSiteImage", { ...(await logo("#00a")), expected_id: null }).data.item;
  env.props.MEDIA_UPLOAD_ENABLED = "false";
  assert.equal(call(env, "adminSetSiteImage", { ...(await logo("#0a0")), expected_id: item.upload_id }).error.code, "UPLOAD_DISABLED");
  assert.deepEqual(call(env, "adminClearSiteImage", { slot: "logo", expected_id: item.upload_id }), { ok: true, data: { cleared: true, audit_status: "recorded", old_files_deleted: true } });
  assert.deepEqual([live(env).data.logo, env.objects.size], [null, 0]);
});

test("stale page: CONFLICT for set and clear, nothing changes", async () => {
  const env = backend();
  const item = call(env, "adminSetSiteImage", { ...(await hero("#0a0")), expected_id: null }).data.item;
  const files = env.objects.size;
  assert.equal(call(env, "adminSetSiteImage", { ...(await hero("#a00")), expected_id: null }).error.code, "CONFLICT");
  assert.equal(call(env, "adminClearSiteImage", { slot: "hero", expected_id: "UPL-old" }).error.code, "CONFLICT");
  assert.equal(call(env, "adminClearSiteImage", { slot: "hero", expected_id: null }).error.code, "VALIDATION_ERROR");
  assert.deepEqual([live(env).data.hero.key_large, env.objects.size, rows(env).length], [item.key_large, files, 1]);
});

test("bad files are refused before anything is stored", async () => {
  const env = backend();
  const good = await logo("#00a");
  const large = Buffer.from(good.large_b64, "base64");
  const cases = [
    [{ ...(await logo("#00a", 180, 180)) }, "IMAGE_REJECTED", "width"], [{ ...(await logo("#00a", 500, 100)) }, "IMAGE_REJECTED", "aspect"],
    [{ ...good, large_b64: b64(withChunk(large, "eXIf")) }, "IMAGE_REJECTED", "exif"], [{ ...good, large_b64: b64(withChunk(large, "tEXt")) }, "IMAGE_REJECTED", "exif"],
    [{ ...good, large_b64: b64(withChunk(large, "acTL")) }, "IMAGE_REJECTED", "format"], [{ ...good, large_b64: b64(Buffer.concat([large, Buffer.from("<script>")])) }, "IMAGE_REJECTED", "format"],
    [{ ...good, large_b64: b64(large.subarray(0, large.length - 9)) }, "IMAGE_REJECTED", "format"], [{ ...good, large_b64: (await hero("#0a0")).large_b64 }, "IMAGE_REJECTED", "format"],
    [{ ...good, small_b64: b64(await png(160, 80, "#00a")) }, "IMAGE_REJECTED", "mismatch"], [{ ...good, large_b64: b64(Buffer.concat([large, Buffer.alloc(601 * 1024)])) }, "IMAGE_REJECTED", "size"],
    [{ ...(await hero("#0a0", 900, 600)) }, "IMAGE_REJECTED", "width"], [{ ...good, format: "webp" }, "VALIDATION_ERROR"], [{ ...(await hero("#0a0")), format: "png" }, "VALIDATION_ERROR"],
    [{ ...good, slot: "favicon" }, "VALIDATION_ERROR"], [{ ...good, slot: "__proto__" }, "VALIDATION_ERROR"], [{ ...good, extra: 1 }, "VALIDATION_ERROR"]];
  for (const [index, [payload, code, reason]] of cases.entries()) {
    const { error } = call(env, "adminSetSiteImage", { expected_id: null, ...payload });
    assert.deepEqual([error && error.code, error && error.reason], [code, reason], "case " + index);
  }
  assert.deepEqual([rows(env).length, env.objects.size], [0, 0]);
});

test("shared daily limit; storage failure writes nothing", async () => {
  const env = backend({ props: { MEDIA_UPLOAD_DAILY_LIMIT: "1" } });
  const item = call(env, "adminSetSiteImage", { ...(await hero("#0a0")), expected_id: null }).data.item;
  assert.equal(call(env, "adminSetSiteImage", { ...(await logo("#00a")), expected_id: null }).error.code, "LIMIT_DAILY");
  assert.equal(call(env, "adminGetSiteImages", {}).data.daily_left, 0);
  assert.equal(live(env).data.hero.key_large, item.key_large);
  const broken = backend({ validAccessKeyId: "OTHER" });
  const { error } = call(broken, "adminSetSiteImage", { ...(await hero("#0a0")), expected_id: null });
  assert.equal(error.code, "STORAGE_ERROR");
  assert.deepEqual([rows(broken).length, live(broken).data.hero], [0, null]);
});

test("old files that could not be deleted are reported and finished by the retry action", async () => {
  const env = backend();
  const item = call(env, "adminSetSiteImage", { ...(await hero("#0a0")), expected_id: null }).data.item;
  env.props.R2_ACCESS_KEY_ID = "WRONG";
  const cleared = call(env, "adminClearSiteImage", { slot: "hero", expected_id: item.upload_id });
  assert.deepEqual([cleared.ok, cleared.data.old_files_deleted, live(env).data.hero], [true, false, null]);
  assert.equal(call(env, "adminGetSiteImages", {}).data.delete_pending, 1);
  env.props.R2_ACCESS_KEY_ID = "AKIDTEST";
  assert.deepEqual(call(env, "adminRetrySiteImageDeletes", {}).data, { retried: 1, still_pending: 0 });
  assert.equal(env.objects.size, 0);
});

test("place photos are not affected: a site photo never shows in place answers", async () => {
  const env = backend();
  const before = env.handleGet({ action: "getPlaceUploads" });
  call(env, "adminSetSiteImage", { ...(await hero("#0a0")), expected_id: null });
  assert.equal(env.handleGet({ action: "getPlaceUploads" }), before);
});

test("media Worker: serves the site keys with the right type; near misses stay 404 without touching the bucket", async () => {
  const worker = (await import(pathToFileURL(path.join(__dirname, "../workers/takhun-media/src/index.mjs")).href)).default;
  let reads = 0;
  const env = { MEDIA_BUCKET: { get: async () => { reads += 1; return { body: "x", httpEtag: "\"e\"", size: 1 }; } } };
  const get = (key) => worker.fetch(new Request("https://m.example/" + key), env);
  const hex = "a".repeat(32);
  for (const [key, type] of [[`uploads/site/hero/${hex}-1600.webp`, "image/webp"], [`uploads/site/hero/${hex}-800.jpg`, "image/jpeg"], [`uploads/site/logo/${hex}-800.png`, "image/png"], [`uploads/places/btk-001/${hex}-800.webp`, "image/webp"]]) {
    const response = await get(key);
    assert.deepEqual([response.status, response.headers.get("Content-Type")], [200, type], key);
  }
  assert.equal(reads, 4);
  for (const key of [`uploads/site/logo/${hex}-800.webp`, `uploads/site/hero/${hex}-800.png`, `uploads/site/other/${hex}-800.png`, `uploads/places/btk-001/${hex}-800.png`, `uploads/site/${hex}-800.png`, `uploads/site/logo/x/${hex}-800.png`, `uploads/site/logo/${hex}-512.png`]) assert.equal((await get(key)).status, 404, key);
  assert.equal(reads, 4);
});

(async () => {
  for (const [name, run] of tests) {
    try { await run(); process.stdout.write(`ok - ${name}\n`); } catch (error) { process.stderr.write(`not ok - ${name}\n${error.stack}\n`); process.exitCode = 1; }
  }
  if (!process.exitCode) process.stdout.write(`${tests.length} site image checks passed\n`);
})();
