// 화면 smoke e2e: node tests/e2e/smoke.mjs → 마지막 줄 "ALL PASS"면 성공.
// SHOTS_DIR 환경 변수가 있으면 라이트·다크·폰·PC 스크린샷을 그 폴더에 저장한다.
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { startServer, REPO } from "./server.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const SHOTS = process.env.SHOTS_DIR || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const DAY1_TITLE = "다시 시작: 환경 세팅과 진단";
const ISSUE1 = JSON.parse(readFileSync(join(REPO, "issues/day-01.json"), "utf8"));
const E1 = ISSUE1.exercises.find((e) => e.id === "e1");
const FIRST_EXAMPLE = ISSUE1.sections.flatMap((s) => s.blocks).find((b) => b.type === "code");
const DL_DIR = mkdtempSync(join(tmpdir(), "pd-smoke-"));
const Core = require(join(REPO, "assets/core.js"));
const CONFIG = JSON.parse(readFileSync(join(REPO, "src/config.json"), "utf8"));
// 매일 새 호가 붙어도 결과가 같도록, 페이지에는 기본으로 1일차만 있는 목록을 준다.
const MANIFEST = JSON.parse(readFileSync(join(REPO, "issues/manifest.json"), "utf8"));
const MANIFEST1 = { issues: MANIFEST.issues.filter((e) => e.day === 1) };
const server = await startServer(8766);
const browser = await chromium.launch();
const failures = [];
const pageErrors = [];

async function open(hash, { date = "2026-12-07T08:00:00+09:00", width = 1280, height = 900, scheme = "light", pyodideBase = "/vendor/pyodide/", blockStorage = false, storage = null, setup = null, manifest = MANIFEST1 } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, deviceScaleFactor: 1, acceptDownloads: true });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: server.base });
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
  await context.addInitScript((base) => { window.PYODIDE_BASE = base; }, pyodideBase);
  await context.route(/\/issues\/manifest\.json/, (r) => r.fulfill({ json: manifest }));
  if (blockStorage) {
    await context.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        configurable: true,
        get() { throw new DOMException("blocked for the test", "SecurityError"); },
      });
    });
  }
  if (storage) {
    await context.addInitScript((items) => {
      for (const [k, v] of Object.entries(items)) localStorage.setItem(k, v);
    }, storage);
  }
  if (setup) await setup(context);
  const page = await context.newPage();
  page.on("pageerror", (e) => pageErrors.push(`${hash}: ${e.message}`));
  await page.clock.setFixedTime(new Date(date));
  await page.goto(`${server.base}/${hash}`);
  await page.waitForSelector("#app[data-view]", { timeout: 15000 });
  return { page, context, close: () => context.close() };
}

const exSel = (eid) => `[data-eid="${eid}"]`;
const resultText = (page, eid) => page.textContent(`${exSel(eid)} .ex-result`);

// 채점 결과 상자가 '불러오는 중'이 아닌 최종 결과를 보여 줄 때까지 기다린다.
async function gradeAndWait(page, eid, timeout = 60000) {
  await page.click(`${exSel(eid)} [data-action="grade"]`);
  await page.waitForFunction((sel) => {
    const box = document.querySelector(`${sel} .ex-result`);
    const btn = document.querySelector(`${sel} [data-action="grade"]`);
    return box && !box.hidden && !btn.disabled && !box.textContent.includes("불러오는 중");
  }, exSel(eid), { timeout });
  return resultText(page, eid);
}

async function downloadLocal(page, eid) {
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 15000 }),
    page.click(`${exSel(eid)} [data-action="local"]`),
  ]);
  const path = join(DL_DIR, `${eid}-${Date.now()}-${download.suggestedFilename()}`);
  await download.saveAs(path);
  return { path, name: download.suggestedFilename(), text: readFileSync(path, "utf8") };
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
    expect(await page.locator(".cal-grid .tile.next").count() === 1, "one next tile");
    expect(await page.locator(".cal-week").count() === 0, "no weekday row");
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

  const DONE1 = { "pd:progress:day-01": JSON.stringify({ day: 1, done: true, doneOn: "2026-12-07" }) };

  await check("when every published issue is done, #today says so and shows the latest", async () => {
    const { page, close } = await open("#today", { storage: DONE1 });
    expect((await page.textContent("#app")).includes("나온 호를 모두 끝냈어요"), "notice");
    expect((await page.textContent("#cover-title")).trim() === DAY1_TITLE, "latest issue");
    await close();
  });

  await check("#today skips finished issues and shows the first unfinished one", async () => {
    const day2 = { ...ISSUE1, day: 2, date: "2026-12-08", kind: "weekday", title: "둘째 호 시험" };
    const manifest = { issues: [...MANIFEST1.issues, { ...MANIFEST1.issues[0], day: 2, date: "2026-12-08", kind: "weekday", title: "둘째 호 시험" }] };
    const setup = (context) => context.route(/\/issues\/day-02\.json/, (r) => r.fulfill({ json: day2 }));
    const { page, close } = await open("#today", { storage: DONE1, setup, manifest });
    expect((await page.textContent("#cover-title")).trim() === "둘째 호 시험", "first unfinished issue");
    expect(await page.locator('.cal-grid .tile.next[data-day="2"]').count() === 1, "next tile is day 2");
    expect((await page.textContent('a[data-nav="today"]')).trim() === "이어서", "nav label");
    await close();
  });

  const DATE_RE = /\d{4}년|\d{1,2}월 \d{1,2}일|[월화수목금토일]요일|4시 47분/;
  await check("the site shows no calendar dates", async () => {
    const { page, close } = await open("#today");
    const chrome = [await page.textContent(".cover"), await page.textContent(".site-foot"),
      ...(await page.locator(".notice").allTextContents())].join("\n");
    expect(!DATE_RE.test(chrome), `cover/footer: ${chrome.match(DATE_RE)}`);
    for (const [hash, view] of [["#archive", "archive"], ["#map", "map"], ["#progress", "progress"], ["#day-7", "missing"]]) {
      await page.evaluate((h) => { location.hash = h; }, hash);
      await page.waitForFunction((v) => document.querySelector("#app").dataset.view === v, view);
      const text = await page.textContent("#app");
      expect(!DATE_RE.test(text), `${hash}: ${text.match(DATE_RE)}`);
    }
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

  // ------------------------------------------------------------ 상호작용 (Task 8)

  await check("quiz: a right pick and a wrong pick show marks and explanations", async () => {
    const { page, close } = await open("#today");
    await page.click('.quiz-item[data-qid="q1"] .choice[data-index="0"]');
    const q1 = '.quiz-item[data-qid="q1"]';
    expect(await page.locator(`${q1} .choice.is-correct`).count() === 1, "q1 correct mark");
    expect((await page.textContent(`${q1} .q-feedback`)).includes("정답"), "q1 feedback");
    expect(await page.isVisible(`${q1} .q-explain`), "q1 explanation visible");
    await page.click('.quiz-item[data-qid="q2"] .choice[data-index="1"]');
    const q2 = '.quiz-item[data-qid="q2"]';
    expect(await page.locator(`${q2} .choice.is-wrong[data-index="1"]`).count() === 1, "q2 wrong mark on the pick");
    expect(await page.locator(`${q2} .choice.is-correct[data-index="0"]`).count() === 1, "q2 correct answer marked");
    expect((await page.textContent(`${q2} .q-feedback`)).includes("정답은"), "q2 feedback names the answer");
    expect(await page.isVisible(`${q2} .q-explain`), "q2 explanation visible");
    // 답한 문항의 보기는 aria-disabled라 Playwright가 기다리므로 force로 눌러 본다.
    await page.click('.quiz-item[data-qid="q2"] .choice[data-index="0"]', { force: true });
    expect(await page.locator(`${q2} .choice.is-wrong[data-index="1"]`).count() === 1, "first answer stays");
    expect((await page.textContent(`${q2} .q-feedback`)).includes("정답은"), "feedback unchanged");
    await close();
  });

  const R = await open("#today");
  try {
    await check("first run shows the loading text", async () => {
      await R.page.click(`${exSel("e1")} [data-action="grade"]`);
      await R.page.waitForFunction((sel) => (document.querySelector(`${sel} .ex-result`) || {}).textContent?.includes("파이썬 불러오는 중(처음 한 번, 약 12MB)"),
        exSel("e1"), { timeout: 3000 });
    });

    await check("starter code: failure count, public test code shown, hidden tests only counted", async () => {
      await R.page.waitForFunction((sel) => {
        const box = document.querySelector(`${sel} .ex-result`);
        return box && !box.textContent.includes("불러오는 중") && !document.querySelector(`${sel} [data-action="grade"]`).disabled;
      }, exSel("e1"), { timeout: 60000 });
      const text = await resultText(R.page, "e1");
      expect(text.includes("5개 중 5개 실패"), text);
      expect(text.includes("assert c_to_f(100) == 212"), "public test code shown");
      expect(text.includes("숨김 테스트 4개"), "hidden count shown");
      for (const t of E1.tests.filter((x) => x.hidden)) expect(!text.includes(t.code), `hidden code leaked: ${t.code}`);
    });

    await check("solution code passes", async () => {
      await R.page.fill(`${exSel("e1")} .editor`, E1.solution);
      const text = await gradeAndWait(R.page, "e1");
      expect(text.includes("전부 통과"), text);
    });

    await check("after a run, the solution opens at once", async () => {
      await R.page.click(`${exSel("e1")} [data-action="solution"]`);
      expect(await R.page.isVisible(`${exSel("e1")} .solution`), "solution visible");
    });

    await check("before any run, the solution needs '그래도 볼래요'", async () => {
      await R.page.click(`${exSel("e2")} [data-action="solution"]`);
      expect(!(await R.page.isVisible(`${exSel("e2")} .solution`)), "solution must stay hidden");
      await R.page.click(`${exSel("e2")} button:has-text("그래도 볼래요")`);
      expect(await R.page.isVisible(`${exSel("e2")} .solution`), "solution visible after 그래도 볼래요");
    });

    await check("an infinite loop stops after 5 seconds and the next run is normal", async () => {
      await R.page.fill(`${exSel("e1")} .editor`, "def c_to_f(c):\n    while True:\n        pass\n\nc_to_f(1)\n");
      const t0 = Date.now();
      const text = await gradeAndWait(R.page, "e1", 20000);
      expect(text.includes("5초를 넘겨서 멈췄어요"), text);
      expect(Date.now() - t0 < 12000, `took ${Date.now() - t0}ms`);
      await R.page.fill(`${exSel("e1")} .editor`, E1.solution);
      const again = await gradeAndWait(R.page, "e1");
      expect(again.includes("전부 통과"), again);
    });

    await check("running an example shows its output", async () => {
      const fig = R.page.locator(".example").first();
      await fig.locator('[data-action="run-example"]').click();
      await R.page.waitForFunction(() => {
        const box = document.querySelector(".example .io-actual");
        return box && !box.hidden && !box.textContent.includes("불러오는 중") && box.textContent.length > 0;
      }, null, { timeout: 30000 });
      const text = await fig.locator(".io-actual").textContent();
      expect(text.includes(FIRST_EXAMPLE.expected.split("\n")[0]), text);
    });

    await check("local file: the download passes with python3 and the copy button gives the same text", async () => {
      await R.page.fill(`${exSel("e1")} .editor`, E1.solution);
      const good = await downloadLocal(R.page, "e1");
      expect(good.name.endsWith(".py"), good.name);
      const ok = spawnSync("python3", ["-I", good.path], { cwd: DL_DIR, encoding: "utf8", timeout: 20000 });
      expect(ok.status === 0, `exit ${ok.status}: ${ok.stdout}${ok.stderr}`);
      await R.page.click(`${exSel("e1")} [data-action="copy"]`);
      await R.page.waitForFunction((sel) => (document.querySelector(`${sel} .ex-note`) || {}).textContent?.includes("복사"), exSel("e1"), { timeout: 5000 });
      const copied = await R.page.evaluate(() => navigator.clipboard.readText());
      expect(copied === good.text, "copied text differs from the downloaded file");
      await R.page.fill(`${exSel("e1")} .editor`, E1.starter);
      const bad = await downloadLocal(R.page, "e1");
      const fail = spawnSync("python3", ["-I", bad.path], { cwd: DL_DIR, encoding: "utf8", timeout: 20000 });
      expect(fail.status === 1, `starter should exit 1, got ${fail.status}`);
    });
  } finally {
    await R.close();
  }

  await check("bad Pyodide base: a banner shows, the quiz and local file keep working", async () => {
    const { page, close } = await open("#today", { pyodideBase: "/nope/" });
    const text = await gradeAndWait(page, "e1", 20000);
    expect(text.includes("불러오지 못해"), text);
    await page.waitForSelector("#runner-banner", { state: "visible", timeout: 5000 });
    expect((await page.textContent("#runner-banner")).includes("파이썬을 불러오지 못했어요"), "banner text");
    await page.click('.quiz-item[data-qid="q1"] .choice[data-index="0"]');
    expect(await page.isVisible('.quiz-item[data-qid="q1"] .q-explain'), "quiz still works");
    const file = await downloadLocal(page, "e1");
    expect(file.text.includes("def c_to_f"), "local file still works");
    await close();
  });

  // ------------------------------------------------------------ 저장·진도·학습 보고 (Task 9)

  await check("code and attempts survive a reload", async () => {
    const { page, close } = await open("#today");
    const mine = E1.solution + "# 내가 쓴 코드\n";
    await page.fill(`${exSel("e1")} .editor`, mine);
    expect((await gradeAndWait(page, "e1")).includes("전부 통과"), "graded");
    await page.waitForTimeout(1200); // 800ms 뒤에 저장된다
    await page.reload();
    await page.waitForSelector("#app[data-view]", { timeout: 15000 });
    expect(await page.inputValue(`${exSel("e1")} .editor`) === mine, "code kept");
    expect((await page.textContent(`${exSel("e1")} .ex-attempts`)).includes("시도 1회"), "attempts kept");
    await page.click(`${exSel("e1")} [data-action="solution"]`);
    expect(await page.isVisible(`${exSel("e1")} .solution`), "solution opens after a reload (the run counted)");
    await close();
  });

  await check("blocked storage: says '이번 방문에만 저장돼요' and everything still works", async () => {
    const { page, close } = await open("#today", { blockStorage: true });
    expect((await page.textContent("#app")).includes("이번 방문에만 저장돼요"), "memory-mode notice");
    await page.click('.quiz-item[data-qid="q1"] .choice[data-index="0"]');
    expect(await page.isVisible('.quiz-item[data-qid="q1"] .q-explain'), "quiz works");
    await page.fill(`${exSel("e1")} .editor`, E1.solution);
    expect((await gradeAndWait(page, "e1")).includes("전부 통과"), "grading works");
    await page.check("#fb-done");
    await page.click('a[data-nav="progress"]');
    await page.waitForSelector('#app[data-view="progress"]');
    expect((await page.locator(".stat-value").first().textContent()).startsWith("1"), "done counted in memory");
    expect((await page.textContent("#app")).includes("이번 방문에만 저장돼요"), "notice on the progress page");
    await close();
  });

  await check("feedback fills the report link and done shows on #progress", async () => {
    const { page, close } = await open("#today");
    await page.check('input[name="rating"][value="4"]');
    await page.fill("#fb-minutes", "170");
    await page.fill("#fb-note", "슬라이싱 끝 번호가 헷갈려요");
    await page.fill("#fb-error", "q3 해설 오타");
    const expected = Core.reportIssueUrl({
      repo: CONFIG.repo, day: 1, title: DAY1_TITLE,
      stats: Core.dayStats(ISSUE1, {}),
      feedback: { rating: 4, minutes: 170, note: "슬라이싱 끝 번호가 헷갈려요", errorReport: "q3 해설 오타" },
    });
    const href = await page.getAttribute(".report-link", "href");
    expect(href === expected, `href differs:\n${decodeURIComponent(href)}\n---\n${decodeURIComponent(expected)}`);
    await page.click('.quiz-item[data-qid="q1"] .choice[data-index="0"]');
    const after = decodeURIComponent(await page.getAttribute(".report-link", "href"));
    expect(after.includes("퀴즈: 1/10"), "quiz result reaches the report link");
    await page.check("#fb-done");
    await page.click('a[data-nav="progress"]');
    await page.waitForSelector('#app[data-view="progress"]');
    expect((await page.locator(".stat-value").first().textContent()).startsWith("1"), "1 done issue");
    expect((await page.locator(".stat-value").nth(1).textContent()).startsWith("1"), "streak counts the day it was finished");
    expect((await page.textContent("#app")).includes("기기마다 따로 저장돼요"), "device note");
    await page.waitForTimeout(1200);
    await page.reload();
    await page.waitForSelector('#app[data-view="progress"]', { timeout: 15000 });
    expect((await page.locator(".stat-value").first().textContent()).startsWith("1"), "done survives a reload");
    await page.click('a[data-nav="today"]');
    await page.waitForSelector('#app[data-view="issue"]');
    expect(await page.isChecked('input[name="rating"][value="4"]'), "rating kept");
    expect(await page.inputValue("#fb-note") === "슬라이싱 끝 번호가 헷갈려요", "note kept");
    expect(await page.locator(".cal-grid .tile.done").count() === 1, "calendar shows the done day");
    await close();
  });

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
