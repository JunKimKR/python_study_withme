/* 파이썬 데일리 화면: 데이터 불러오기, 해시 라우팅, 호 그리기.
   원고 글은 MiniMD를 거친 것만 innerHTML로 넣고, 나머지 글자는 전부 textContent로 넣는다. */
(function () {
  "use strict";

  const MD = window.MiniMD;
  const Core = window.PDCore;
  const app = document.getElementById("app");

  const KIND_LABEL = {
    first: "첫 호", weekday: "평일 호", light: "가벼운 호", sunday: "복습 호", mock: "모의 코딩테스트", final: "졸업호",
  };
  const PART_NAME = { 1: "1부 파이썬 다시 잡기", 2: "2부 파이썬답게 + 도구", 3: "3부 자료구조·알고리즘", 4: "4부 종합" };
  const TAG_LABEL = { project: "미니 프로젝트", retry: "재도전" };
  const WEEKDAY_LONG = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];
  const CIRCLED = ["①", "②", "③", "④", "⑤", "⑥"];
  const DAY_MS = 86400000;

  const S = {
    config: null, curriculum: null, manifest: null, today: null,
    issues: new Map(), token: 0, rendered: false, animated: false, navView: null,
  };
  // 화면 요소 → 원고 데이터(퀴즈 문항, 예제, 문제). 상호작용 코드가 이벤트 위임에서 찾아 쓴다.
  const DATA = new WeakMap();

  // ---------------------------------------------------------------- 작은 도구

  const pad2 = (n) => String(n).padStart(2, "0");
  const isoToMs = (iso) => Date.parse(`${iso}T00:00:00Z`);
  const msToIso = (ms) => new Date(ms).toISOString().slice(0, 10);
  const total = () => S.config.total_days || 50;

  function longDate(iso) {
    const d = new Date(isoToMs(iso));
    return `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${WEEKDAY_LONG[d.getUTCDay()]}`;
  }

  function hoursText(min) {
    const m = Math.max(0, Math.round(Number(min) || 0));
    if (m < 60) return `${m}분`;
    return m % 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m / 60}시간`;
  }

  const reducedMotion = () => Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  function el(tag, props, ...kids) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (value === null || value === undefined || value === false) continue;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key === "html") node.innerHTML = value; // MiniMD 결과만 들어온다
      else if (key === "on") for (const [type, fn] of Object.entries(value)) node.addEventListener(type, fn);
      else if (value === true) node.setAttribute(key, "");
      else node.setAttribute(key, String(value));
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid === null || kid === undefined || kid === false) continue;
      node.append(kid instanceof Node ? kid : String(kid));
    }
    return node;
  }

  // 원고의 ### 제목은 섹션 제목(h3) 아래이므로 h4로 내린다.
  const md = (text, cls = "md") => el("div", { class: cls, html: MD.render(text).replace(/<(\/?)h3>/g, "<$1h4>") });
  const inline = (text, tag = "span", cls = null) => el(tag, { class: cls, html: MD.renderInline(text) });
  const codeBlock = (code, cls = "code") => el("pre", { class: cls }, el("code", { text: String(code).replace(/\n+$/, "") }));
  const srOnly = (text) => el("span", { class: "sr-only", text });
  const btn = (text, action, variant) => el("button", { type: "button", class: variant ? `btn ${variant}` : "btn", "data-action": action, text });

  // ---------------------------------------------------------------- 데이터

  async function getJSON(url) {
    const resp = await fetch(url, { cache: "no-cache" });
    if (!resp.ok) throw new Error(`${url}을(를) 불러오지 못했어요 (HTTP ${resp.status})`);
    return resp.json();
  }

  function loadIssue(day) {
    let p = S.issues.get(day);
    if (!p) {
      p = getJSON(`issues/day-${pad2(day)}.json`);
      S.issues.set(day, p);
      p.catch(() => S.issues.delete(day)); // 실패한 요청은 다음에 다시 시도한다
    }
    return p;
  }

  // ---------------------------------------------------------------- 저장 (이 브라우저의 localStorage)

  // 진도와 코드는 이 브라우저에만 둔다. 저장이 막혀 있으면 이번 방문 동안 메모리에만 둔다.
  // 쓰기는 마지막 변경 뒤 800ms에 한 번, 저장된 값과 다를 때만 한다. 창을 닫거나 숨길 때는 바로 쓴다.
  function createStore() {
    let ls = null;
    try {
      const probe = "pd:probe";
      window.localStorage.setItem(probe, "1");
      window.localStorage.removeItem(probe);
      ls = window.localStorage;
    } catch (e) {
      ls = null;
    }
    const cache = new Map(); // 키 → 값(진도는 객체, 코드는 문자열, 지운 코드는 null)
    const saved = new Map(); // 키 → 저장소에 들어 있는 문자열
    const dirty = new Set();
    let timer = null;
    const progKey = (day) => `pd:progress:day-${pad2(day)}`;
    const codeKey = (day, eid) => `pd:code:day-${pad2(day)}-${eid}`;

    function readRaw(key) {
      if (!ls) return null;
      try {
        return ls.getItem(key);
      } catch (e) {
        return null;
      }
    }

    function flush() {
      clearTimeout(timer);
      timer = null;
      for (const key of dirty) {
        if (!ls) break;
        const value = cache.get(key);
        const str = value === null || value === undefined ? null : typeof value === "string" ? value : JSON.stringify(value);
        if (str === saved.get(key)) continue;
        try {
          if (str === null) ls.removeItem(key);
          else ls.setItem(key, str);
          saved.set(key, str);
        } catch (e) {
          ls = null; // 용량이 찼거나 막혔다: 이번 방문은 메모리로 계속한다
          api.mode = "memory";
          if (typeof api.onmode === "function") api.onmode("memory");
        }
      }
      dirty.clear();
    }

    function touch(key) {
      if (!ls) return;
      dirty.add(key);
      clearTimeout(timer);
      timer = setTimeout(flush, 800);
    }

    function getProgress(day) {
      const key = progKey(day);
      if (!cache.has(key)) {
        const raw = readRaw(key);
        let value = {};
        try {
          const parsed = raw ? JSON.parse(raw) : null;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) value = parsed;
        } catch (e) {
          /* 깨진 값은 빈 진도로 본다 */
        }
        saved.set(key, raw);
        cache.set(key, value);
      }
      return cache.get(key);
    }

    function patchProgress(day, partial) {
      const cur = getProgress(day);
      const next = { ...cur, ...partial, day };
      const body = ({ updatedAt, day: _d, ...rest }) => JSON.stringify(rest);
      if (body(next) === body(cur)) return cur; // 값이 그대로면 쓰지 않는다
      next.updatedAt = new Date().toISOString();
      cache.set(progKey(day), next);
      touch(progKey(day));
      return next;
    }

    function getCode(day, eid) {
      const key = codeKey(day, eid);
      if (!cache.has(key)) {
        const raw = readRaw(key);
        saved.set(key, raw);
        cache.set(key, raw);
      }
      return cache.get(key);
    }

    function setCode(day, eid, code) {
      if (getCode(day, eid) === code) return;
      cache.set(codeKey(day, eid), code);
      touch(codeKey(day, eid));
    }

    function allProgress() {
      const out = {};
      const add = (key) => {
        const m = /^pd:progress:day-(\d+)$/.exec(key || "");
        if (m) out[Number(m[1])] = getProgress(Number(m[1]));
      };
      if (ls) {
        try {
          for (let i = 0; i < ls.length; i++) add(ls.key(i));
        } catch (e) {
          /* 목록을 못 읽으면 메모리에 있는 것만 */
        }
      }
      for (const key of cache.keys()) add(key);
      return out;
    }

    const api = { mode: ls ? "local" : "memory", onmode: null, getProgress, patchProgress, getCode, setCode, allProgress, flush };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flush();
    });
    return api;
  }

  const store = createStore();
  const MEMORY_TEXT = "이 브라우저가 저장을 막고 있어서 진도와 코드는 이번 방문에만 저장돼요. 창을 닫으면 사라져요.";
  store.onmode = () => {
    if (app.querySelector(".notice.memory")) return;
    app.prepend(el("div", { class: "notice memory", role: "status" }, el("p", { class: "wrap wide", text: MEMORY_TEXT })));
  };

  const published = () => ((S.manifest && S.manifest.issues) || []).slice().sort((a, b) => a.day - b.day);
  const entryFor = (day) => published().find((e) => e.day === day) || null;

  // ---------------------------------------------------------------- 화면 바꾸기

  function mount(view, nodes, title) {
    app.replaceChildren(...[nodes].flat(Infinity).filter(Boolean));
    app.dataset.view = view;
    document.title = title ? `${title} | 파이썬 데일리` : "파이썬 데일리";
    for (const a of document.querySelectorAll("[data-nav]")) {
      if (a.dataset.nav === S.navView) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    }
    if (S.rendered) {
      window.scrollTo(0, 0);
      app.focus({ preventScroll: true });
    }
    S.rendered = true;
  }

  function page(title, kids) {
    return el("div", { class: "wrap wide page" }, el("h1", { class: "page-title", text: title }), kids);
  }

  const backLinks = () => el("p", { class: "back-links" },
    el("a", { href: "#today", text: "오늘 호 보기" }),
    el("a", { href: "#map", text: "50일 지도 보기" }));

  function parseHash(hash) {
    const h = String(hash || "").replace(/^#/, "");
    if (h === "" || h === "today") return { view: "today" };
    const m = /^day-(\d{1,2})$/.exec(h);
    if (m) return { view: "day", day: Number(m[1]) };
    if (h === "archive" || h === "map" || h === "progress") return { view: h };
    return null;
  }

  async function route() {
    // 모르는 해시는 무시한다. 처음 열 때만 오늘 호로 간다.
    const r = parseHash(location.hash) || (S.rendered ? null : { view: "today" });
    if (!r) return;
    const token = ++S.token;
    S.today = Core.todayISO(new Date(), S.config.timezone);
    S.navView = r.view === "day" ? null : r.view;
    try {
      if (r.view === "today") await showToday(token);
      else if (r.view === "day") await showDay(r.day, token);
      else if (r.view === "archive") showArchive();
      else if (r.view === "map") showMap();
      else showProgress();
    } catch (err) {
      if (token === S.token) showError(err);
    }
  }

  // ---------------------------------------------------------------- 오늘 · N일차

  async function showToday(token) {
    const cur = Core.currentIssue(S.manifest, S.today);
    if (!cur) {
      const first = Core.dayDate(S.config, 1);
      mount("missing", page("아직 나온 호가 없어요", [
        el("p", { text: `1일차는 ${Core.koreanDate(first)} 아침에 나와요.` }), backLinks()]), "오늘");
      return;
    }
    const issue = await loadIssue(cur.entry.day);
    if (token !== S.token) return;
    renderIssue(issue, todayNotices(cur));
  }

  function todayNotices(cur) {
    if (cur.isToday) return [];
    const e = cur.entry;
    if (cur.upcoming) return [`${Core.koreanDate(e.date)} 아침에 ${e.day}일차가 나와요. 미리 볼 수 있어요.`];
    if (S.today > Core.dayDate(S.config, total())) {
      return [`${total()}일 과정이 끝났어요. 지난 호와 진도는 그대로 볼 수 있어요.`];
    }
    if (Core.dayForDate(S.config, S.today) === null) {
      return [`오늘은 쉬는 날이에요. 가장 최근 호인 ${e.day}일차를 보여 드려요.`];
    }
    return [`오늘 호 준비 중이에요. 가장 최근 호인 ${e.day}일차(${Core.koreanDate(e.date)})를 보여 드려요.`];
  }

  async function showDay(day, token) {
    const entry = entryFor(day);
    if (!entry) {
      showMissing(day);
      return;
    }
    const issue = await loadIssue(day);
    if (token !== S.token) return;
    const notices = entry.date > S.today ? [`${Core.koreanDate(entry.date)} 아침에 나오는 호예요. 미리 볼 수 있어요.`] : [];
    renderIssue(issue, notices);
  }

  function showMissing(day) {
    if (day < 1 || day > total()) {
      mount("missing", page("없는 일차예요", [el("p", { text: `1일차부터 ${total()}일차까지 있어요.` }), backLinks()]), "없는 일차");
      return;
    }
    const plan = S.curriculum.days.find((d) => d.day === day);
    mount("missing", page(`${day}일차는 아직 나오지 않았어요`, [
      el("p", { text: `${Core.koreanDate(Core.dayDate(S.config, day))} 아침에 나올 예정이에요.` }),
      plan ? el("p", {}, "예정 주제: ", el("strong", { text: plan.title })) : null,
      backLinks(),
    ]), `${day}일차`);
  }

  function showError(err) {
    mount("error", page("불러오지 못했어요", [
      el("p", { text: "인터넷 연결을 확인하고 새로고침해 주세요. 계속 안 되면 대화창으로 알려 주세요." }),
      el("p", { class: "error-detail", text: String((err && err.message) || err) }),
    ]), "오류");
  }

  // ---------------------------------------------------------------- 호 한 권

  function renderIssue(issue, notices) {
    const progress = store.getProgress(issue.day);
    loadHarness().catch(() => {}); // 로컬 파일·복사가 바로 되도록 미리 받아 둔다
    if (store.mode === "memory") notices = notices.concat(MEMORY_TEXT);
    const corners = [];
    if (issue.quiz && issue.quiz.items && issue.quiz.items.length) corners.push(quizCorner(issue, progress));
    if (issue.sections && issue.sections.length) corners.push(bodyCorner(issue));
    if (issue.exercises && issue.exercises.length) corners.push(exerciseCorner(issue));
    if (issue.review) corners.push(reviewCorner(issue));
    corners.push(wrapupCorner(issue, progress));
    mount("issue", [
      notices.map((t) => el("div", { class: t === MEMORY_TEXT ? "notice memory" : "notice", role: "status" }, el("p", { class: "wrap wide", text: t }))),
      cover(issue),
      extras(issue),
      cornerNav(corners),
      el("div", { class: "wrap wide corners" }, corners.map((c) => c.node)),
    ], `${issue.day}일차 ${issue.title}`);
  }

  function cover(issue) {
    const kind = issue.kind !== "weekday" ? KIND_LABEL[issue.kind] : null;
    const minutes = issue.timeplan.reduce((sum, t) => sum + t.minutes, 0);
    const longest = Math.max(...issue.timeplan.map((t) => t.minutes), 1);
    return el("section", { class: "cover", "aria-labelledby": "cover-title" },
      el("div", { class: "wrap wide cover-grid" },
        el("div", { class: "cover-head" },
          el("p", { class: "masthead", text: S.config.name || "파이썬 데일리" }),
          el("p", { class: "issue-no" },
            el("span", { class: "issue-day", "aria-hidden": "true", text: String(issue.day) }),
            el("span", { class: "issue-total", "aria-hidden": "true", text: `/ ${total()}` }),
            srOnly(`${total()}일 중 ${issue.day}일차`)),
          el("p", { class: "cover-meta" },
            el("span", { text: longDate(issue.date) }),
            el("span", { text: [PART_NAME[issue.part], kind].filter(Boolean).join(", ") }))),
        el("div", { class: "cover-title-block" },
          el("h1", { id: "cover-title", text: issue.title }),
          issue.subtitle ? el("p", { class: "subtitle", text: issue.subtitle }) : null),
        calendar(issue.day),
        el("div", { class: "cover-details" },
          el("section", { class: "goals", "aria-labelledby": "goals-t" },
            el("h2", { id: "goals-t", class: "cover-h", text: "오늘의 목표" }),
            el("ul", {}, issue.goals.map((g) => inline(g, "li")))),
          el("section", { class: "timeplan", "aria-labelledby": "plan-t" },
            el("h2", { id: "plan-t", class: "cover-h", text: `시간표 ${hoursText(minutes)}` }),
            el("ol", {}, issue.timeplan.map((t) => el("li", {},
              el("span", { class: "tp-label", text: t.label }),
              el("span", { class: "tp-bar", "aria-hidden": "true" },
                el("span", { style: `width:${Math.round((t.minutes / longest) * 100)}%` })),
              el("span", { class: "tp-min", text: `${t.minutes}분` }))))),
          issue.tip ? el("section", { class: "tip", "aria-labelledby": "tip-t" },
            el("h2", { id: "tip-t", class: "cover-h", text: "한 줄 팁" }),
            inline(issue.tip, "p")) : null)));
  }

  // 표지 그림: 50칸 달력. 열은 월~일, 건너뛰는 날은 '쉼' 칸.
  function calendar(viewDay) {
    const pub = new Set(published().map((e) => e.day));
    const last = Core.dayDate(S.config, total());
    const startMs = isoToMs(S.config.start_date);
    const lead = (new Date(startMs).getUTCDay() + 6) % 7; // 월요일 = 0
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push(el("li", { class: "cal-pad", "aria-hidden": "true" }));
    let hasRest = false;
    for (let ms = startMs; ; ms += DAY_MS) {
      const iso = msToIso(ms);
      const day = Core.dayForDate(S.config, iso);
      if (day === null) {
        hasRest = true;
        cells.push(el("li", { class: "cal-rest" },
          el("span", { "aria-hidden": "true", text: "쉼" }), srOnly(`${Core.koreanDate(iso)} 쉬는 날`)));
      } else {
        cells.push(tile(day, iso, pub.has(day), viewDay));
      }
      if (iso >= last) break;
    }
    const animate = !S.animated;
    S.animated = true;
    return el("figure", { class: "cal" },
      el("div", { class: "cal-week", "aria-hidden": "true" }, [..."월화수목금토일"].map((d) => el("span", { text: d }))),
      el("ol", { class: animate ? "cal-grid animate" : "cal-grid", "aria-label": `${total()}일 달력` }, cells),
      el("figcaption", { class: "cal-legend" },
        legendItem("done", "끝낸 호"), legendItem("today", "오늘"), legendItem("published", "나온 호"),
        legendItem("upcoming", "나올 호"), hasRest ? legendItem("rest", "쉬는 날") : null));
  }

  const legendItem = (cls, text) => el("span", { class: "legend-item" }, el("i", { class: `swatch ${cls}`, "aria-hidden": "true" }), text);

  function tile(day, iso, isPub, viewDay) {
    const done = Boolean(isPub && store.getProgress(day).done);
    const isToday = iso === S.today;
    const cls = ["tile", isPub ? "published" : "upcoming"];
    if (done) cls.push("done");
    if (isToday) cls.push("today");
    if (day === viewDay) cls.push("current");
    const state = [isToday ? "오늘" : null, done ? "끝냄" : isPub ? "나옴" : "아직 안 나옴"].filter(Boolean).join(", ");
    const label = `${day}일차 ${Core.koreanDate(iso)} ${state}`;
    return el("li", { class: cls.join(" "), style: `--i:${day}`, title: label, "data-day": day },
      isPub
        ? el("a", { href: `#day-${day}`, "aria-label": label, "aria-current": day === viewDay ? "page" : null }, String(day))
        : el("span", {}, el("span", { "aria-hidden": "true", text: String(day) }), srOnly(label)));
  }

  function extras(issue) {
    const parts = [];
    if (issue.letters && issue.letters.length) {
      parts.push(el("section", { class: "letters", "aria-labelledby": "letters-t" },
        el("h2", { id: "letters-t", text: "독자 질문" }),
        issue.letters.map((l) => el("div", { class: "letter" },
          el("p", { class: "letter-q" }, el("strong", { text: "질문 " }), inline(l.q)),
          md(l.a)))));
    }
    if (issue.errata && issue.errata.length) {
      parts.push(el("section", { class: "errata", "aria-labelledby": "errata-t" },
        el("h2", { id: "errata-t", text: "바로잡습니다" }),
        el("ul", {}, issue.errata.map((t) => inline(t, "li")))));
    }
    return parts.length ? el("div", { class: "wrap wide extras" }, parts) : null;
  }

  // ---------------------------------------------------------------- 코너

  function cornerNav(corners) {
    return el("nav", { class: "corner-nav", "aria-label": "이 호의 코너" },
      el("div", { class: "wrap wide corner-nav-inner" },
        corners.map((c) => el("button", {
          type: "button", "data-target": `corner-${c.id}`, text: c.label,
          on: { click: () => jumpTo(`corner-${c.id}`) },
        }))));
  }

  function jumpTo(id) {
    const target = document.getElementById(id);
    if (!target) return;
    target.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
    const heading = target.querySelector("h2");
    if (heading) heading.focus({ preventScroll: true });
  }

  function corner(id, label, title, lede, body) {
    const node = el("section", { class: `corner corner-${id}`, id: `corner-${id}`, "aria-labelledby": `corner-${id}-t` },
      el("header", { class: "corner-head" },
        el("h2", { id: `corner-${id}-t`, tabindex: "-1", text: title }),
        lede ? el("p", { class: "lede", text: lede }) : null),
      el("div", { class: "corner-body" }, body));
    return { id, label, node };
  }

  function quizCorner(issue, progress) {
    const q = issue.quiz;
    return corner("quiz", "퀴즈", q.title, "보기를 고르면 바로 채점하고 해설을 보여 줘요.",
      el("ol", { class: "quiz-list" }, q.items.map((item, i) => quizItem(item, i, issue.day, progress))));
  }

  function quizItem(item, i, day, progress) {
    const out = item.type === "output";
    const li = el("li", { class: "quiz-item", "data-qid": item.id },
      el("div", { class: "q-head" },
        el("span", { class: "q-no", "aria-hidden": "true", text: String(i + 1) }),
        el("div", { class: "q-prompt" },
          srOnly(`${i + 1}번. `),
          inline(item.prompt),
          item.from_day > 0 ? el("span", { class: "q-from", text: `${item.from_day}일차 복습` }) : null)),
      item.code ? codeBlock(item.code) : null,
      el("div", { class: "choices" }, item.choices.map((c, j) =>
        el("button", { type: "button", class: out ? "choice out" : "choice", "data-index": j },
          el("span", { class: "choice-key", "aria-hidden": "true", text: CIRCLED[j] || String(j + 1) }),
          out ? el("span", { class: "choice-text", text: c }) : inline(c, "span", "choice-text")))),
      el("p", { class: "q-feedback", "aria-live": "polite" }),
      el("div", { class: "q-explain", hidden: true }, md(item.explain)));
    DATA.set(li, { item, day });
    const saved = progress.quiz && progress.quiz[item.id];
    if (saved && Number.isInteger(saved.pick)) markQuiz(li, item, saved.pick);
    return li;
  }

  function bodyCorner(issue) {
    return corner("body", "본문", "본문", null, issue.sections.map((s, i) =>
      el("section", { class: "article", id: `sec-${s.id}`, "aria-labelledby": `sec-${s.id}-t` },
        el("h3", { id: `sec-${s.id}-t`, class: "sec-title" },
          el("span", { class: "sec-no", text: String(i + 1) }), el("span", { text: s.title })),
        s.blocks.map(renderBlock))));
  }

  function renderBlock(b) {
    if (b.type === "md") return md(b.text);
    if (b.type === "note") return el("aside", { class: "note" }, md(b.text));
    if (b.type === "pitfall") {
      return el("aside", { class: "pitfall" },
        el("p", { class: "pitfall-title" }, el("span", { class: "pitfall-tag", text: "흔한 실수" }), el("strong", { text: b.title })),
        md(b.text));
    }
    if (b.type === "code") return example(b);
    return null;
  }

  function example(b) {
    const fig = el("figure", { class: "example" },
      codeBlock(b.code),
      el("div", { class: "example-bar" }, btn("실행", "run-example", "small")),
      b.stdin ? el("div", { class: "io io-stdin" }, el("p", { class: "io-label", text: "입력" }), codeBlock(b.stdin, "io-pre")) : null,
      el("figcaption", { class: "io io-expected" }, expectedView(b)),
      el("div", { class: "io io-actual", "data-box": "io io-actual", role: "status", hidden: true }));
    DATA.set(fig, b);
    return fig;
  }

  function expectedView(b) {
    const parts = [];
    if (b.error) {
      if (b.expected) parts.push(el("p", { class: "io-label", text: "출력" }), codeBlock(b.expected, "io-pre"));
      parts.push(el("p", { class: "io-error" }, el("code", { text: b.error }), " 에러가 나며 멈춰요."));
    } else if (b.expected === null) {
      parts.push(el("p", { class: "io-label", text: "출력은 실행할 때마다 달라요." }));
    } else {
      parts.push(el("p", { class: "io-label", text: "출력" }),
        b.expected === "" ? el("p", { class: "io-empty", text: "출력 없음" }) : codeBlock(b.expected, "io-pre"));
    }
    return parts;
  }

  function exerciseCorner(issue) {
    const req = issue.exercises.filter((e) => !e.optional);
    const opt = issue.exercises.filter((e) => e.optional);
    let n = 0;
    let k = 0;
    const lede = `필수 ${req.length}문제${opt.length ? `, 도전 ${opt.length}문제(선택)` : ""}. 편집기에서 풀고 실행·채점을 눌러요.`;
    return corner("exercises", "연습문제", "연습문제", lede, [
      el("p", { class: "editor-help", id: "editor-help",
        text: "편집기에서 Tab은 4칸 들여쓰기, Ctrl+Enter(맥은 ⌘+Enter)는 실행·채점이에요. 편집기 밖으로 나가려면 Esc를 누른 뒤 Tab을 누르세요." }),
      issue.exercises.map((e) => exercise(issue, e, e.optional ? (opt.length > 1 ? `도전 ${++k}` : "도전") : `문제 ${++n}`)),
    ]);
  }

  function exercise(issue, e, label) {
    const pub = e.tests.filter((t) => !t.hidden);
    const art = el("article", { class: e.optional ? "ex optional" : "ex", "data-eid": e.id, id: `ex-${e.id}`, "aria-labelledby": `ex-${e.id}-t` },
      el("header", { class: "ex-head" },
        el("p", { class: "ex-label" },
          el("span", { text: label }),
          e.tag ? el("span", { class: "ex-tag", text: TAG_LABEL[e.tag] || e.tag }) : null,
          el("span", { class: "stars" }, el("span", { "aria-hidden": "true", text: "★".repeat(e.stars) }), srOnly(`난이도 별 ${e.stars}개`)),
          exStatus(issue.day, e.id)),
        el("h3", { id: `ex-${e.id}-t`, class: "ex-title", text: e.title })),
      md(e.prompt),
      testsView(pub, e.tests.length - pub.length),
      editor(`editor-${e.id}`, store.getCode(issue.day, e.id) ?? e.starter, `${label} 코드`),
      el("div", { class: "ex-actions" },
        btn("실행·채점", "grade", "primary"), btn("힌트 1", "hint"), btn("정답 보기", "solution"),
        btn("로컬에서 풀기", "local"), btn("복사", "copy"), btn("처음 코드로", "reset")),
      el("div", { class: "ex-result", "data-box": "ex-result", role: "status", hidden: true }),
      el("p", { class: "ex-note", role: "status", hidden: true }),
      el("ol", { class: "hints" }, e.hints.map((h, i) =>
        el("li", { class: "hint", hidden: true }, el("strong", { text: `힌트 ${i + 1}` }), md(h)))),
      el("div", { class: "solution", hidden: true },
        el("p", { class: "io-label", text: "모범답안" }), codeBlock(e.solution), md(e.explain)));
    DATA.set(art, { kind: "exercise", day: issue.day, ex: e, starter: e.starter });
    return art;
  }

  // 문제 머리의 '시도 N회'와 '통과' 표시
  function exStatus(day, eid) {
    const rec = (store.getProgress(day).ex || {})[eid] || {};
    return [
      el("span", { class: "ex-attempts", text: rec.attempts ? `시도 ${rec.attempts}회` : "" }),
      el("span", { class: "ex-passed", text: "통과", hidden: !rec.passed }),
    ];
  }

  function updateExStatus(art) {
    const data = DATA.get(art);
    const label = art.querySelector(".ex-label");
    label.querySelectorAll(".ex-attempts, .ex-passed").forEach((n) => n.remove());
    label.append(...exStatus(data.day, data.ex.id));
  }

  function testsView(pub, hidden) {
    return el("div", { class: "tests" },
      el("p", { class: "io-label", text: `공개 테스트 ${pub.length}개` }),
      codeBlock(pub.map((t) => t.code).join("\n")),
      hidden ? el("p", { class: "tests-note", text: `숨김 테스트 ${hidden}개도 함께 채점해요. 숨김 테스트는 통과 개수만 보여요.` }) : null);
  }

  function editor(id, code, label) {
    const lines = String(code).split("\n").length;
    return el("div", { class: "editor-wrap" },
      el("label", { class: "sr-only", for: id, text: label }),
      el("textarea", {
        id, class: "editor", rows: Math.min(Math.max(lines + 2, 6), 24), wrap: "off",
        spellcheck: "false", autocapitalize: "off", autocomplete: "off", autocorrect: "off",
        "aria-describedby": "editor-help", text: code,
      }));
  }

  function reviewCorner(issue) {
    const r = issue.review;
    const pub = r.tests.filter((t) => !t.hidden);
    const node = el("article", { class: "review", "data-eid": r.id, id: `ex-${r.id}`, "aria-labelledby": `ex-${r.id}-t` },
      el("header", { class: "ex-head" },
        el("p", { class: "ex-label" }, el("span", { text: `숨은 버그 ${r.bugs}개` }), exStatus(issue.day, r.id)),
        el("h3", { id: `ex-${r.id}-t`, class: "ex-title", text: r.title })),
      md(r.prompt),
      testsView(pub, r.tests.length - pub.length),
      editor(`editor-${r.id}`, store.getCode(issue.day, r.id) ?? r.buggy, "AI가 짠 코드"),
      el("div", { class: "ex-actions" },
        btn("실행·채점", "grade", "primary"), btn("정답 보기", "solution"), btn("로컬에서 풀기", "local"),
        btn("복사", "copy"), btn("처음 코드로", "reset")),
      el("div", { class: "ex-result", "data-box": "ex-result", role: "status", hidden: true }),
      el("p", { class: "ex-note", role: "status", hidden: true }),
      el("div", { class: "solution", hidden: true },
        el("p", { class: "io-label", text: "고친 코드" }), codeBlock(r.solution), md(r.explain)));
    DATA.set(node, {
      kind: "review", day: issue.day, starter: r.buggy,
      ex: { id: r.id, title: r.title, tests: r.tests, solution: r.solution, hints: [] },
    });
    return corner("review", "AI 검수", "AI 코드 검수", "AI가 짠 그럴듯한 코드에서 버그를 찾아 고치고, 테스트로 확인해요.", node);
  }

  function wrapupCorner(issue, progress) {
    const w = issue.wrapup || { summary: [], checklist: [] };
    const checks = progress.checklist || {};
    return corner("wrapup", "마무리", "마무리", null, [
      el("section", { class: "wu-summary", "aria-labelledby": "wu-sum" },
        el("h3", { id: "wu-sum", text: "핵심 3줄" }),
        el("ul", {}, w.summary.map((s) => inline(s, "li")))),
      el("section", { class: "wu-check", "aria-labelledby": "wu-chk" },
        el("h3", { id: "wu-chk", text: "체크리스트" }),
        el("ul", { class: "checklist" }, w.checklist.map((c, i) => el("li", {},
          el("input", { type: "checkbox", id: `wu-c${i}`, "data-check": i, checked: Boolean(checks[i]) }),
          el("label", { for: `wu-c${i}`, html: MD.renderInline(c) }))))),
      feedbackForm(issue, progress),
    ]);
  }

  function feedbackForm(issue, progress) {
    const field = (label, control) => el("p", { class: "field" }, el("label", { for: control.id, text: label }), control);
    const form = el("form", { class: "feedback", "aria-labelledby": "fb-t", on: { submit: (ev) => ev.preventDefault() } },
      el("h3", { id: "fb-t", text: "학습 보고" }),
      el("fieldset", { class: "rating" },
        el("legend", { text: "난이도" }),
        el("div", { class: "rating-scale" }, [1, 2, 3, 4, 5].map((n) => el("label", { class: "rating-opt" },
          el("input", { type: "radio", name: "rating", value: n, checked: progress.rating === n }),
          el("span", { text: String(n) })))),
        el("p", { class: "rating-ends", "aria-hidden": "true" }, el("span", { text: "1 아주 쉬움" }), el("span", { text: "5 아주 어려움" }))),
      field("걸린 시간(분)", el("input", {
        type: "number", id: "fb-minutes", name: "minutes", min: 0, max: 900, step: 5, inputmode: "numeric",
        value: Number.isFinite(progress.minutes) ? progress.minutes : null,
      })),
      field("막힌 곳·질문", el("textarea", { id: "fb-note", name: "note", rows: 3, text: progress.note || "" })),
      field("오류 신고(문제나 해설이 틀린 곳)", el("textarea", { id: "fb-error", name: "errorReport", rows: 2, text: progress.errorReport || "" })),
      el("p", { class: "done-line" },
        el("input", { type: "checkbox", id: "fb-done", name: "done", checked: Boolean(progress.done) }),
        el("label", { for: "fb-done", text: "오늘 호를 끝냈어요" })),
      el("p", { class: "report-line" },
        el("a", { class: "btn primary report-link", href: reportHref(issue, progress), target: "_blank", rel: "noopener noreferrer", text: "학습 보고 보내기" })),
      el("p", { class: "privacy", text: "학습 보고는 공개 GitHub 이슈로 올라가요. 이름·학교·연락처 같은 개인 정보는 적지 마세요." }),
      el("p", { class: "privacy", text: store.mode === "memory" ? MEMORY_TEXT : "진도는 지금 쓰는 브라우저에 저장돼요. 폰과 PC의 진도는 따로예요." }));
    DATA.set(form, issue);
    return form;
  }

  function readFeedback(form) {
    const picked = form.querySelector('input[name="rating"]:checked');
    const raw = form.querySelector("#fb-minutes").value.trim();
    const minutes = raw === "" ? null : Math.round(Number(raw));
    return {
      rating: picked ? Number(picked.value) : null,
      minutes: Number.isFinite(minutes) && minutes >= 0 ? minutes : null,
      note: form.querySelector("#fb-note").value,
      errorReport: form.querySelector("#fb-error").value,
      done: form.querySelector("#fb-done").checked,
    };
  }

  // 학습 보고 링크는 퀴즈·채점·피드백이 바뀔 때마다 다시 만든다.
  function refreshReport() {
    const form = app.querySelector("form.feedback");
    const issue = form && DATA.get(form);
    const link = form && form.querySelector(".report-link");
    if (issue && link) link.href = reportHref(issue, store.getProgress(issue.day));
  }

  function onAppInput(ev) {
    const t = ev.target;
    if (!(t instanceof Element)) return;
    if (t.classList.contains("editor")) {
      const art = t.closest(".ex, .review");
      const data = art && DATA.get(art);
      if (data) store.setCode(data.day, data.ex.id, t.value === data.starter ? null : t.value);
      return;
    }
    const form = t.closest("form.feedback");
    if (form) {
      const issue = DATA.get(form);
      const fb = readFeedback(form);
      store.patchProgress(issue.day, fb);
      const cell = document.querySelector(`.cal-grid .tile[data-day="${issue.day}"]`);
      if (cell) cell.classList.toggle("done", fb.done);
      refreshReport();
      return;
    }
    if (t.matches("input[data-check]")) {
      const form2 = app.querySelector("form.feedback");
      const issue = form2 && DATA.get(form2);
      if (!issue) return;
      const checklist = { ...(store.getProgress(issue.day).checklist || {}) };
      checklist[t.dataset.check] = t.checked;
      store.patchProgress(issue.day, { checklist });
    }
  }

  function reportHref(issue, progress) {
    return Core.reportIssueUrl({
      repo: S.config.repo, day: issue.day, title: issue.title,
      stats: Core.dayStats(issue, progress), feedback: progress,
    });
  }

  // ---------------------------------------------------------------- 지난 호 · 지도 · 진도

  function showArchive() {
    const list = published().reverse();
    mount("archive", page("지난 호", [
      el("p", { class: "lede", text: list.length
        ? `지금까지 ${list.length}개 호가 나왔어요. 끝냄 표시는 이 브라우저에 저장된 진도예요.`
        : "아직 나온 호가 없어요." }),
      el("ol", { class: "archive-list" }, list.map((e) => {
        const done = Boolean(store.getProgress(e.day).done);
        return el("li", { class: done ? "archive-item done" : "archive-item" },
          el("a", { href: `#day-${e.day}` },
            el("span", { class: "a-day", text: `${e.day}일차` }),
            el("span", { class: "a-title", text: e.title }),
            el("span", { class: "a-meta" },
              el("span", { text: Core.koreanDate(e.date) }),
              e.kind !== "weekday" ? el("span", { text: KIND_LABEL[e.kind] }) : null),
            done ? el("span", { class: "a-done", text: "끝냄" }) : null));
      })),
    ]), "지난 호");
  }

  function showMap() {
    const pub = new Map(published().map((e) => [e.day, e]));
    const parts = new Map();
    for (const d of S.curriculum.days) {
      if (!parts.has(d.part)) parts.set(d.part, []);
      parts.get(d.part).push(d);
    }
    mount("map", page(`${total()}일 지도`, [
      el("p", { class: "lede", text: "나온 호는 눌러서 볼 수 있어요. 나머지는 예정된 제목이에요." }),
      [...parts.entries()].sort((a, b) => a[0] - b[0]).map(([part, days]) =>
        el("section", { class: "map-part", "aria-labelledby": `part-${part}` },
          el("h2", { id: `part-${part}` },
            el("span", { text: PART_NAME[part] || `${part}부` }),
            el("span", { class: "part-range", text: `${days[0].day}–${days[days.length - 1].day}일차` })),
          el("ol", { class: "map-list" }, days.map((d) => mapDay(d, pub.get(d.day)))))),
    ]), "50일 지도");
  }

  function mapDay(d, entry) {
    const date = Core.dayDate(S.config, d.day);
    const p = entry ? store.getProgress(d.day) : null;
    const cls = ["map-day", entry ? "published" : "upcoming"];
    if (date === S.today) cls.push("today");
    if (p && p.done) cls.push("done");
    return el("li", { class: cls.join(" ") },
      el("span", { class: "m-no", text: String(d.day) }),
      el("span", { class: "m-date", text: Core.koreanDate(date) }),
      entry ? el("a", { class: "m-title", href: `#day-${d.day}`, text: entry.title }) : el("span", { class: "m-title", text: d.title }),
      d.kind !== "weekday" ? el("span", { class: "m-kind", text: KIND_LABEL[d.kind] }) : null,
      p && p.done ? el("span", { class: "m-done", text: "끝냄" }) : null);
  }

  function showProgress() {
    const list = published();
    const agg = Core.aggregate(store.allProgress(), S.manifest, S.today);
    const stat = (label, value, note) => el("div", { class: "stat" },
      el("dt", { class: "stat-label", text: label }),
      el("dd", { class: "stat-value", text: value }),
      el("dd", { class: "stat-note", text: note }));
    mount("progress", page("진도", [
      el("dl", { class: "stats" },
        stat("끝낸 호", `${agg.doneDays}개`, `나온 호 ${list.length}개 중`),
        stat("연속 기록", `${agg.streak}일`, "가장 최근 호부터 이어서 끝낸 호"),
        stat("통과한 문제", `${agg.passed}개`, `지금까지 나온 필수 문제 ${agg.totalRequired}개`),
        stat("공부한 시간", hoursText(agg.minutes), "마무리에 적은 걸린 시간의 합"),
        stat("퀴즈 정답", `${agg.quizCorrect}/${agg.quizAnswered}`, "푼 문항 중 맞힌 문항")),
      el("p", { class: "privacy", text: "진도는 이 브라우저에만 저장돼요. 기기마다 따로 저장돼요." }),
      store.mode === "memory" ? el("p", { class: "privacy memory-note", text: MEMORY_TEXT }) : null,
    ]), "진도");
  }

  // ---------------------------------------------------------------- 파이썬 실행기

  const LOADING_TEXT = "파이썬 불러오는 중(처음 한 번, 약 12MB)…";
  const TIMEOUT_TEXT = "5초를 넘겨서 멈췄어요. 끝나지 않는 반복문이 없는지 확인해 보세요. 다시 실행하면 정상으로 돌아와요.";
  let runner = null;
  let queue = Promise.resolve();

  function getRunner() {
    if (!runner) {
      runner = new window.PDRunner.Runner({
        workerUrl: "assets/runner.js",
        base: window.PYODIDE_BASE || S.config.pyodide_base,
        harnessUrl: "tools/harness.py",
        timeoutMs: 5000,
        initTimeoutMs: 120000,
      });
      runner.onstate = (state) => {
        if (state === "failed") showRunnerBanner();
        else if (state === "ready") hideRunnerBanner();
      };
    }
    return runner;
  }

  // 한 번에 하나씩 돌린다. 줄 서 있는 동안 5초 제한 시간이 흐르지 않게 하려는 것.
  function runPython(request, box) {
    const job = queue.then(async () => {
      try {
        const r = getRunner();
        if (r.state !== "ready" && box) setBox(box, "loading", el("p", { text: LOADING_TEXT }));
        return { result: await r.run(request) };
      } catch (err) {
        if (err && err.timeout) return { timeout: true };
        if (err && err.terminated) return { timeout: true };
        return { failed: true, message: String((err && err.message) || err) };
      }
    });
    queue = job.catch(() => {});
    return job;
  }

  function setBox(box, tone, ...kids) {
    box.hidden = false;
    box.className = tone ? `${box.dataset.box} ${tone}` : box.dataset.box;
    box.replaceChildren(...kids.flat(Infinity).filter(Boolean));
  }

  function showRunnerBanner() {
    if (document.getElementById("runner-banner")) return;
    const bar = el("div", { id: "runner-banner", class: "runner-banner", role: "alert" },
      el("p", {}, el("strong", { text: "파이썬을 불러오지 못했어요." }),
        " 인터넷 연결을 확인하고 다시 실행해 보세요. 퀴즈와 로컬에서 풀기는 그대로 쓸 수 있어요."),
      el("button", { type: "button", class: "btn small", text: "닫기", on: { click: () => bar.remove() } }));
    document.body.append(bar);
  }

  function hideRunnerBanner() {
    const bar = document.getElementById("runner-banner");
    if (bar) bar.remove();
  }

  const errorLine = (err) => `${err.type}${err.message ? `: ${err.message}` : ""}${err.line ? ` (${err.line}번째 줄)` : ""}`;

  // ---------------------------------------------------------------- 퀴즈

  function onChoice(button) {
    const li = button.closest(".quiz-item");
    const data = li && DATA.get(li);
    if (!data || li.classList.contains("answered")) return;
    const pick = Number(button.dataset.index);
    markQuiz(li, data.item, pick);
    const quiz = { ...(store.getProgress(data.day).quiz || {}) };
    quiz[data.item.id] = { pick, correct: pick === data.item.answer };
    store.patchProgress(data.day, { quiz });
    refreshReport();
  }

  function markQuiz(li, item, pick) {
    const correct = pick === item.answer;
    const mark = (j) => CIRCLED[j] || String(j + 1);
    li.classList.add("answered");
    li.querySelectorAll(".choice").forEach((b, j) => {
      b.setAttribute("aria-disabled", "true");
      if (j === item.answer) b.classList.add("is-correct");
      if (j === pick && !correct) b.classList.add("is-wrong");
    });
    const fb = li.querySelector(".q-feedback");
    fb.className = `q-feedback ${correct ? "ok" : "bad"}`;
    fb.textContent = correct ? `정답이에요. ${mark(pick)}` : `아쉬워요. 고른 답은 ${mark(pick)}, 정답은 ${mark(item.answer)}이에요.`;
    li.querySelector(".q-explain").hidden = false;
  }

  // ---------------------------------------------------------------- 예제 실행

  async function runExample(fig, button) {
    const b = fig && DATA.get(fig);
    if (!b || button.disabled) return;
    const box = fig.querySelector(".io-actual");
    button.disabled = true;
    try {
      const res = await runPython({ op: "run_code", code: b.code, stdin: b.stdin || "" }, box);
      if (res.timeout) {
        setBox(box, "bad", el("p", { text: TIMEOUT_TEXT }));
      } else if (!res.result) {
        setBox(box, "bad", el("p", { text: "파이썬을 불러오지 못해 실행하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 보세요." }));
      } else {
        const r = res.result;
        const unexpected = r.error && r.error.type !== b.error;
        setBox(box, unexpected ? "bad" : "",
          el("p", { class: "io-label", text: "실행 결과" }),
          r.stdout ? codeBlock(r.stdout, "io-pre") : r.error ? null : el("p", { class: "io-empty", text: "출력 없음" }),
          r.error ? el("p", { class: "io-error", text: errorLine(r.error) }) : null);
      }
    } finally {
      button.disabled = false;
    }
  }

  // ---------------------------------------------------------------- 연습문제 · AI 검수

  async function grade(art) {
    const data = art && DATA.get(art);
    const button = art && art.querySelector('[data-action="grade"]');
    if (!data || button.disabled) return;
    const box = art.querySelector(".ex-result");
    button.disabled = true;
    try {
      const code = art.querySelector(".editor").value;
      const res = await runPython({ op: "run_tests", code, tests: data.ex.tests }, box);
      recordAttempt(data, res);
      showGrade(box, res, data.ex.tests);
      updateExStatus(art);
      refreshReport();
    } finally {
      button.disabled = false;
    }
  }

  function showGrade(box, res, tests) {
    if (res.timeout) return setBox(box, "bad", el("p", { text: TIMEOUT_TEXT }));
    if (!res.result) {
      return setBox(box, "bad", el("p", { text: "파이썬을 불러오지 못해 채점하지 못했어요. 로컬에서 풀기로 내 컴퓨터에서 채점할 수 있어요." }));
    }
    const r = res.result;
    const out = r.stdout ? [el("p", { class: "io-label", text: "내 코드의 출력" }), codeBlock(r.stdout, "io-pre")] : [];
    if (r.error) {
      return setBox(box, "bad",
        el("p", { text: "코드를 실행하다 멈춰서 테스트를 돌리지 못했어요." }),
        el("p", { class: "io-error", text: errorLine(r.error) }),
        out);
    }
    if (r.ok) return setBox(box, "ok", el("p", { text: `전부 통과! 테스트 ${r.total}개를 모두 통과했어요.` }), out);
    const failed = r.results.filter((x) => !x.passed);
    const pub = failed.filter((x) => !x.hidden);
    const hidden = failed.length - pub.length;
    return setBox(box, "bad",
      el("p", { text: `테스트 ${r.total}개 중 ${failed.length}개 실패 (통과 ${r.passed}개)` }),
      pub.length ? el("ul", { class: "fail-list" }, pub.map((x) => el("li", {},
        el("code", { text: tests[x.index].code }),
        el("span", { text: x.error === "AssertionError" ? "결과가 기대와 달라요" : x.error })))) : null,
      hidden ? el("p", { class: "fail-hidden", text: `숨김 테스트 ${hidden}개 실패. 0, 음수, 빈 값 같은 경계값을 확인해 보세요.` }) : null,
      out);
  }

  function recordAttempt(data, res) {
    if (!res.result && !res.timeout) return; // 파이썬을 못 불러온 것은 시도로 세지 않는다
    const r = res.result;
    const exs = { ...(store.getProgress(data.day).ex || {}) };
    const prev = exs[data.ex.id] || { passed: false, attempts: 0, best: null };
    const score = r ? `${r.error ? 0 : r.passed}/${r.total}` : null;
    const num = (v) => (v ? Number(v.split("/")[0]) : -1);
    exs[data.ex.id] = {
      passed: Boolean(prev.passed || (r && r.ok)),
      attempts: (prev.attempts || 0) + 1,
      best: num(score) > num(prev.best) ? score : prev.best,
    };
    store.patchProgress(data.day, { ex: exs });
  }

  function attempts(art) {
    const data = DATA.get(art);
    const rec = (store.getProgress(data.day).ex || {})[data.ex.id];
    return rec ? rec.attempts || 0 : 0;
  }

  function note(art, text, tone) {
    const p = art.querySelector(".ex-note");
    p.hidden = false;
    p.className = tone ? `ex-note ${tone}` : "ex-note";
    p.textContent = text;
  }

  function showHint(art, button) {
    const hints = [...art.querySelectorAll(".hint")];
    const next = hints.find((h) => h.hidden);
    if (!next) return;
    next.hidden = false;
    const shown = hints.filter((h) => !h.hidden).length;
    if (shown < hints.length) {
      button.textContent = `힌트 ${shown + 1}`;
    } else {
      button.textContent = "힌트를 다 봤어요";
      button.disabled = true;
    }
  }

  function toggleSolution(art, button) {
    const sol = art.querySelector(".solution");
    if (!sol.hidden) {
      sol.hidden = true;
      button.textContent = "정답 보기";
      return;
    }
    if (attempts(art) > 0) {
      revealSolution(art);
      return;
    }
    let gate = art.querySelector(".solution-gate");
    if (!gate) {
      gate = el("p", { class: "solution-gate" },
        el("span", { text: "정답은 한 번 이상 실행해 본 뒤에 열려요." }),
        el("button", { type: "button", class: "btn small", "data-action": "solution-force", text: "그래도 볼래요" }));
      art.querySelector(".ex-actions").after(gate);
    }
    gate.hidden = false;
  }

  function revealSolution(art) {
    art.querySelector(".solution").hidden = false;
    const gate = art.querySelector(".solution-gate");
    if (gate) gate.hidden = true;
    const button = art.querySelector('[data-action="solution"]');
    if (button) button.textContent = "정답 숨기기";
  }

  function resetCode(art) {
    const data = DATA.get(art);
    const ed = art.querySelector(".editor");
    if (ed.value === data.starter) return;
    if (!window.confirm("처음 코드로 되돌릴까요? 지금 쓴 코드는 사라져요.")) return;
    ed.value = data.starter;
    ed.dispatchEvent(new Event("input", { bubbles: true }));
    note(art, "처음 코드로 되돌렸어요.");
  }

  // ---------------------------------------------------------------- 로컬에서 풀기

  let harnessText = null;

  function loadHarness() {
    if (harnessText !== null) return Promise.resolve(harnessText);
    return fetch("tools/harness.py", { cache: "no-cache" })
      .then((resp) => {
        if (!resp.ok) throw new Error(`채점기를 받지 못했어요 (HTTP ${resp.status})`);
        return resp.text();
      })
      .then((text) => (harnessText = text));
  }

  async function localFile(art) {
    const data = DATA.get(art);
    const harnessSrc = await loadHarness();
    const code = art.querySelector(".editor").value;
    return {
      name: `day${pad2(data.day)}_${data.ex.id}.py`,
      text: Core.buildLocalFile({ day: data.day, ex: data.ex, code, harnessSrc }),
    };
  }

  async function downloadLocal(art) {
    try {
      const { name, text } = await localFile(art);
      const url = URL.createObjectURL(new Blob([text], { type: "text/x-python;charset=utf-8" }));
      const a = el("a", { href: url, download: name, hidden: true });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      note(art, `${name} 파일을 받았어요. VS Code에서 열고 터미널에서 실행하면 채점 결과가 나와요(맥은 python3 ${name}, 윈도우는 python ${name}).`);
    } catch (err) {
      note(art, "파일을 만들지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.", "bad");
    }
  }

  async function copyLocal(art) {
    try {
      const { text } = await localFile(art);
      await copyText(text);
      note(art, "로컬 파일 내용을 복사했어요. VS Code 새 파일에 붙여 넣고 .py로 저장한 뒤 실행하세요.");
    } catch (err) {
      note(art, "복사하지 못했어요. 로컬에서 풀기로 파일을 받아 주세요.", "bad");
    }
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch (e) {
        /* 아래 방법으로 다시 시도 */
      }
    }
    const ta = el("textarea", { class: "sr-only", readonly: true, "aria-hidden": "true" });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    if (!ok) throw new Error("copy failed");
  }

  // ---------------------------------------------------------------- 편집기 키

  // 바뀐 부분만 insertText로 넣어서 Ctrl+Z(되돌리기)가 살아 있게 한다.
  function replaceValue(ta, text, s, e) {
    const old = ta.value;
    let a = 0;
    while (a < old.length && a < text.length && old[a] === text[a]) a++;
    let b = 0;
    while (b < old.length - a && b < text.length - a && old[old.length - 1 - b] === text[text.length - 1 - b]) b++;
    ta.setSelectionRange(a, old.length - b);
    let ok = false;
    try {
      ok = document.execCommand("insertText", false, text.slice(a, text.length - b));
    } catch (err) {
      ok = false;
    }
    if (!ok || ta.value !== text) {
      ta.value = text;
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    }
    ta.setSelectionRange(s, e);
  }

  function onEditorKey(ev) {
    const ta = ev.target;
    if (["Shift", "Control", "Alt", "Meta"].includes(ev.key)) return;
    if (ev.key === "Escape") {
      ta.dataset.tabOut = "1"; // 다음 Tab은 편집기 밖으로 나간다
      return;
    }
    if (ev.key === "Tab" && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
      if (ta.dataset.tabOut) {
        delete ta.dataset.tabOut;
        return;
      }
      ev.preventDefault();
      const r = Core.handleTab(ta.value, ta.selectionStart, ta.selectionEnd, ev.shiftKey);
      replaceValue(ta, r.text, r.s, r.e);
      return;
    }
    delete ta.dataset.tabOut;
    if (ev.key !== "Enter" || ev.isComposing || ev.keyCode === 229) return;
    if (ev.ctrlKey || ev.metaKey) {
      ev.preventDefault();
      grade(ta.closest(".ex, .review"));
      return;
    }
    if (ev.shiftKey || ev.altKey || ta.selectionStart !== ta.selectionEnd) return;
    ev.preventDefault();
    const r = Core.indentOnEnter(ta.value, ta.selectionStart);
    replaceValue(ta, r.text, r.cursor, r.cursor);
  }

  // ---------------------------------------------------------------- 이벤트 위임

  function onAppClick(ev) {
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target) return;
    if (target.closest(".report-link")) {
      refreshReport();
      return;
    }
    const choice = target.closest(".choice");
    if (choice) {
      onChoice(choice);
      return;
    }
    const button = target.closest("button[data-action]");
    if (!button) return;
    const action = button.dataset.action;
    if (action === "run-example") {
      runExample(button.closest(".example"), button);
      return;
    }
    const art = button.closest(".ex, .review");
    if (!art) return;
    if (action === "grade") grade(art);
    else if (action === "hint") showHint(art, button);
    else if (action === "solution") toggleSolution(art, button);
    else if (action === "solution-force") revealSolution(art);
    else if (action === "local") downloadLocal(art);
    else if (action === "copy") copyLocal(art);
    else if (action === "reset") resetCode(art);
  }

  function onAppKey(ev) {
    const ta = ev.target;
    if (ta instanceof HTMLTextAreaElement && ta.classList.contains("editor")) onEditorKey(ev);
  }

  // ---------------------------------------------------------------- 시작

  async function boot() {
    const skip = document.querySelector("[data-skip]");
    if (skip) {
      skip.addEventListener("click", (ev) => {
        ev.preventDefault();
        app.focus();
      });
    }
    try {
      const [config, curriculum, manifest] = await Promise.all([
        getJSON("src/config.json"), getJSON("src/curriculum.json"), getJSON("issues/manifest.json")]);
      S.config = config;
      S.curriculum = curriculum;
      S.manifest = manifest;
    } catch (err) {
      showError(err);
      return;
    }
    app.addEventListener("click", onAppClick);
    app.addEventListener("keydown", onAppKey);
    app.addEventListener("input", onAppInput);
    app.addEventListener("change", onAppInput);
    window.addEventListener("hashchange", route);
    await route();
  }

  boot();
})();
