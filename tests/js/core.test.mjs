import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const PDCore = require("../../assets/core.js");
const ROOT = new URL("../../", import.meta.url);
const cfg = JSON.parse(readFileSync(new URL("src/config.json", ROOT), "utf8"));
const harnessSrc = readFileSync(new URL("tools/harness.py", ROOT), "utf8");

const entry = (day, date, extra = {}) => ({ day, date, title: `${day}일차`, kind: "weekday", part: 1, minutes: 180, required: 8, published_at: `${date}T04:50:00+09:00`, ...extra });

// --- 날짜 ---

test("dayDate follows the calendar", () => {
  assert.equal(PDCore.dayDate(cfg, 1), "2026-12-07");
  assert.equal(PDCore.dayDate(cfg, 26), "2027-01-01");
  assert.equal(PDCore.dayDate(cfg, 50), "2027-01-25");
});

test("dayDate and dayForDate respect skip_dates", () => {
  const skipped = { ...cfg, skip_dates: ["2026-12-09"] };
  assert.equal(PDCore.dayDate(skipped, 2), "2026-12-08");
  assert.equal(PDCore.dayDate(skipped, 3), "2026-12-10");
  assert.equal(PDCore.dayForDate(skipped, "2026-12-09"), null);
  assert.equal(PDCore.dayForDate(skipped, "2026-12-10"), 3);
});

test("dayForDate outside the run is null", () => {
  assert.equal(PDCore.dayForDate(cfg, "2026-12-06"), null);
  assert.equal(PDCore.dayForDate(cfg, "2026-12-07"), 1);
  assert.equal(PDCore.dayForDate(cfg, "2027-01-25"), 50);
  assert.equal(PDCore.dayForDate(cfg, "2027-01-26"), null);
});

test("todayISO uses Korean time", () => {
  assert.equal(PDCore.todayISO(new Date("2026-12-06T16:30:00Z")), "2026-12-07");
  assert.equal(PDCore.todayISO(new Date("2026-12-06T14:59:00Z")), "2026-12-06");
});

test("koreanDate formats month, day and weekday", () => {
  assert.equal(PDCore.koreanDate("2026-12-07"), "12월 7일(월)");
  assert.equal(PDCore.koreanDate("2027-01-01"), "1월 1일(금)");
});

// --- 오늘 호 ---

test("currentIssue picks the latest issue up to today", () => {
  const manifest = { issues: [entry(1, "2026-12-07"), entry(2, "2026-12-08")] };
  assert.deepEqual(PDCore.currentIssue(manifest, "2026-12-09"), { entry: manifest.issues[1], isToday: false, upcoming: false });
  assert.deepEqual(PDCore.currentIssue(manifest, "2026-12-08"), { entry: manifest.issues[1], isToday: true, upcoming: false });
  assert.equal(PDCore.currentIssue({ issues: [] }, "2026-12-09"), null);
  assert.equal(PDCore.currentIssue(null, "2026-12-09"), null);
});

test("currentIssue before the start shows the first issue as upcoming", () => {
  const manifest = { issues: [entry(1, "2026-12-07")] };
  assert.deepEqual(PDCore.currentIssue(manifest, "2026-12-05"), { entry: manifest.issues[0], isToday: false, upcoming: true });
});

// --- 진도 집계 ---

const prog = (done, extra = {}) => ({ done, quiz: {}, ex: {}, rating: null, minutes: null, ...extra });

test("aggregate counts done days and streak from the latest issue", () => {
  const manifest = { issues: [entry(1, "2026-12-07"), entry(2, "2026-12-08"), entry(3, "2026-12-09")] };
  const agg = PDCore.aggregate({ 1: prog(true), 2: prog(true), 3: prog(false) }, manifest);
  assert.equal(agg.doneDays, 2);
  assert.equal(agg.streak, 0);
});

test("aggregate streak skips today's unfinished issue when today is given", () => {
  const manifest = { issues: [entry(1, "2026-12-07"), entry(2, "2026-12-08"), entry(3, "2026-12-09")] };
  const byDay = { 1: prog(false), 2: prog(true), 3: prog(false) };
  assert.equal(PDCore.aggregate(byDay, manifest, "2026-12-09").streak, 1);
  assert.equal(PDCore.aggregate(byDay, manifest, "2026-12-10").streak, 0);
  assert.equal(PDCore.aggregate({ ...byDay, 3: prog(true) }, manifest, "2026-12-09").streak, 2);
});

test("aggregate sums exercises, quiz and minutes", () => {
  const manifest = { issues: [entry(1, "2026-12-07", { required: 8 }), entry(2, "2026-12-08", { required: 6 })] };
  const byDay = {
    1: prog(true, { minutes: 170, ex: { e1: { passed: true, attempts: 2 }, e2: { passed: false, attempts: 1 }, e3: { passed: false, attempts: 0 } },
                    quiz: { q1: { pick: 0, correct: true }, q2: { pick: 1, correct: false } } }),
    2: prog(false, { minutes: 30, ex: { e1: { passed: true, attempts: 1 } }, quiz: { q1: { pick: 2, correct: true } } }),
    9: prog(true, { minutes: 999 }),  // manifest에 없는 날은 세지 않는다
  };
  const agg = PDCore.aggregate(byDay, manifest);
  assert.deepEqual(agg, { doneDays: 1, streak: 0, passed: 2, attempted: 3, totalRequired: 14, minutes: 200, quizCorrect: 2, quizAnswered: 3 });
});

test("dayStats summarises one issue for the report", () => {
  const issue = {
    quiz: { items: [{ id: "q1" }, { id: "q2" }, { id: "q3" }] },
    exercises: [{ id: "e1", optional: false }, { id: "e2", optional: false }, { id: "e9", optional: true }],
    review: { id: "r1" },
  };
  const progress = prog(false, {
    quiz: { q1: { pick: 0, correct: true }, q3: { pick: 1, correct: false } },
    ex: { e1: { passed: true, attempts: 1 }, e9: { passed: true, attempts: 3 }, r1: { passed: false, attempts: 2 } },
  });
  assert.deepEqual(PDCore.dayStats(issue, progress), {
    quizCorrect: 1, quizTotal: 3, passed: 2, total: 3, requiredPassed: 1, requiredTotal: 2, review: "미통과",
  });
  assert.equal(PDCore.dayStats({ ...issue, review: null }, null).review, "없음");
  assert.equal(PDCore.dayStats(issue, null).review, "시도 안 함");
});

// --- 로컬에서 풀기 파일 ---

const runPython = (src) => spawnSync("python3", ["-"], { input: src, encoding: "utf8", timeout: 20000 });

test("buildLocalFile runs: solution exits 0, starter exits 1", () => {
  const ex = {
    id: "e1", title: "두 배",
    tests: [
      { code: "assert double(2) == 4", hidden: false },
      { code: "assert double(0) == 0", hidden: true },
      { code: "assert double(-3) == -6", hidden: true },
      { code: String.raw`assert double('a"b\\c') == 'a"b\\ca"b\\c'`, hidden: true },
    ],
  };
  const good = runPython(PDCore.buildLocalFile({ day: 3, ex, code: "def double(x):\n    return x * 2\n", harnessSrc }));
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.ok(good.stdout.includes("4/4 통과"), good.stdout);
  const bad = runPython(PDCore.buildLocalFile({ day: 3, ex, code: "def double(x):\n    pass\n", harnessSrc }));
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.ok(bad.stdout.includes("0/4 통과"), bad.stdout);
});

test("buildLocalFile puts the user's code first with a header", () => {
  const ex = { id: "e2", title: "제목", tests: [{ code: "assert True", hidden: false }] };
  const src = PDCore.buildLocalFile({ day: 12, ex, code: "x = 1\n", harnessSrc });
  assert.ok(src.startsWith("# 파이썬 데일리 12일차 · e2 제목\n"), src.slice(0, 80));
  assert.ok(src.indexOf("x = 1") < src.indexOf("def local_main"));
  assert.ok(src.trimEnd().endsWith("raise SystemExit(local_main(globals(), TESTS))"));
});

// --- 학습 보고 ---

const report = (feedback = {}) => PDCore.reportIssueUrl({
  repo: "JunKimKR/python_study_withme", day: 3, title: "조건과 반복",
  stats: { quizCorrect: 4, quizTotal: 5, passed: 6, total: 9, requiredPassed: 5, requiredTotal: 8, review: "통과" },
  feedback: { rating: 3, minutes: 190, note: "range 끝 값이 헷갈려요", errorReport: "", ...feedback },
});

test("reportIssueUrl builds a prefilled GitHub issue", () => {
  const url = report();
  assert.ok(url.startsWith("https://github.com/JunKimKR/python_study_withme/issues/new?"), url);
  const q = new URL(url).searchParams;
  assert.equal(q.get("title"), "3일차 학습 보고");
  assert.equal(q.get("labels"), "report");
  const body = q.get("body");
  assert.ok(body.startsWith("<!--"), body);
  for (const part of ["일차: 3일차 · 조건과 반복", "퀴즈: 4/5", "문제 통과: 6/9 (필수 5/8)", "AI 검수: 통과", "난이도(1~5): 3",
    "걸린 시간: 190분", "막힌 곳·질문: range 끝 값이 헷갈려요", "오류 신고: 없음"]) {
    assert.ok(body.includes(part), `${part}\n---\n${body}`);
  }
});

test("reportIssueUrl marks missing feedback", () => {
  const body = new URL(report({ rating: null, minutes: null, note: "" })).searchParams.get("body");
  assert.ok(body.includes("난이도(1~5): 안 적음") && body.includes("걸린 시간: 안 적음") && body.includes("막힌 곳·질문: 없음"), body);
});

test("reportIssueUrl truncates long notes and keeps the URL short", () => {
  const ascii = report({ note: "a".repeat(3000) });
  assert.ok(ascii.length < 8000, String(ascii.length));
  assert.ok(!new URL(ascii).searchParams.get("body").includes("a".repeat(1501)));
  const korean = report({ note: "가".repeat(3000), errorReport: "나".repeat(3000) });
  assert.ok(korean.length < 8000, String(korean.length));
  const body = new URL(korean).searchParams.get("body");
  assert.ok(body.includes("가가가") && body.includes("나나나") && body.includes("잘렸어요"), body.slice(0, 200));
});

// --- 편집기 ---

test("indentOnEnter keeps indentation and adds after a colon", () => {
  assert.deepEqual(PDCore.indentOnEnter("def f():", 8), { text: "def f():\n    ", cursor: 13 });
  assert.deepEqual(PDCore.indentOnEnter("    x = 1", 9), { text: "    x = 1\n    ", cursor: 14 });
  assert.deepEqual(PDCore.indentOnEnter("    return x", 12), { text: "    return x\n", cursor: 13 });
  assert.deepEqual(PDCore.indentOnEnter("ab", 1), { text: "a\nb", cursor: 2 });
});

test("handleTab inserts, indents and dedents", () => {
  assert.deepEqual(PDCore.handleTab("ab", 1, 1, false), { text: "a    b", s: 5, e: 5 });
  assert.deepEqual(PDCore.handleTab("x\ny\nz", 0, 3, false), { text: "    x\n    y\nz", s: 0, e: 11 });
  assert.deepEqual(PDCore.handleTab("    x\n  y", 0, 9, true), { text: "x\ny", s: 0, e: 3 });
  assert.deepEqual(PDCore.handleTab("        x", 9, 9, true), { text: "    x", s: 5, e: 5 });
});
