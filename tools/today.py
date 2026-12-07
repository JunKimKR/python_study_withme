"""오늘(한국 시간) 무엇을 발행할지 알려 준다. 매일 발행 작업의 첫 판단에 쓴다.

    python3 tools/today.py                 # 오늘
    python3 tools/today.py --date 2026-12-08

호는 날짜가 아니라 순서대로 나온다. 다음 호 = manifest의 마지막 호 + 1, 하루에 한 개.
발행이 실패한 날이 있어도 빈 호 없이 다음 날 이어서 쓴다.

출력은 JSON 한 줄이다. status는 다음 다섯 중 하나다.
- before:          시작일 전
- rest:            skip_dates에 든 쉬는 날
- next:            발행하는 날. 다음 호의 day·kind·part·title·file·issue_date와 last_day를 준다
                   issue_date는 호의 date 필드에 쓰는 계획 날짜다(verify가 확인, 화면에는 안 보임)
- published_today: 오늘 이미 한 호를 발행함(같은 정보를 함께 준다)
- done:            total_days까지 다 나옴(과정 끝)
"""
import argparse
import datetime as dt
import json
import pathlib
import sys
import zoneinfo

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from verify import expected_date  # noqa: E402  호의 date는 검증기와 같은 규칙으로 센다


def _load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def status_for(date, root=ROOT):
    root = pathlib.Path(root)
    config = _load(root / "src" / "config.json")
    tz = zoneinfo.ZoneInfo(config.get("timezone", "Asia/Seoul"))
    start = dt.date.fromisoformat(config["start_date"])
    skips = {dt.date.fromisoformat(s) for s in config.get("skip_dates", [])}
    if date < start:
        return {"status": "before", "date": date.isoformat(), "start_date": start.isoformat()}
    if date in skips:
        return {"status": "rest", "date": date.isoformat()}
    entries = _load(root / "issues" / "manifest.json").get("issues", [])
    last = max(entries, key=lambda e: e["day"]) if entries else None
    last_day = last["day"] if last else 0
    total = config["total_days"]
    if last_day >= total:
        return {"status": "done", "date": date.isoformat(), "total_days": total}
    day = last_day + 1
    plan = next(d for d in _load(root / "src" / "curriculum.json")["days"] if d["day"] == day)
    published_on = dt.datetime.fromisoformat(last["published_at"]).astimezone(tz).date() if last else None
    return {"status": "published_today" if published_on == date else "next", "date": date.isoformat(),
            "day": day, "kind": plan["kind"], "part": plan["part"], "title": plan["title"],
            "file": f"issues/day-{day:02d}.json", "issue_date": expected_date(day, config).isoformat(),
            "last_day": last_day}


def main(argv):
    parser = argparse.ArgumentParser(description="오늘 무엇을 발행할지 JSON으로 알려 준다.")
    parser.add_argument("--date", help="YYYY-MM-DD (기본: 한국 시간 오늘)")
    parser.add_argument("--root", default=str(ROOT), help="사이트 루트 (기본: 이 저장소)")
    args = parser.parse_args(argv)
    root = pathlib.Path(args.root)
    if args.date:
        date = dt.date.fromisoformat(args.date)
    else:
        tz = _load(root / "src" / "config.json").get("timezone", "Asia/Seoul")
        date = dt.datetime.now(zoneinfo.ZoneInfo(tz)).date()
    print(json.dumps(status_for(date, root), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
