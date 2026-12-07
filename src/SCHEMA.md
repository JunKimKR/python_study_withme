# 호(issue) JSON 형식 — schema 1

매일 발행 작업은 이 문서대로 `issues/day-NN.json`(두 자리, 예: `day-02.json`, UTF-8)을 쓴다.
쓴 뒤에는 반드시 `python3 tools/verify.py issues/day-NN.json`을 돌려 `OK day-NN`이 나와야 발행한다.
검증기는 아래 규칙을 모두 기계로 확인한다. **설명 문장이 맞는지는 확인하지 못한다.** 그건 쓰는 사람이 책임진다.

전체 예시는 `tests/fixtures/issue_min.json`(2일차 최소 유효 호)을 본다.

## 1. 최상위

| 키 | 형식 | 규칙 |
|---|---|---|
| `schema` | `1` | 항상 1 |
| `day` | 정수 | 파일 이름의 NN과 같음 |
| `date` | `"YYYY-MM-DD"` | 계획 날짜: `config.json`의 시작일·`skip_dates`로 계산한 날짜와 같음(`tools/today.py`의 `issue_date`). 화면에는 보이지 않는다 |
| `kind` · `part` · `title` | 문자열·정수·문자열 | `curriculum.json`의 그날 값과 **글자 하나까지** 같음 |
| `subtitle` · `tip` | 문자열 | 비어 있으면 안 됨 |
| `goals` | 문자열 3개 | 오늘의 목표 |
| `timeplan` | `[{label, minutes}]` | 분의 합이 종류별 범위 안(아래 표) |
| `letters` | `[{q, a}]` (선택) | 독자 질문과 답. 없으면 키를 빼도 됨 |
| `errata` | 문자열 목록 (선택) | 바로잡습니다 |
| `quiz` | `{title, items[]}` | 2장 |
| `sections` | `[{id, title, blocks[]}]` | 3장 |
| `exercises` | 목록 | 4장 |
| `review` | 객체 또는 `null` | 5장 |
| `wrapup` | `{summary: 문자열 3개, checklist: 문자열 1개 이상}` | 마무리 |

여기 없는 키는 오타로 보고 실패 처리한다(모든 단계에서 같음).

## 2. 퀴즈 문항

```json
{"id": "q1", "from_day": 1, "type": "output", "prompt": "출력은?", "code": "print(len(\"abc\"))",
 "choices": ["2", "3", "4"], "answer": 1, "explain": "글자가 3개예요."}
```

- `type`은 `"choice"`(개념 문제) 또는 `"output"`(출력 예측).
- 두 유형 모두 **보기(`choices`) 2~6개**를 두고, `answer`는 정답 보기의 번호(**0부터**)다. 화면은 보기를 눌러서 푼다.
- `output`은 `code`가 꼭 있어야 한다. 검증기가 실행해서 **실제 출력과 같은 보기가 정확히 하나이고 그게 `answer`인지** 확인한다.
  - 비교할 때 줄 끝 공백과 마지막 빈 줄은 무시한다.
  - `output` 코드는 에러 없이 끝나야 한다. "에러가 나요"가 정답인 문제는 `choice`로 낸다(이 경우 검증기가 확인하지 못하니 직접 실행해 보고 쓴다).
- `choice`에도 `code`를 붙일 수 있다(보여 주기만 하고 실행하지 않음).
- 보기끼리 같으면 안 된다.
- `from_day`: 이 문항이 다시 묻는 호의 일차.
  - `first`(1일차)·`final`(50일차)은 진단 문항이므로 **0**.
  - 그 밖에는 **1 이상, 오늘 일차 미만**.

## 3. 본문 섹션과 블록

```json
{"id": "s1", "title": "인덱싱", "blocks": [
  {"type": "md", "text": "문자열의 글자는 **0부터** 번호가 붙어요."},
  {"type": "code", "code": "s = \"python\"\nprint(s[0], s[-1])", "expected": "p n"},
  {"type": "code", "code": "s = \"abc\"\ns[0] = \"z\"", "expected": null, "error": "TypeError"},
  {"type": "pitfall", "title": "끝 번호는 빠져요", "text": "`s[1:4]`에는 4번 글자가 없어요."},
  {"type": "note", "text": "문자열은 바꿀 수 없어요."}
]}
```

| 블록 | 키 | 규칙 |
|---|---|---|
| `md` | `text` | 제한된 마크다운(굵게, 인라인 코드, 코드 블록, `- `·`1. ` 목록, 표, `> ` 인용, `### ` 소제목, `[글](https://docs.python.org/3/…)` 링크). HTML은 글자 그대로 보인다 |
| `code` | `code`, `expected`, `stdin`(선택), `error`(선택) | 아래 참고 |
| `pitfall` | `title`, `text` | 흔한 실수 상자 |
| `note` | `text` | 짧은 참고 |

- `md` 문단 안의 줄바꿈은 화면에서도 줄바꿈이다. 문단은 빈 줄로 나눈다.
- 표 칸 안에 `|` 글자를 쓰려면 `\|`처럼 역슬래시를 붙인다(JSON 문자열 안에서는 `\\|`).

`code` 블록:
- 검증기가 전부 실행한다(10초 제한). 브라우저는 5초에서 멈추므로 예제는 1초 안에 끝나게 쓴다.
- `expected`는 **반드시 있어야 한다.** 문자열이면 실제 출력과 비교한다. 무작위처럼 출력이 매번 다르면 `null`로 둔다.
- 일부러 에러를 보여 주는 예제는 `"error": "TypeError"`처럼 예외 이름을 적는다. 적지 않았는데 에러가 나면 실패다.
- `input()`을 쓰는 예제는 `stdin`에 입력을 넣는다. 없으면 `input()`이 EOFError를 낸다.
- 예제마다 새 빈 폴더에서 실행한다. 파일 예제는 **한 번의 실행 안에서** 만들고 읽는다.
- 출력은 20000자에서 잘린다.

**본문 글자 수** = 모든 `md`·`pitfall`·`note`의 `text` 길이 합(코드는 세지 않음). 종류별 범위는 아래 표에 있다.

## 4. 연습문제

```json
{"id": "e1", "stars": 1, "title": "첫 글자", "prompt": "`first_char(s)`를 완성하세요.",
 "starter": "def first_char(s):\n    pass\n",
 "tests": [{"code": "assert first_char(\"abc\") == \"a\"", "hidden": false},
           {"code": "assert first_char(\"z\") == \"z\"", "hidden": true},
           {"code": "assert first_char(\"파이썬\") == \"파\"", "hidden": true},
           {"code": "assert first_char(\"  x\") == \" \"", "hidden": true}],
 "hints": ["인덱스는 0부터예요.", "`s[0]`을 돌려주면 돼요."],
 "solution": "def first_char(s):\n    return s[0]\n",
 "explain": "해설. 3부부터는 시간·공간 복잡도도 적는다.",
 "optional": false}
```

- `stars`: 1~4. ★4는 선택(도전) 문제에만 쓴다.
- `optional`: `false`면 필수, `true`면 선택(도전).
- `tag`(선택): `"project"`(복습 호 미니 프로젝트) 또는 `"retry"`(재도전).
- `tests`: 공개(`hidden: false`) **1개 이상**, 숨김(`hidden: true`) **3개 이상**. 각 테스트는 사용자 코드의 이름들을 그대로 쓸 수 있는 독립 코드 조각이다(서로 공유하지 않음).
- `hints`: 정확히 2개(1단계는 방향, 2단계는 거의 답).
- 검증기 확인 사항:
  - `starter`는 문법 오류 없이 컴파일된다(주석만 있는 함수 몸통은 오류이니 `pass`를 넣는다). 문법 오류 고치기는 AI 검수나 퀴즈로 낸다.
  - `starter`는 테스트를 하나 이상 **실패**한다.
  - `solution`은 모든 테스트를 **2초 안에** 통과한다.
- 문제는 함수 형태로 낸다(`input()` 대신 매개변수). 코딩테스트식 입출력은 22일차 본문에서 따로 다룬다.

## 5. AI 코드 검수 (`review`)

```json
{"id": "r1", "title": "가운데 글자", "prompt": "AI가 짠 함수예요. 버그를 찾아 고치세요.",
 "buggy": "def middle(s):\n    return s[len(s) / 2]\n",
 "tests": [...연습문제와 같은 규칙...],
 "solution": "def middle(s):\n    return s[len(s) // 2]\n",
 "explain": "`/`는 실수를 만들어서 인덱스로 못 써요.", "bugs": 1}
```

- `id`는 항상 `"r1"`. `bugs`는 숨은 버그 수(1~3).
- `buggy`는 컴파일은 되지만 테스트를 하나 이상 실패해야 한다(무한 루프 버그로 시간이 초과돼도 실패로 친다).
- `solution`은 2초 안에 모든 테스트를 통과해야 한다.
- 버그는 실제로 흔한 유형으로 만든다: 경계값, 빈 입력, 가변 기본값, 느린 탐색, 잘못된 API 사용 등.

## 6. 종류별 규칙

| kind | 퀴즈 | 필수 문제 | 선택 문제 | review | 시간표 합(분) | 본문 글자 |
|---|---|---|---|---|---|---|
| `first` | 10 | 8 | 0–2 | 1 | 150–210 | 3000–14000 |
| `weekday` | 5 | 8 | 0–2 | 1 | 150–210 | 3000–14000 |
| `light` | 5 | 5–6 | 1–3 | 1 | 110–210 | 2000–10000 |
| `sunday` | 15 | 4–7 | 0–2 | 0–1 | 150–210 | 500–8000 |
| `mock` | 0–5 | 5 | 0–1 | 0 | 150–210 | 0–5000 |
| `final` | 10 | 2–5 | 0–2 | 0–1 | 90–210 | 1000–10000 |

- `first`·`weekday`의 필수 문제는 별이 1~3이고 ★1·★2·★3이 각각 1개 이상이다(보통 ★1×3, ★2×3, ★3×2).
- `sunday`는 `tag: "project"`인 필수 문제가 정확히 1개다.

## 7. id와 링크

- id(`quiz` 문항, `sections`, `exercises`, `review`)는 한 호 안에서 겹치지 않고 `^[a-z][a-z0-9_-]{0,31}$` 모양이다. 관례: `q1…`, `s1…`, `e1…`, `r1`.
- 진도 저장 키가 id를 쓰므로 **발행한 호의 id는 바꾸지 않는다.**
- URL은 `https://docs.python.org/3/`로 시작하는 것만 허용한다. 코드 안 문자열도 검사하므로, 예제에 주소가 필요하면 이 주소를 쓰거나 `example/path`처럼 `http`가 없는 글자로 쓴다.

## 8. 함께 고치는 파일

- `issues/manifest.json`: `{"issues": [{day, date, title, kind, part, minutes, required, published_at}]}`. 일차 순서, 같은 일차는 한 번만. `date`·`title`·`kind`·`part`는 호와 같고, `minutes`는 시간표 합, `required`는 필수 문제(`optional: false`) 수, `published_at`은 실제 발행 시각으로 `2026-12-07T04:50:00+09:00` 꼴(`today.py`가 하루 한 호인지 볼 때 쓴다). 페이지는 이 목록에 있는 호만 보여 준다.
  - 검증기는 manifest가 있으면 그날 항목까지 확인한다. 그래서 **호 작성 → manifest·journal 갱신 → 검증** 순서로 한다.
- `src/journal.json`: `{"entries": [{date, day, notes}], "requests": [{date, text, status}]}`. 발행마다 조정 내용을 `entries`에 한 줄 남긴다.
