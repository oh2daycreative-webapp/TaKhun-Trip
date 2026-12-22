"use strict";
// Route editor, stops and "ค้นหาสถานที่" (owner request 22 Dec 2026) on the REAL routes.html + admin-routes.js in
// headless Chrome. Only the session scripts and the API client are stubbed (the API stub filters like
// AdminPlaceService_buildList_). Checks: Thai place names instead of ids, the route name instead of "ROUTE-001 · …",
// Enter searches (it used to save the route), searching is not an edit, only usable places are offered.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { withCdpBrowser } = require("./test-admin-reviews-cdp.js");
const PUBLIC = path.join(__dirname, "..", "public");
const browser = [process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Google/Chrome/Application/chrome.exe"),
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe"),
  process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Microsoft/Edge/Application/msedge.exe")].find((p) => p && fs.existsSync(p));
assert.ok(browser, "Chrome or Edge is required");

const LONG = "PLC-23f91739-de8c-4f07-8705-11d88ee1b739", LAKE = "PLC-434d36e8-dd78-4e33-aa5f-a6d9ce43e933";
const api = `(() => {
  const places = [["BTK-001", "เขื่อนรัชชประภา", "published", "บ้านตาขุน"], ["${LONG}", "ภูเขารูปหัวใจ", "published", "บ้านตาขุน"], ["${LAKE}", "จุดชมวิว", "published", "คีรีรัฐนิคม"], ["PLC-same", "จุดชมวิว", "published", "พนม"],
    ["PLC-draft", "ร่างสถานที่", "draft", "พนม"], ["PLC-old", "สถานที่เก่า", "archived", "พนม"]].map(([place_id, name_th, status, district]) => ({ place_id, name_th, name_en: "", status, area_summary: { district, province: "สุราษฎร์ธานี" } }));
  const stop = (n, place_id) => ({ route_place_id: "REL-" + n, place_id, day_number: 1, stop_order: n, start_time: "", end_time: "", note_th: "", note_en: "", status: "published" });
  let route = { route_id: "ROUTE-001", status: window.__status || "published", revision: "r1", created_at: "", updated_at: "", content: { name_th: "เส้นทางหัวใจแห่งขุนเขา", name_en: "", slug: "heart", short_description_th: "สั้น", short_description_en: "", description_th: "ยาว", description_en: "", duration: "1 วัน", travel_style: "", cover_image_url: "", map_focus_lat: "", map_focus_lng: "", is_featured: true, sort_order: 1 }, stops: [stop(1, "${LONG}"), stop(2, window.__second || "BTK-001")] };
  window.calls = []; window.saves = []; window.confirms = []; window.confirm = (text) => { confirms.push(text); return true; };
  window.TakhunAdminApi = {
    getRoutes: async () => ({ items: [{ route_id: route.route_id, status: route.status, name_th: route.content.name_th, travel_style: "", updated_at: "" }], page: 1, page_size: 20, total: 1, total_pages: 1 }),
    getRouteDetail: async () => JSON.parse(JSON.stringify(route)),
    getPlaces: async (_t, p) => { calls.push(p); if (window.failPlaces) throw Object.assign(new Error("x"), { code: "NETWORK_ERROR" });
      const k = (p.keyword || "").toLowerCase();
      const all = places.filter((i) => (p.status === "all" || (p.status ? i.status === p.status : i.status !== "archived")) && (!k || [i.name_th, i.area_summary.district].some((v) => v.includes(k))));
      const size = window.pageSize || p.page_size, from = (p.page - 1) * size;
      return { items: all.slice(from, from + size), page: p.page, page_size: size, total: all.length, total_pages: Math.ceil(all.length / size) }; },
    updateRoute: async (_t, p) => { saves.push(p); route = { ...route, content: p.content || route.content, stops: p.stops || route.stops, status: p.status || route.status }; return { route_id: route.route_id, status: route.status, revision: "r2", audit_status: "recorded" }; }
  };
})();`;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".svg": "image/svg+xml" };
function startServer() {
  const server = http.createServer((request, response) => {
    const name = new URL(request.url, "http://x").pathname;
    const stub = name.endsWith("/admin-api.js") ? api : name.endsWith("/admin-auth.js") ? `window.TakhunAdminAuth={readSession:()=>({token:"t",role:"super_admin"})};`
      : name.endsWith("/admin-shell.js") ? `window.TakhunAdminShell={init:async()=>{document.querySelector("[data-admin-guard]").hidden=true;document.body.classList.remove("admin-auth-pending");for(const s of ["[data-admin-shell]","[data-admin-content]"].concat(innerWidth>=900?["[data-admin-sidebar]"]:[])){const n=document.querySelector(s);n.hidden=false;n.removeAttribute("aria-hidden");}return{status:"authenticated",admin:{role:"super_admin"}};}};`
        : name.endsWith("/admin-place-uploads.js") ? "" : null;
    const file = path.join(PUBLIC, path.normalize(name));
    if (stub === null && (!file.startsWith(PUBLIC) || !fs.existsSync(file))) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    response.end(stub === null ? fs.readFileSync(file) : stub);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

(async () => {
  const server = await startServer();
  const base = "http://127.0.0.1:" + server.address().port;
  let failed = 0;
  try {
    await withCdpBrowser(browser, { timeoutMs: 20000, commandTimeoutMs: 60000 }, async (session) => {
      await session.send("Page.enable"); await session.send("Runtime.enable");
      const run = async (expression) => { const r = await session.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails.exception)); return r.result.value; };
      const until = async (expression) => { for (let i = 0; i < 100; i += 1) { if (await run(`Boolean(${expression})`).catch(() => false)) return; await new Promise((r) => setTimeout(r, 30)); } throw new Error("timed out: " + expression); };
      const settle = () => new Promise((r) => setTimeout(r, 150));
      const key = async (name) => { for (const type of ["keyDown", "keyUp"]) await session.send("Input.dispatchKeyEvent", { type, key: name, code: name, windowsVirtualKeyCode: 13, text: type === "keyDown" ? "\r" : undefined }); };
      const type = async (text) => { await run(`(() => { const k = document.querySelector("[data-route-place-keyword]"); k.focus(); k.select(); })()`); await session.send("Input.insertText", { text }); };
      const labels = () => run(`[...document.querySelectorAll(".admin-routes__stop select")].map((s) => s.options[s.selectedIndex].textContent)`);
      const results = () => run(`[...document.querySelector("[data-route-place-results]").options].map((o) => o.textContent)`);
      const status = () => run(`document.querySelector("[data-route-place-status]").textContent`);
      let preload = null;
      const open = async (setup = "", width = 1280) => {
        if (preload) await session.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: preload });
        preload = (await session.send("Page.addScriptToEvaluateOnNewDocument", { source: "addEventListener('beforeunload', (e) => e.stopImmediatePropagation(), true);" + setup })).identifier;
        await session.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 900, screenWidth: width, screenHeight: 900 });
        await session.send("Page.navigate", { url: base + "/admin/routes.html" });
        await until(`document.readyState === "complete" && document.querySelector("[data-route-list] button")`);
        await run(`document.querySelector("[data-route-list] button").click()`);
        await until(`document.querySelectorAll(".admin-routes__stop").length === 2`); await settle();
      };
      const shot = async (name) => { if (process.env.ROUTE_SHOTS) fs.writeFileSync(path.join(process.env.ROUTE_SHOTS, name + ".png"), Buffer.from((await session.send("Page.captureScreenshot", { format: "png" })).data, "base64")); };
      const test = async (name, body) => { try { await body(); process.stdout.write("ok - " + name + "\n"); } catch (error) { failed += 1; process.stderr.write("not ok - " + name + "\n" + String(error.message).split("\n").slice(0, 12).join("\n") + "\n"); } };

      await test("stops show Thai names, never ids; same names are told apart by district", async () => {
        await open();
        assert.deepEqual(await labels(), ["ภูเขารูปหัวใจ", "เขื่อนรัชชประภา"]);
        const all = await run(`[...document.querySelector(".admin-routes__stop select").options].map((o) => o.textContent)`);
        assert.deepEqual(all.slice().sort(), ["ภูเขารูปหัวใจ", "เขื่อนรัชชประภา", "จุดชมวิว (คีรีรัฐนิคม)", "จุดชมวิว (พนม)"].sort());
        await run(`document.querySelector("[data-route-stops-fields]").scrollIntoView({ behavior: "instant" })`); await shot("editor-stops");
      });
      await test("the heading shows the route name, not ROUTE-001; the status stays as a badge", async () => {
        const identity = await run(`document.querySelector("[data-route-identity]").innerText`);
        assert.match(identity, /เส้นทางหัวใจแห่งขุนเขา/); assert.doesNotMatch(identity, /ROUTE-001/); assert.match(identity, /เผยแพร่/);
      });
      await test("Enter in the search box searches and does not save the route", async () => {
        await open(); await type("หัวใจ"); await key("Enter"); await settle();
        assert.equal(await run("saves.length"), 0, "the route was saved by pressing Enter");
        assert.deepEqual(await results(), ["ภูเขารูปหัวใจ"]);
      });
      await test("searching is not an edit: no unsaved-changes question afterwards", async () => {
        await open(); await type("หัวใจ"); await run(`document.querySelector("[data-route-place-search]").click()`); await settle();
        await run(`document.querySelector("[data-route-back]").click()`);
        assert.deepEqual(await run("confirms"), []);
      });
      await test("nothing found: says so", async () => {
        await open(); await type("ไม่มีจริง"); await run(`document.querySelector("[data-route-place-search]").click()`); await settle();
        assert.match(await status(), /ไม่พบสถานที่/);
      });
      await test("a published route offers published places only; a draft route also drafts, never archived ones", async () => {
        await open(); assert.ok(!(await results()).some((t) => /ร่าง|เก่า/.test(t)) && (await results()).length === 4, JSON.stringify(await results()));
        await open(`window.__status = "draft"`); const list = await results();
        assert.ok(list.includes("ร่างสถานที่ (ฉบับร่าง)") && !list.some((t) => /เก่า/.test(t)), JSON.stringify(list));
      });
      await test("add, change and save: the right ids are sent and names stay clean", async () => {
        await open(); await type("จุดชมวิว"); await key("Enter"); await settle();
        await run(`(() => { const r = document.querySelector("[data-route-place-results]"); r.value = "${LAKE}"; document.querySelector("[data-route-add-stop]").click(); })()`);
        assert.match(await status(), /เพิ่ม.*จุดชมวิว/);
        await run(`document.querySelector("[data-route-add-stop]").click()`); assert.match(await status(), /ซ้ำ/);
        await run(`(() => { const s = document.querySelectorAll(".admin-routes__stop select")[2]; s.value = "PLC-same"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
        assert.deepEqual(await labels(), ["ภูเขารูปหัวใจ", "เขื่อนรัชชประภา", "จุดชมวิว (พนม)"]);
        await run(`[...document.querySelectorAll(".admin-routes__stop")][2].querySelector(".admin-routes__stop-actions button").click()`);
        assert.deepEqual(await labels(), ["ภูเขารูปหัวใจ", "จุดชมวิว (พนม)", "เขื่อนรัชชประภา"]);
        await run(`document.querySelector("[data-route-save]").click()`); await until("saves.length === 1"); await settle();
        assert.deepEqual(await run(`saves[0].stops.map((s) => [s.place_id, s.stop_order, s.route_place_id])`), [[LONG, 1, "REL-1"], ["PLC-same", 2, ""], ["BTK-001", 3, "REL-2"]]);
        assert.deepEqual(await labels(), ["ภูเขารูปหัวใจ", "จุดชมวิว (พนม)", "เขื่อนรัชชประภา"], "names after the save");
      });
      await test("a stop whose place was archived later is still named, and marked", async () => {
        await open(`window.__second = "PLC-old"`); assert.deepEqual(await labels(), ["ภูเขารูปหัวใจ", "สถานที่เก่า (เก็บถาวร)"]);
      });
      await test("many pages of places are all read; next page works", async () => {
        await open("window.pageSize = 2"); assert.deepEqual(await labels(), ["ภูเขารูปหัวใจ", "เขื่อนรัชชประภา"]);
        await type(""); await key("Enter"); await settle(); const first = await results();
        await run(`document.querySelector("[data-route-place-next]").click()`); await settle();
        assert.equal(first.length, 2); assert.notDeepEqual(await results(), first); assert.match(await status(), /หน้า 2 จาก 2/);
      });
      await test("names cannot be loaded: the editor still works and says so", async () => {
        await open("window.failPlaces = true"); assert.match((await labels())[0], /PLC-23f9/); assert.match(await status(), /โหลดชื่อสถานที่ไม่สำเร็จ/);
        await run(`document.querySelector("[data-route-save]").click()`); await until("saves.length === 1");
        assert.equal(await run("saves[0].stops[0].place_id"), LONG);
      });
      await test("360 px: no sideways scrolling", async () => { await open("", 360); assert.ok(await run("document.documentElement.scrollWidth <= innerWidth")); await run(`document.querySelector("[data-route-stops-fields]").scrollIntoView({ behavior: "instant" })`); await shot("editor-360"); });
    });
  } finally { server.close(); }
  if (failed) { process.stderr.write(failed + " route editor checks failed\n"); process.exit(1); }
  process.stdout.write("Route editor places browser check passed.\n");
})().catch((error) => { process.stderr.write(error.stack + "\n"); process.exit(1); });
