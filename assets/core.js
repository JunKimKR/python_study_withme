/* 파이썬 데일리 공통 함수: 달력, 오늘 호, 진도 집계, 로컬 파일, 학습 보고, 편집기 보조.
   브라우저에서는 전역 PDCore, node에서는 module.exports. DOM에 의존하지 않는다. */
(function (root, factory) {
  const mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else root.PDCore = mod;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const DAY_MS = 86400000;
  const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
  const pad = (n) => String(n).padStart(2, "0");

  function parseISO(iso) {
    const [y, m, d] = String(iso).split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  }

  function fmtISO(ms) {
    const d = new Date(ms);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }

  // ---------------------------------------------------------------- 달력

  function dayDate(config, day) {
    if (!Number.isInteger(day) || day < 1) return null;
    const skips = new Set(config.skip_dates || []);
    let ms = parseISO(config.start_date);
    let count = 0;
    for (;;) {
      const iso = fmtISO(ms);
      if (!skips.has(iso) && ++count === day) return iso;
      ms += DAY_MS;
    }
  }

  function dayForDate(config, iso) {
    const skips = new Set(config.skip_dates || []);
    if (iso < config.start_date || skips.has(iso)) return null;
    let count = 0;
    for (let ms = parseISO(config.start_date), end = parseISO(iso); ms <= end; ms += DAY_MS) {
      if (!skips.has(fmtISO(ms))) count++;
    }
    return count <= (config.total_days || 50) ? count : null;
  }

  function todayISO(now = new Date(), tz = "Asia/Seoul") {
    try {
      const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })
        .formatToParts(now);
      const get = (type) => parts.find((p) => p.type === type).value;
      return `${get("year")}-${get("month")}-${get("day")}`;
    } catch (e) {
      return fmtISO(now.getTime() + 9 * 3600 * 1000); // 한국은 서머타임이 없는 UTC+9
    }
  }

  function koreanDate(iso) {
    const d = new Date(parseISO(iso));
    return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일(${WEEKDAYS[d.getUTCDay()]})`;
  }

  // ---------------------------------------------------------------- 오늘 호

  function sortedIssues(manifest) {
    const list = manifest && Array.isArray(manifest.issues) ? manifest.issues.slice() : [];
    return list.sort((a, b) => a.day - b.day);
  }

  function currentIssue(manifest, todayIso) {
    const list = sortedIssues(manifest);
    if (!list.length) return null;
    const past = list.filter((e) => e.date <= todayIso);
    if (!past.length) return { entry: list[0], isToday: false, upcoming: true };
    const entry = past[past.length - 1];
    return { entry, isToday: entry.date === todayIso, upcoming: false };
  }

  // ---------------------------------------------------------------- 진도 집계

  function aggregate(progressByDay, manifest, todayIso) {
    const list = sortedIssues(manifest);
    const byDay = progressByDay || {};
    const prog = (day) => byDay[day] || byDay[String(day)] || null;
    const isDone = (day) => Boolean(prog(day) && prog(day).done);
    const agg = { doneDays: 0, streak: 0, passed: 0, attempted: 0, totalRequired: 0, minutes: 0, quizCorrect: 0, quizAnswered: 0 };
    for (const e of list) {
      agg.totalRequired += Number.isInteger(e.required) ? e.required : 0;
      const p = prog(e.day);
      if (!p) continue;
      if (p.done) agg.doneDays++;
      if (Number.isFinite(p.minutes)) agg.minutes += p.minutes;
      for (const r of Object.values(p.ex || {})) {
        if (r.passed) agg.passed++;
        if (r.attempts > 0) agg.attempted++;
      }
      for (const q of Object.values(p.quiz || {})) {
        agg.quizAnswered++;
        if (q.correct) agg.quizCorrect++;
      }
    }
    let i = list.length - 1;
    // 오늘 호를 아직 못 끝냈다고 연속 기록이 끊기지는 않는다.
    if (todayIso && i >= 0 && list[i].date === todayIso && !isDone(list[i].day)) i--;
    while (i >= 0 && isDone(list[i].day)) {
      agg.streak++;
      i--;
    }
    return agg;
  }

  function dayStats(issue, progress) {
    const p = progress || {};
    const quiz = (issue.quiz && issue.quiz.items) || [];
    const exs = issue.exercises || [];
    const ex = p.ex || {};
    const passed = (id) => Boolean(ex[id] && ex[id].passed);
    const required = exs.filter((e) => !e.optional);
    let review = "없음";
    if (issue.review) {
      const r = ex[issue.review.id];
      review = !r || !r.attempts ? "시도 안 함" : r.passed ? "통과" : "미통과";
    }
    return {
      quizCorrect: quiz.filter((q) => p.quiz && p.quiz[q.id] && p.quiz[q.id].correct).length,
      quizTotal: quiz.length,
      passed: exs.filter((e) => passed(e.id)).length,
      total: exs.length,
      requiredPassed: required.filter((e) => passed(e.id)).length,
      requiredTotal: required.length,
      review,
    };
  }

  // ---------------------------------------------------------------- 로컬에서 풀기

  function buildLocalFile({ day, ex, code, harnessSrc }) {
    const userCode = String(code ?? "").replace(/\s+$/, "");
    return [
      `# 파이썬 데일리 ${day}일차 · ${ex.id} ${ex.title}`,
      "# 이 파일을 실행하면 채점 결과가 나와요: python3 파일이름.py (Windows는 python 파일이름.py)",
      "# '내 코드' 부분만 고치세요. 그 아래는 테스트와 채점기예요.",
      "",
      "# ===== 내 코드 시작 =====",
      userCode,
      "# ===== 내 코드 끝 =====",
      "",
      "",
      "import json",
      `TESTS = json.loads(${JSON.stringify(JSON.stringify(ex.tests))})`,
      "",
      "# ===== 채점기 (tools/harness.py) =====",
      String(harnessSrc).replace(/\s+$/, ""),
      "",
      "",
      'if __name__ == "__main__":',
      "    raise SystemExit(local_main(globals(), TESTS))",
      "",
    ].join("\n");
  }

  // ---------------------------------------------------------------- 학습 보고

  const NOTE_LIMIT = 1500;
  const URL_LIMIT = 7500;
  const CUT_MARK = " …(길어서 잘렸어요)";

  function clip(text, limit) {
    const s = String(text ?? "").trim();
    return s.length > limit ? s.slice(0, limit) + CUT_MARK : s;
  }

  function reportBody({ day, title, stats, feedback }, limit) {
    const f = feedback || {};
    const s = stats || {};
    const orNone = (v, unit = "") => (v === null || v === undefined || v === "" ? "안 적음" : `${v}${unit}`);
    return [
      "<!-- 이 이슈는 공개돼요. 이름·학교·연락처 같은 개인 정보는 쓰지 마세요. -->",
      `- 일차: ${day}일차 · ${title}`,
      `- 퀴즈: ${s.quizCorrect ?? 0}/${s.quizTotal ?? 0}`,
      `- 문제 통과: ${s.passed ?? 0}/${s.total ?? 0} (필수 ${s.requiredPassed ?? 0}/${s.requiredTotal ?? 0})`,
      `- AI 검수: ${s.review ?? "없음"}`,
      `- 난이도(1~5): ${orNone(f.rating)}`,
      `- 걸린 시간: ${orNone(f.minutes, "분")}`,
      `- 막힌 곳·질문: ${clip(f.note, limit) || "없음"}`,
      `- 오류 신고: ${clip(f.errorReport, limit) || "없음"}`,
    ].join("\n");
  }

  function reportIssueUrl({ repo, day, title, stats, feedback }) {
    const make = (limit) => {
      const q = [
        "title=" + encodeURIComponent(`${day}일차 학습 보고`),
        "labels=report",
        "body=" + encodeURIComponent(reportBody({ day, title, stats, feedback }, limit)),
      ];
      return `https://github.com/${repo}/issues/new?${q.join("&")}`;
    };
    // 한글은 URL에서 글자당 9자가 되므로, 주소가 길면 메모를 더 줄인다.
    let limit = NOTE_LIMIT;
    let url = make(limit);
    while (url.length > URL_LIMIT && limit > 0) {
      limit = Math.floor(limit * 0.8);
      url = make(limit);
    }
    return url;
  }

  // ---------------------------------------------------------------- 편집기

  const IND = "    ";

  function handleTab(text, s, e, shift) {
    if (s === e && !shift) return { text: text.slice(0, s) + IND + text.slice(e), s: s + 4, e: s + 4 };
    const lineStart = text.lastIndexOf("\n", s - 1) + 1;
    const last = e > s && text[e - 1] === "\n" ? e - 1 : e;
    let lineEnd = text.indexOf("\n", last);
    if (lineEnd === -1) lineEnd = text.length;
    const lines = text.slice(lineStart, lineEnd).split("\n");
    let changed;
    let first;
    let total;
    if (shift) {
      const cut = lines.map((l) => (l.match(/^ {1,4}/) || [""])[0].length);
      changed = lines.map((l, k) => l.slice(cut[k]));
      first = -cut[0];
      total = -cut.reduce((a, b) => a + b, 0);
    } else {
      changed = lines.map((l) => IND + l);
      first = 4;
      total = 4 * lines.length;
    }
    const out = text.slice(0, lineStart) + changed.join("\n") + text.slice(lineEnd);
    const ns = s === lineStart && !shift ? s : Math.max(lineStart, s + first);
    if (s === e) return { text: out, s: ns, e: ns };
    return { text: out, s: ns, e: Math.max(ns, e + total) };
  }

  function indentOnEnter(text, cursor) {
    const lineStart = text.lastIndexOf("\n", cursor - 1) + 1;
    const line = text.slice(lineStart, cursor);
    let indent = (line.match(/^[ \t]*/) || [""])[0];
    const body = line.trim();
    if (body.endsWith(":")) indent += IND;
    else if (/^(return|pass|break|continue|raise)\b/.test(body)) indent = indent.slice(0, Math.max(0, indent.length - 4));
    const insert = "\n" + indent;
    return { text: text.slice(0, cursor) + insert + text.slice(cursor), cursor: cursor + insert.length };
  }

  return {
    dayDate, dayForDate, todayISO, koreanDate, currentIssue, aggregate, dayStats,
    buildLocalFile, reportIssueUrl, handleTab, indentOnEnter,
  };
});
