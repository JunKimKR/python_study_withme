// 화면 smoke e2e: node tests/e2e/smoke.mjs → 마지막 줄 "ALL PASS"면 성공.
// SHOTS_DIR 환경 변수가 있으면 라이트·다크·폰·PC 스크린샷을 그 폴더에 저장한다.
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { startServer } from "./server.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const SHOTS = process.env.SHOTS_DIR || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const DAY1_TITLE = "다시 시작: 환경 세팅과 진단";
const server = await startServer(8766);
const browser = await chromium.launch();
const failures = [];
const pageErrors = [];

async function open(hash, { date = "2026-12-07T08:00:00+09:00", width = 1280, height = 900, scheme = "light" } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, deviceScaleFactor: 1 });
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
  await context.addInitScript(() => { window.PYODIDE_BASE = "/vendor/pyodide/"; });
  const page = await context.newPage();
  page.on("pageerror", (e) => pageErrors.push(`${hash}: ${e.message}`));
  await page.clock.setFixedTime(new Date(date));
  await page.goto(`${server.base}/${hash}`);
  await page.waitForSelector("#app[data-view]", { timeout: 15000 });
  return { page, close: () => context.close() };
}

async function check(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    console.log(`ok   ${name} (${Date.now() - t0}ms)`);
  } catch (e) {
    failures.push(name);
    console.log(`FAIL ${name}: ${e && e.message ? e.message.split("\n")[0] : e}`);
  }
}
function expect(cond, msg) {
  if (!cond) throw new Error(msg);
}

try {
  await check("#today shows day 1 with every corner", async () => {
    const { page, close } = await open("#today");
    expect((await page.textContent("#cover-title")).trim() === DAY1_TITLE, "title");
    expect(await page.locator(".quiz-item").count() === 10, "10 quiz items");
    expect(await page.locator(".ex").count() === 9, "9 exercises");
    expect(await page.locator(".review").count() === 1, "1 review");
    expect(await page.locator(".example").count() >= 10, "examples");
    expect(await page.locator(".corner-nav button").count() === 5, "5 corner buttons");
    expect(await page.locator(".cal-grid .tile").count() === 50, "50 calendar tiles");
    expect(await page.locator(".cal-grid .tile.today").count() === 1, "one today tile");
    expect(await page.locator("main script").count() === 0, "no script from content");
    await close();
  });

  await check("#day-1 shows the same issue as #today", async () => {
    const { page, close } = await open("#day-1");
    expect((await page.textContent("#cover-title")).trim() === DAY1_TITLE, "title");
    expect(await page.getAttribute("#app", "data-view") === "issue", "view");
    await close();
  });

  await check("#archive lists 1 issue", async () => {
    const { page, close } = await open("#archive");
    expect(await page.locator(".archive-item").count() === 1, "1 item");
    expect(await page.getAttribute(".archive-item a", "href") === "#day-1", "link");
    await close();
  });

  await check("#map has 50 days and only day 1 is a link", async () => {
    const { page, close } = await open("#map");
    expect(await page.locator(".map-day").count() === 50, "50 days");
    expect(await page.locator(".map-day a").count() === 1, "1 link");
    expect(await page.getAttribute(".map-day a", "href") === "#day-1", "href");
    await close();
  });

  await check("#progress shows numbers", async () => {
    const { page, close } = await open("#progress");
    const values = await page.locator(".stat-value").allTextContents();
    expect(values.length >= 4 && values.every((v) => /\d/.test(v)), JSON.stringify(values));
    await close();
  });

  await check("a day without an issue says it is not out yet", async () => {
    const { page, close } = await open("#day-7");
    expect((await page.textContent("#app")).includes("아직"), "message");
    await close();
  });

  await check("12-09 with only day 1 shows 'today's issue in preparation'", async () => {
    const { page, close } = await open("#today", { date: "2026-12-09T08:00:00+09:00" });
    expect((await page.textContent("#app")).includes("오늘 호 준비 중"), "notice");
    expect((await page.textContent("#cover-title")).trim() === DAY1_TITLE, "latest issue");
    await close();
  });

  await check("before the start shows day 1 as a preview", async () => {
    const { page, close } = await open("#today", { date: "2026-12-05T20:00:00+09:00" });
    expect((await page.textContent("#app")).includes("미리"), "preview notice");
    await close();
  });

  for (const hash of ["#today", "#archive", "#map", "#progress"]) {
    await check(`360px wide ${hash} does not scroll sideways`, async () => {
      const { page, close } = await open(hash, { width: 360, height: 740 });
      const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      expect(sw <= cw, `scrollWidth ${sw} > clientWidth ${cw}`);
      await close();
    });
  }

  await check("screenshots (light, dark, phone, desktop)", async () => {
    for (const [name, opts] of [
      ["phone-light", { width: 390, height: 844, scheme: "light" }],
      ["phone-dark", { width: 390, height: 844, scheme: "dark" }],
      ["desktop-light", { width: 1280, height: 900, scheme: "light" }],
      ["desktop-dark", { width: 1280, height: 900, scheme: "dark" }],
    ]) {
      const { page, close } = await open("#today", opts);
      await page.waitForTimeout(1200);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/today-${name}.png`, fullPage: name.startsWith("desktop") ? false : false });
      await close();
    }
  });

  await check("no uncaught page errors", async () => {
    expect(pageErrors.length === 0, pageErrors.join(" | "));
  });
} catch (e) {
  failures.push("setup");
  console.log("FAIL setup:", e && e.message ? e.message : e);
} finally {
  await browser.close();
  server.stop();
}

if (failures.length) {
  console.log(`FAILED: ${failures.join(", ")}`);
  process.exit(1);
}
console.log("ALL PASS");
