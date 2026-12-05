# 파이썬 데일리 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 50일 동안 매일 04:47(KST)에 Claude가 새 호를 쓰고 검증해 GitHub Pages에 올리는 파이썬 학습 매거진 사이트와 발행 작업을 만든다.

**Architecture:** 저장소 루트가 곧 정적 사이트다(GitHub Pages, `.nojekyll`). 페이지는 `issues/*.json`을 읽어 그리고, 연습문제는 Web Worker 안의 Pyodide로 `tools/harness.py`(채점 규칙)를 실행해 채점한다. 진도는 localStorage에 저장하고, 학습 보고는 미리 채운 GitHub 이슈로 받는다. 매일 이 대화창에 걸린 예약 작업이 `git pull` → 새 호 JSON 작성 → `tools/verify.py` 통과 → commit·push 순서로 돈다.

**Tech Stack:** Python 3.13 (검증·채점), Pyodide 0.29.5 (Python 3.13.2, 브라우저), 순수 HTML/CSS/JS (빌드 도구 없음), pytest 9, node:test (Node 22), Playwright (로컬 e2e, CDN 요청은 로컬 사본으로 대체), git + gh (이 세션에 붙인 저장소), claude-code-remote `create_trigger`.

**Spec:** `docs/design.md` (저장소 안)

## Global Constraints

- 저장소: `JunKimKR/python_study_withme`(공개). push 대상은 `main`(병목 레이더·아침신문과 같은 방식). Pages 주소는 `https://junkimkr.github.io/python_study_withme/`
- 시작일 `2026-12-07`, 시간대 `Asia/Seoul`, 총 50일. N일차 날짜 = 시작일부터 `skip_dates`를 뺀 N번째 날짜
- 호 종류: 1=`first`, 7·14·21·28·35·42=`sunday`, 49=`mock`, 50=`final`, 19·26=`light`, 나머지=`weekday`
- 발행 예약: `CRON_TZ=Asia/Seoul 47 4,6 * * *`, 이 대화창에 건다. 이미 발행됐으면 즉시 종료한다
- 콘텐츠 코드: Python 3.13 + 표준 라이브러리만. 연습문제는 함수형(매개변수 입력, `input()` 금지)
- Pyodide 기본 경로는 `https://cdn.jsdelivr.net/pyodide/v0.29.5/full/`. 테스트에서만 `window.PYODIDE_BASE`로 덮어쓴다
- 웹폰트(Google Fonts 등)는 실패해도 시스템 글꼴로 대체되게 한다
- 제한 시간: 브라우저 실행 5초, 검증 예제 10초, 모범답안 2초
- 외부 링크: `https://docs.python.org/3/`로 시작하는 것만
- 문체·디자인
  - 문체는 해요체, 매거진 이름은 `파이썬 데일리`
  - 색: 주색 `#3776AB`, 강조 `#FFD43B`. 라이트·다크 모두 지원
  - 360px 폭에서 가로 넘침 없음. 파이썬 로고 사용 금지
- 해시는 `#today`, `#day-12`, `#archive`, `#map`, `#progress`만 쓴다
- 파일에서 읽은 값은 전부 텍스트로 다룬다(`textContent` 또는 escape). 본문 마크다운은 `MiniMD`로만 그린다
- localStorage 키는 `pd:progress:day-NN`, `pd:code:day-NN-<eid>`(NN은 두 자리)
- 학습 보고 이슈: 제목 `N일차 학습 보고`, 라벨 `report`
- 커밋 메시지는 한국어. 매일 발행 커밋은 `N일차 발행`

## Review Focus

1. **jsdelivr에서 Pyodide를 못 불러오는 경우**(학교 망 차단 등): 읽기·퀴즈·로컬 다운로드는 그대로 되고, 안내 배너가 뜬다. Task 6·8에서 잘못된 base로 e2e 테스트
2. **localStorage가 막힌 경우**(사생활 보호 모드): 메모리 저장으로 계속 돌고, "이번 방문에만 저장돼요" 안내가 뜬다. Task 9 e2e
3. **무한 루프·대량 출력**: 5초에 작업 스레드를 끊고 다시 만든다. 출력은 `OUTPUT_LIMIT` 20000자에서 자른다. Task 1·6 테스트
4. **오늘 호가 없는 아침**(발행 실패): 최신 호와 "오늘 호 준비 중"을 보여 준다. Task 5 `currentIssue` 테스트, Task 7 e2e
5. **생성된 JSON 안의 위험한 문자열**(`<script>`, `javascript:` 링크): 글자 그대로 보인다. Task 5 markdown 테스트

---

## 파일 구조 (저장소 루트 = 사이트, `$REPO` = 클론 경로)

```
index.html  .nojekyll  .gitignore(vendor/, __pycache__/, .pytest_cache/)
assets/app.css  app.js  core.js  markdown.js  runner.js  runner-client.js
issues/manifest.json        {"issues":[{day,date,title,kind,part,minutes,published_at}]}
issues/day-01.json          제1호 (기준 견본)
src/config.json             {"name","start_date","timezone","total_days","skip_dates","pyodide_base","repo"}
src/curriculum.json         {"days":[{day,kind,part,title,topics[],notes}]}
src/STYLE.md  src/SCHEMA.md  src/RUNBOOK.md
src/journal.json            {"entries":[{date,day,notes}],"requests":[{date,text,status}]}
tools/harness.py            채점 규칙 (브라우저·검증·로컬 파일이 공유)
tools/verify.py             발행 전 검증 CLI
tests/test_harness.py  test_curriculum.py  test_verify.py  fixtures/issue_min.json
tests/js/core.test.mjs  markdown.test.mjs
tests/e2e/runner.html  runner.mjs  smoke.mjs
docs/design.md  docs/superpowers/plans/2026-12-05-python-daily.md
vendor/pyodide/             로컬 e2e 전용(npm pyodide@0.29.5), 커밋하지 않음
```

---

### Task 0: 저장소 연결

- [ ] **Step 1: 저장소를 붙인다.** `add_repo(owner:"JunKimKR", repo:python_study_withme, access:"push")` → 안내된 명령으로 `/home/user/python_study_withme`에 클론한다. 클론이 끝나면 `register_repo_root`를 호출한다
- [ ] **Step 2: 기본 파일을 넣는다.** `/home/user/python-daily/docs`를 `$REPO/docs`로 옮긴다. `.nojekyll`, `.gitignore`를 만든다
- [ ] **Step 3: 커밋하고 push한다.** 메시지 `설계서와 구현 계획`으로 커밋하고 `git push -u origin main`
- [ ] **Step 4: API를 확인한다.** `gh api repos/JunKimKR/python_study_withme --jq .full_name`이 이름을 출력하면 API 접근이 된다

### Task 1: 채점기 `harness.py`

**Files:** Create `tools/harness.py`, Test `tests/test_harness.py`

**Interfaces — Produces:**
- `OUTPUT_LIMIT = 20000`, `TRUNC_MARK = "\n…(출력이 길어서 잘렸어요)\n"`
- `ErrorInfo = {"type": str, "message": str, "line": int | None, "traceback": str}`. `line`은 사용자 코드(파일명 `<user>`) 기준
- `run_code(code: str, stdin: str = "") -> {"stdout": str, "error": ErrorInfo | None}`
- `run_tests(code: str, tests: list[{"code": str, "hidden": bool}], stdin: str = "") -> TestReport`
- `run_tests_ns(ns: dict, tests) -> TestReport`. 각 테스트는 `exec(test["code"], dict(ns))`로 실행
- `TestReport = {"ok": bool, "error": ErrorInfo | None, "stdout": str, "results": [{"index": int, "hidden": bool, "passed": bool, "error": str | None}], "passed": int, "total": int}`. 실패 메시지는 `"AssertionError"` 또는 `"NameError: name 'f' is not defined"` 형식
- `run_json(request_json: str) -> str`. 요청은 `{"op": "run_code" | "run_tests", "code", "tests"?, "stdin"?}`
- `local_main(ns: dict, tests) -> int`. 한국어 보고를 출력하고, 전부 통과면 0, 아니면 1

- [ ] **Step 1: 실패하는 테스트를 쓴다.** `importlib`로 `tools/harness.py`를 불러온다.
  - `run_code("print('hi')") == {"stdout": "hi\n", "error": None}`
  - `run_code("x = (\n")["error"]` → 타입 `"SyntaxError"`, `line == 1`
  - `run_code("a = 1\nb = a / 0\n")["error"]` → 타입 `ZeroDivisionError`, `line == 2`
  - `run_code("input()")["error"]["type"] == "EOFError"`
  - `run_code("print(input())", stdin="abc\n")["stdout"] == "abc\n"`
  - `run_code("print('x'*30000)")["stdout"]` → `TRUNC_MARK`로 끝나고 길이 ≤ 20000 + `len(TRUNC_MARK)`
  - 코드 `def f(x): return x*2`, 테스트 `[{"code":"assert f(2)==4","hidden":False},{"code":"assert f(3)==7","hidden":True}]` → `passed==1`, `total==2`, `ok is False`, `results[1]["error"].startswith("AssertionError")`
  - 격리: 테스트1 `x = 5`, 테스트2 `assert 'x' not in dir()` → 둘 다 통과
  - 코드 `def f(:` → `ok False`, `error["type"]=="SyntaxError"`, `results==[]`, `passed==0`, `total==2`
  - `json.loads(run_json(json.dumps({"op":"run_tests",...})))`가 `run_tests(...)`와 같다
  - `local_main`(capsys): 전부 통과 → 0을 돌려주고 출력에 `"모든 테스트 통과"`. 실패 → 1을 돌려주고 출력에 `"실패"`
- [ ] **Step 2: 실행해서 실패를 확인한다.** `cd $REPO && python3 -m pytest -q tests/test_harness.py` → FAIL
- [ ] **Step 3: 구현한다.** `compile(code, "<user>", "exec")` 후 `redirect_stdout`로 출력을 잡는다. `sys.stdin`은 `io.StringIO(stdin)`으로 바꿨다가 끝나면 되돌린다. 표준 라이브러리만 쓴다
- [ ] **Step 4: 통과를 확인한다.** 같은 명령 → PASS. 커밋 `채점기 추가`

### Task 2: 달력·커리큘럼 데이터

**Files:** Create `src/config.json`, `src/curriculum.json`, `tools/verify.py`(이 단계에서는 날짜 함수만), Test `tests/test_curriculum.py`

**Interfaces — Produces:**
- `verify.load_json(path) -> Any`
- `verify.expected_date(day: int, config: dict) -> datetime.date`
- `config.json` = `{"name":"파이썬 데일리","start_date":"2026-12-07","timezone":"Asia/Seoul","total_days":50,"skip_dates":[],"pyodide_base":"https://cdn.jsdelivr.net/pyodide/v0.29.5/full/","repo":"JunKimKR/python_study_withme"}`
- `curriculum.json`: 제목·주제는 설계서 6장 표에서 가져온다(`topics`는 "핵심 내용"을 나누고 필요하면 보충)

- [ ] **Step 1: 실패하는 테스트를 쓴다.**
  - `test_fifty_days_in_order`
  - `test_kinds`: Global Constraints의 종류 규칙과 일치
  - `test_sundays_are_review_without_skips`: `weekday()==6` ⇔ `kind in {"sunday","mock"}`
  - `test_expected_date_bounds`: 1일차 → 2026-12-07, 50일차 → 2027-01-25
  - `test_expected_date_with_skip`: `skip_dates=["2026-12-09"]`이면 3일차 → 2026-12-10
  - `test_titles_match_design`: 22 → "복잡도", 45 → "DP ②", 50 → "졸업호"
  - `test_parts`: 1–14 → 1, 15–21 → 2, 22–46 → 3, 47–50 → 4
  - `test_topics_nonempty`: 모든 날짜의 `len(topics) >= 3`
- [ ] **Step 2: 실행해서 실패를 확인한다.** `python3 -m pytest -q tests/test_curriculum.py` → FAIL
- [ ] **Step 3: 구현한다.** JSON 두 개를 쓰고 `expected_date`를 구현한다(표에서 스크립트로 생성해도 됨)
- [ ] **Step 4: 통과를 확인한다.** PASS. 커밋 `달력과 커리큘럼`

### Task 3: 발행 전 검증기 `verify.py` + `SCHEMA.md`

**Files:** Modify `tools/verify.py`, Create `src/SCHEMA.md`, `tests/fixtures/issue_min.json`(2일차 `weekday` 최소 유효 호), Test `tests/test_verify.py`

**Interfaces**
- **Consumes:** harness(Task 1)를 하위 프로세스(`python3 -I`)에서 `importlib`로 불러와 `run_json`을 호출한다. 달력·커리큘럼(Task 2)
- **Produces:**
  - `KIND_RULES`
  - `check_structure(issue, curriculum, config) -> list[str]`
  - `check_links(issue) -> list[str]`
  - `check_code(issue, harness_path, timeout=10.0) -> list[str]`
  - `verify_file(issue_path, site_root=None) -> list[str]`. 기본 `site_root`는 issue 파일의 두 단계 위
  - `main(argv) -> int`. CLI는 `python3 tools/verify.py issues/day-NN.json`. 성공 시 `OK day-NN`을 출력하고 0, 실패 시 문제 목록을 출력하고 1
- **호 JSON 형식** (SCHEMA.md에 예시와 함께 기록)
  - 최상위: `schema:1, day, date, kind, part, title, subtitle, goals[3], timeplan[{label,minutes}], tip, letters?[{q,a}], errata?[str], quiz{title, items[]}, sections[{id,title,blocks[]}], exercises[], review|null, wrapup{summary[3], checklist[]}`
  - quiz item: `{id, from_day, type:"choice"|"output", prompt, code?, choices?, answer, explain}`
  - block: `{type:"md",text}` | `{type:"code",code,expected|null,stdin?}` | `{type:"pitfall",title,text}` | `{type:"note",text}`
  - exercise: `{id, stars(1~4), title, prompt, starter, tests[{code,hidden}], hints[2], solution, explain, optional:bool, tag?:"project"|"retry"}`
  - review: `{id:"r1", title, prompt, buggy, tests[], solution, explain, bugs(1~3)}`

**KIND_RULES**

| kind | quiz | 필수 문제 | 선택 문제 | review | 분 | 본문 글자 |
|---|---|---|---|---|---|---|
| first | 10 | 8 | 0–2 | 1 | 150–210 | 3000–14000 |
| weekday | 5 | 8 | 0–2 | 1 | 150–210 | 3000–14000 |
| light | 5 | 5–6 | 1–3 | 1 | 110–210 | 2000–10000 |
| sunday | 15 | 4–7 (`tag:"project"` 정확히 1) | 0–2 | 0–1 | 150–210 | 500–8000 |
| mock | 0–5 | 5 | 0–1 | 0 | 150–210 | 0–5000 |
| final | 10 | 2–5 | 0–2 | 0–1 | 90–210 | 1000–10000 |

- `first`·`weekday`의 필수 문제는 ★1·★2·★3이 각각 1개 이상이고, 별은 1~3만
- 모든 문제·review: 공개 테스트 1개 이상, 숨김 테스트 3개 이상
- 본문 글자 = sections의 md·pitfall·note 텍스트 길이 합
- id는 전체에서 중복 없음
- `day`는 파일명과 일치. `date == expected_date`. `title == curriculum title`
- timeplan 합계는 위 범위 안
- 퀴즈 `from_day`는 진단 문항(`first`·`final`)이면 0, 그 밖에는 1 이상 `day` 미만

- [ ] **Step 1: 픽스처와 실패하는 테스트를 쓴다.**
  - `test_fixture_is_valid`: `verify_file(fixture) == []`
  - `test_wrong_quiz_count`: 메시지에 `"quiz"` 포함
  - `test_solution_failing`: 메시지에 그 문제 id 포함
  - `test_starter_passing`: 메시지에 `"starter"` 포함
  - `test_too_few_hidden`: 메시지에 `"hidden"` 포함
  - `test_output_quiz_mismatch`: 메시지에 퀴즈 id 포함
  - `test_example_expected_mismatch`: 메시지에 섹션 id 포함
  - `test_review_buggy_passing`: 메시지에 `"r1"` 포함
  - `test_external_link`: `https://example.com` → `"link"` 포함. docs.python.org는 통과
  - `test_example_timeout`: `while True: pass`, `timeout=1.0` → `"timeout"` 포함
  - `test_cli_exit_codes`: 정상 → 0, 깨진 사본 → 1
- [ ] **Step 2: 실행해서 실패를 확인한다.** `python3 -m pytest -q tests/test_verify.py` → FAIL
- [ ] **Step 3: 구현한다.** 출력 비교는 줄 끝 공백과 마지막 빈 줄을 무시한다
- [ ] **Step 4: 통과를 확인한다.** `python3 -m pytest -q tests` → 전부 PASS. 커밋 `발행 전 검증기`

### Task 4: 작성 규칙 `STYLE.md` + 제1호

**Files:** Create `src/STYLE.md`, `issues/day-01.json`, `issues/manifest.json`, `src/journal.json`(빈 구조)

- [ ] **Step 1: STYLE.md를 쓴다.** 다음을 넣는다.
  - 해요체, 코너별 시간(설계서 7장)
  - 별점 기준: ★1 5~8분 / ★2 12~15분 / ★3 20~25분 / ★4 도전
  - 회상 퀴즈 출처(1·3·7일 전)
  - AI 검수 버그 유형
  - 테스트 규칙: 결정적일 것, 숨김 테스트에 경계값·빈 입력 포함
  - 금지 사항: 외부 패키지, `input()`, 무작위·시간 의존, 확인 안 된 링크, 학습 보고의 개인정보 인용
  - 조정 규칙(설계서 9장)
- [ ] **Step 2: 제1호를 쓴다.** `kind:"first"`로 다음을 담는다.
  - 진단 퀴즈 10문항
  - 섹션 5개: 환경 세팅(Python 3.13·VS Code, 이 매거진 사용법, 학습 보고 방법), 값과 자료형, 연산자(0.1+0.2 함정), 변수와 이름, print와 f-string
  - 문제: ★1×3, ★2×3, ★3×2, 선택 ★4 1개
  - AI 검수: 평균·최댓값 함수(`//`, 최댓값 초기값 0, 빈 리스트)
  - 마무리
- [ ] **Step 3: 검증한다.** `python3 tools/verify.py issues/day-01.json` → `OK day-01`
- [ ] **Step 4: 자기 검토 후 커밋한다.** 설명 문장의 사실 오류와 분량(timeplan)을 다시 확인한다. 커밋 `1일차 원고`

### Task 5: `core.js` + `markdown.js`

**Files:** Create `assets/core.js`, `assets/markdown.js`, Test `tests/js/core.test.mjs`, `tests/js/markdown.test.mjs`

**Interfaces — Produces** (UMD: 브라우저 전역 + `module.exports`)
- `MiniMD.escapeHtml(s)`, `MiniMD.renderInline(s)`, `MiniMD.render(md) -> html`
  - 지원: 문단, `**굵게**`, `` `코드` ``, `[t](https://…)`, `- ` 목록, `1. ` 목록, `### `, 표, ``` 코드 블록, `> ` 인용
  - 링크는 `https://`만 `<a href … target="_blank" rel="noopener noreferrer">`로 그린다
- `PDCore.dayDate(config, day) -> "YYYY-MM-DD"`, `PDCore.dayForDate(config, iso) -> number | null`
- `PDCore.todayISO(now = new Date(), tz = "Asia/Seoul") -> "YYYY-MM-DD"`
- `PDCore.currentIssue(manifest, todayIso) -> {entry, isToday} | null`
- `PDCore.aggregate(progressByDay, manifest) -> {doneDays, streak, passed, attempted, totalRequired, minutes}`. `streak`은 가장 최근 발행 호부터 거꾸로 연속 완료한 호 수
- `PDCore.buildLocalFile({day, ex, code, harnessSrc}) -> string`. 머리 주석 + 사용자 코드 + `TESTS = json.loads(<JSON 문자열 리터럴>)` + harness 전문 + `if __name__ == "__main__": raise SystemExit(local_main(globals(), TESTS))`
- `PDCore.reportIssueUrl({repo, day, title, stats, feedback}) -> string`
  - 결과 형식: `https://github.com/<repo>/issues/new?title=…&labels=report&body=…`
  - 본문은 한국어 목록이다: 일차, 퀴즈 a/b, 문제 통과 a/b(선택 포함), AI 검수, 난이도, 걸린 시간, 막힌 곳·질문, 오류 신고, 맨 앞에 개인정보 주의 주석
  - 메모는 1500자에서 자른다
- `PDCore.handleTab(text, s, e, shift) -> {text, s, e}`, `PDCore.indentOnEnter(text, cursor) -> {text, cursor}`. 4칸 들여쓰기

- [ ] **Step 1: 실패하는 테스트를 쓴다.**
  - markdown
    - `<script>alert(1)</script>` → `<script`가 없고 `&lt;script&gt;`가 있음
    - `**b**` → `<strong>b</strong>`
    - `` `c` `` → `<code>c</code>`
    - `[x](javascript:alert(1))` → `href` 없음
    - docs 링크 → `href="https://docs.python.org/3/…"`
    - 목록·번호 목록·표·코드 블록(escape)·`###`·인용이 각각 해당 태그를 만든다
  - core
    - `dayDate(cfg,1)=="2026-12-07"`, `dayDate(cfg,50)=="2027-01-25"`, skip 반영
    - `dayForDate(cfg,"2026-12-06")===null`
    - `todayISO(new Date("2026-12-06T16:30:00Z"))=="2026-12-07"`
    - `currentIssue`: 1·2일차만 있고 오늘이 12-09 → `{entry: 2일차, isToday:false}`. 빈 manifest → `null`
    - `aggregate`: 1·2일차 완료, 3일차 미완료 → `doneDays 2`, `streak 0`
    - `buildLocalFile` 결과를 `python3 -`로 실행하면, 정답 코드 → 종료 코드 0, 시작 코드 → 1
    - `reportIssueUrl`
      - URL이 `https://github.com/JunKimKR/python_study_withme/issues/new?`로 시작
      - 디코드한 title == `"3일차 학습 보고"`, labels == `"report"`
      - body에 `"퀴즈: 4/5"` 포함
      - 메모가 3000자여도 URL 길이 < 8000
    - `indentOnEnter("def f():", 8)` → `"def f():\n    "`
- [ ] **Step 2: 실행해서 실패를 확인한다.** `node --test tests/js/` → FAIL
- [ ] **Step 3: 구현한다.**
- [ ] **Step 4: 통과를 확인한다.** `node --test tests/js/` → PASS. 커밋 `화면 공통 함수`

### Task 6: 실행기 (Worker + Runner)

**Files:** Create `assets/runner.js`, `assets/runner-client.js`, `tests/e2e/runner.html`, `tests/e2e/runner.mjs`. `vendor/pyodide/`는 `npm pack pyodide@0.29.5`를 압축 해제해 만든다

**Interfaces**
- **Worker 메시지:**
  - 들어옴 `{type:"init", base, harness}` → 나감 `{type:"ready"}` | `{type:"init-error", message}`
  - 들어옴 `{type:"run", id, request}` → 나감 `{type:"result", id, result}`
- **`new PDRunner.Runner({workerUrl, base, harnessUrl, timeoutMs = 5000, initTimeoutMs = 60000})`**
  - `.state`: `"idle"|"loading"|"ready"|"failed"`
  - `.ensure()`
  - `.run(request) -> Promise<result>`. 제한 시간을 넘기면 `{timeout:true}`로 reject하고 작업 스레드를 terminate한다. 다음 호출 때 새로 만든다
  - `.onstate`

- [ ] **Step 1: e2e 테스트를 쓴다.** `runner.mjs`는 다음을 한다.
  - `python3 -m http.server 8765 --directory $REPO`를 띄우고 `/tests/e2e/runner.html`을 연다 (base `/vendor/pyodide/`)
  - `run_code print` → `"hi\n"`
  - `run_tests` 1/2 통과
  - `while True: pass` → 6초 안에 timeout, 바로 다음 실행은 성공
  - base `/nope/` → 20초 안에 `state=="failed"`
- [ ] **Step 2: 실행해서 실패를 확인한다.** `node tests/e2e/runner.mjs` → FAIL
- [ ] **Step 3: 구현한다.** `importScripts(base+"pyodide.js")` → `loadPyodide({indexURL: base})` → `runPython(harness)`. 실행은 `pyodide.globals.get("run_json")`으로 한다
- [ ] **Step 4: 통과를 확인한다.** `ALL PASS`. 커밋 `브라우저 실행기`

### Task 7: 페이지 골격과 화면 렌더링

**Files:** Create `index.html`, `assets/app.css`, `assets/app.js`, `tests/e2e/smoke.mjs`

**Interfaces — Consumes:** `MiniMD`, `PDCore`(Task 5), 호 형식(Task 3), `manifest.json`, `curriculum.json`, `config.json`

- [ ] **Step 1: 디자인을 정한다.** frontend-design 스킬을 불러온다. 아이디어는 매일 나오는 잡지 표지이고, 표지 그림은 50칸 달력(완료·오늘·예정)이다
- [ ] **Step 2: smoke e2e를 쓴다.** 서버는 Task 6과 같고, Playwright `addInitScript`로 `PYODIDE_BASE`를 로컬로 지정한다.
  - `#today` → 1일차 제목이 보임
  - `#archive` → 1개
  - `#map` → 50칸, 1일차만 링크
  - `#progress` → 숫자가 보임
  - `#day-1` → `#today`와 같은 호
  - 시계를 2026-12-09로 고정 → "오늘 호 준비 중"
  - 360px 폭 → `scrollWidth <= clientWidth`
  - 라이트·다크(`prefers-color-scheme`) 스크린샷
- [ ] **Step 3: 실행해서 실패를 확인한다.** `node tests/e2e/smoke.mjs` → FAIL
- [ ] **Step 4: 구현한다.** 렌더링, 해시 라우팅, 코너 이동 줄을 만든다
- [ ] **Step 5: 통과를 확인하고 스크린샷을 본다.** PASS 후 스크린샷을 직접 보고 겹침·잘림을 고친다. 커밋 `페이지 골격`

### Task 8: 상호작용 (퀴즈·편집기·실행·채점·힌트·정답·로컬 파일)

**Files:** Modify `assets/app.js`, `assets/app.css`, `tests/e2e/smoke.mjs`

- [ ] **Step 1: e2e 테스트를 추가한다.**
  - 퀴즈 선택 → 정답·오답 표시와 해설
  - e1에 모범답안 입력 후 실행 → "전부 통과"
  - 시작 코드로 실행 → 실패 개수. 공개 테스트는 코드가 보이고 숨김 테스트는 개수만
  - `while True: pass` → "5초를 넘겨서 멈췄어요", 다음 실행은 정상
  - 정답 보기는 실행 1회 후 또는 "그래도 볼래요"로 열림
  - 로컬에서 풀기 → 다운로드된 `.py`를 `python3`로 실행하면 정답 코드일 때 종료 코드 0. 복사 버튼도 같은 내용
  - 예제 실행 → 출력이 보임
  - base `/nope/` → 안내 배너가 뜨고, 퀴즈와 로컬 파일은 계속 됨
- [ ] **Step 2: 실행해서 실패를 확인한다.** 새 항목 FAIL
- [ ] **Step 3: 구현한다.** Runner는 첫 실행 때 만들고 "파이썬 불러오는 중(처음 한 번, 약 12MB)"을 표시한다
- [ ] **Step 4: 통과를 확인한다.** PASS. 커밋 `문제 풀이 기능`

### Task 9: 저장(localStorage) + 진도 화면 + 학습 보고

**Files:** Modify `assets/app.js`, `tests/e2e/smoke.mjs`

**Interfaces**
- `createStore() -> {mode:"local"|"memory", getProgress(day), patchProgress(day, partial), getCode(day,eid), setCode(day,eid,code), allProgress()}`
- 진도 값: `{day, done, quiz:{qid:{pick, correct}}, ex:{eid:{passed, attempts, best:"3/5"}}, rating:1-5|null, minutes:int|null, note, errorReport, updatedAt}`

- [ ] **Step 1: e2e 테스트를 추가한다.**
  - 코드 입력·실행 후 새로고침 → 코드와 시도 횟수가 남음
  - localStorage가 예외를 던지게 만들면 → "이번 방문에만 저장돼요" 표시, 기능은 정상
  - 피드백을 입력하면 → 학습 보고 버튼의 href가 `reportIssueUrl` 결과와 같음(난이도·시간·메모 반영)
  - 완료 체크 → `#progress`의 완료 1
  - "기기마다 따로 저장돼요" 안내가 진도 화면에 보임
- [ ] **Step 2: 실행해서 실패를 확인한다.** 새 항목 FAIL
- [ ] **Step 3: 구현한다.** 쓰기는 800ms 디바운스로 하고, 값이 바뀐 경우에만 쓴다
- [ ] **Step 4: 통과를 확인한다.** 전체 테스트를 실행한다: `python3 -m pytest -q tests && node --test tests/js/ && node tests/e2e/runner.mjs && node tests/e2e/smoke.mjs` → 전부 PASS. 커밋 `진도와 학습 보고`

### Task 10: GitHub Pages 배포

- [ ] **Step 1: push한다.** `git push origin main` (네트워크 오류면 2·4·8·16초 간격으로 최대 4번)
- [ ] **Step 2: Pages를 켠다.** 다음 API를 먼저 시도한다.

  ```
  gh api -X POST repos/JunKimKR/python_study_withme/pages -f build_type=legacy -f "source[branch]=main" -f "source[path]=/"
  ```

  403 또는 404면 사용자에게 설정을 부탁한다: Settings → Pages → Deploy from a branch → `main` / `(root)`
- [ ] **Step 3: 빌드를 확인한다.** `gh api repos/JunKimKR/python_study_withme/pages/builds/latest --jq .status`가 `built`면 통과. `report` 라벨이 없으면 `gh label create report`로 만든다
- [ ] **Step 4: 발행본을 대조한다.** `gh api repos/JunKimKR/python_study_withme/contents/issues/day-01.json`의 sha가 로컬 `git rev-parse HEAD:issues/day-01.json`과 같아야 한다

### Task 11: 매일 발행 작업 — 절차서와 예약

**Files:** Create `src/RUNBOOK.md`, `docs/trigger-prompt.md`

**Interfaces:** 예약 프롬프트는 사용자의 기존 두 예약과 같은 형식으로 쓴다(한국어, 번호 단계, "아무도 지켜보지 않으니 끝까지 혼자 진행"). 단계는 설계서 9장 '순서'와 같다. 이슈 처리는 다음 명령으로 한다.
- 읽기: `gh issue list --label report --state open --json number,title,body`
- 반영 후: `gh issue comment` → `gh issue close`

- [ ] **Step 1: RUNBOOK과 예약 프롬프트를 쓰고 커밋·push한다.** 두 문서에 다음을 넣는다.
  - 50일 초과 시 `list_triggers`에서 '파이썬 데일리 발행'을 찾아 `update_trigger(enabled:false)`
  - 검증은 최대 5회
  - 보고 형식: `파이썬 데일리 N일차 발행: <제목> · <주소> · 조정: <한 줄>`
- [ ] **Step 2: 예약을 만든다.**
  - `create_trigger`: name `"파이썬 데일리 발행"`, cron `CRON_TZ=Asia/Seoul 47 4,6 * * *`, 대상은 이 대화창(기본값), `initiation:"human_request"`
  - `list_triggers`로 확인한다: `next_run_at`이 다음 04:47 KST인지
- [ ] **Step 3: 시험 실행을 한다.** `fire_trigger`로 바로 한 번 실행한다. 시작 전이므로 "아직 시작 전"으로 끝나면 정상이다. 시험 실행은 이번 턴이 끝난 뒤 이 대화창에서 돈다

### Task 12: 최종 점검과 인계

- [ ] **Step 1: 전체 테스트를 돌린다.** Task 9의 전체 명령 → 전부 PASS
- [ ] **Step 2: 사용자에게 보고한다.**
  - Pages 주소
  - 1일차에 확인할 3가지: 폰·PC에서 열기, e1 실행 버튼, 학습 보고 보내기
  - 다음 자동 발행 시각
  - 문제가 생기면 이 대화창에 말하면 된다는 안내
