"use strict";
// The desktop header reaches every public menu item (coloured icon tabs, a search form, saved, trip button) in real Chrome,
// Thai and English, 900-1920 px, with nothing cut off or overlapping; below 900 px the mobile menus are unchanged.
// NAV_SHOTS=<folder> also saves screenshots. All outside requests are blocked.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { withCdpBrowser } = require("./test-admin-reviews-cdp.js");

const PUBLIC = path.join(__dirname, "..", "public");
const browser = [process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Google/Chrome/Application/chrome.exe"),
  process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Microsoft/Edge/Application/msedge.exe")].find((p) => p && fs.existsSync(p));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const HREFS = ["index.html", "places.html", "routes.html", "map.html", "products.html", "events.html", "gallery.html", "about.html"];

(async () => {
  if (!browser) throw new Error("Chrome or Edge is required");
  const server = http.createServer((req, res) => {
    const file = path.join(PUBLIC, path.normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)));
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" }); fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    await withCdpBrowser(browser, { timeoutMs: 20000, commandTimeoutMs: 60000 }, async (session) => {
      await session.send("Page.enable"); await session.send("Runtime.enable");
      await session.send("Fetch.enable", { patterns: [{ urlPattern: "https://*" }] });
      session.waitForEvent("Fetch.requestPaused", (event) => { session.send("Fetch.failRequest", { requestId: event.requestId, errorReason: "Failed" }).catch(() => {}); return false; }, 600000).catch(() => {});
      const run = async (expression) => { const r = await session.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails.exception)); return r.result.value; };
      const open = async (page, width) => {
        await session.send("Emulation.setDeviceMetricsOverride", { width, height: 720, deviceScaleFactor: 1, mobile: false });
        await session.send("Page.navigate", { url: base + page });
        for (let i = 0; i < 400; i += 1) { if (await run(`document.readyState === "complete" && location.pathname === ${JSON.stringify(page)} && Boolean(document.querySelector(".site-nav a"))`).catch(() => false)) break; await new Promise((r) => setTimeout(r, 25)); }
        await run("document.fonts.ready.then(() => true)");
      };
      const shot = async (name) => { if (process.env.NAV_SHOTS) fs.writeFileSync(path.join(process.env.NAV_SHOTS, "nav-" + name + ".png"), Buffer.from((await session.send("Page.captureScreenshot", { format: "png" })).data, "base64")); };
      const lang = (code) => run(`document.querySelector('.header-language-switcher [data-lang="${code}"]').click()`);
      const state = () => run(`(() => { const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width }; };
        const links = [...document.querySelectorAll(".site-nav a")], header = document.querySelector(".site-header");
        return { hrefs: links.map((a) => a.getAttribute("href")), text: links.map((a) => a.textContent.trim()), boxes: links.map(box), clipped: links.filter((a) => a.scrollWidth > a.clientWidth + 1).length,
          brand: box(document.querySelector(".brand")), cta: box(document.querySelector(".site-header__cta")), lang: box(document.querySelector(".header-language-switcher")), search: box(document.querySelector(".site-search")), saved: box(document.querySelector(".site-header__saved")), hint: document.querySelector(".site-search input").placeholder, tones: new Set(links.map((a) => getComputedStyle(a.firstElementChild).backgroundColor)).size, header: box(header), varHeight: parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-height")),
          active: links.filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.getAttribute("href")), page: document.documentElement.scrollWidth <= innerWidth, inner: innerWidth }; })()`);
      for (const page of ["/index.html", "/map.html"]) for (const width of [900, 1024, 1199, 1285, 1536, 1920]) for (const code of ["th", "en"]) {
        await open(page, width); await lang(code); const s = await state(), where = `${page} ${width} ${code}`;
        assert.deepEqual(s.hrefs, HREFS, where); assert.ok(s.text.every(Boolean) && s.text.every((t) => !t.includes("nav")), where + " " + s.text);
        assert.equal(s.page, true, where + ": no sideways scrolling"); assert.equal(s.clipped, 0, where);
        s.boxes.forEach((b, i) => { assert.ok(b.w > 0 && b.l >= 0 && b.r <= s.inner, `${where}: ${s.text[i]} is on the screen (${b.l}-${b.r})`); assert.equal(Math.round(b.t), Math.round(s.boxes[0].t), where + ": one row"); if (i) assert.ok(b.l >= s.boxes[i - 1].r - 0.5, `${where}: ${s.text[i]} does not overlap`); });
        assert.ok(s.boxes[0].t >= s.brand.b - 6 && s.boxes[0].b <= s.header.b, where + ": the menu is below the logo, inside the header");
        assert.ok(s.brand.r <= s.search.l && s.search.w >= 190 && s.search.r <= s.saved.l && s.saved.w >= 44 && s.saved.r <= s.cta.l && s.cta.w > 0 && s.cta.r <= s.lang.l && s.lang.r <= s.inner, where + ": logo, search, saved, trip button, language"); assert.ok(s.search.b <= s.boxes[0].t, where); assert.match(s.hint, code === "th" ? /ค้นหาสถานที่/ : /Search places/); assert.equal(s.tones, 6, where + ": five colours and the open page");
        assert.ok(Math.abs(s.header.b - s.header.t - s.varHeight) <= 2, `${where}: --header-height matches (${s.header.b - s.header.t})`);
        if (code === "th" || width === 900) await shot(page.slice(1, -5) + "-" + width + "-" + code);
      }
      for (const [page, href] of [["/gallery.html", "gallery.html"], ["/product-detail.html", "products.html"], ["/about.html", "about.html"]]) { await open(page, 1285); assert.deepEqual((await state()).active, [href], page); }
      const current = () => run(`[...document.querySelectorAll(".site-header a[aria-current=page]")].map((a) => a.getAttribute("href"))`);
      for (const [page, href] of [["/favorites.html", "favorites.html"], ["/trip-planner.html", "trip-planner.html"]]) { await open(page, 1285); assert.deepEqual(await current(), [href], page); }
      await open("/index.html", 1285);
      await run(`(() => { document.querySelector(".site-search input").value = "น้ำผึ้ง"; document.querySelector(".site-search__submit").click(); })()`);
      for (let i = 0; i < 200 && !await run(`location.pathname === "/search.html" && Boolean(document.querySelector("[data-search-input]"))`).catch(() => false); i += 1) await new Promise((r) => setTimeout(r, 25));
      await new Promise((r) => setTimeout(r, 300)); assert.equal(await run(`document.querySelector("[data-search-input]").value`), "น้ำผึ้ง", "the header search opens the search page with the word");
      await open("/index.html", 390);
      assert.deepEqual(await run(`[".site-search", ".site-header__saved", ".site-header__cta"].map((s) => getComputedStyle(document.querySelector(s)).display)`), ["none", "none", "none"]);
      assert.deepEqual(await run(`[getComputedStyle(document.querySelector(".site-nav")).display, document.querySelectorAll(".mobile-drawer__nav a").length, document.querySelectorAll(".bottom-nav a").length, getComputedStyle(document.documentElement).getPropertyValue("--header-height").trim()]`), ["none", 7, 4, "68px"]);
      await shot("index-390");
    });
    console.log("Desktop navigation browser check passed.");
  } finally { server.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
