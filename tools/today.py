"""오늘(한국 시간)이 몇 일차인지 알려 준다. 매일 발행 작업의 첫 판단에 쓴다.

    python3 tools/today.py                 # 오늘
    python3 tools/today.py --date 2026-12-08

출력은 JSON 한 줄이다. status는 다음 넷 중 하나다.
- before: 시작 전
- rest:   skip_dates에 든 쉬는 날
- day:    발행하는 날. day·date·kind·part·title·file·published를 함께 준다
- done:   total_days를 넘김(과정 끝)
"""
import argparse
import datetime as dt
import json
import pathlib
import sys
import zoneinfo

ROOT = pathlib.Path(__file__).resolve().parents[1]


def _load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def status_for(date, root=ROOT):
    root = pathlib.Path(root)
    config = _load(root / "src" / "config.json")
    start = dt.date.fromisoformat(config["start_date"])
    skips = {dt.date.fromisoformat(s) for s in config.get("skip_dates", [])}
    if date < start:
        return {"status": "before", "date": date.isoformat(), "start_date": start.isoformat()}
    if date in skips:
        return {"status": "rest", "date": date.isoformat()}
    day = sum(1 for k in range((date - start).days + 1) if start + dt.timedelta(days=k) not in skips)
    total = config["total_days"]
    if day > total:
        return {"status": "done", "date": date.isoformat(), "total_days": total}
    plan = next(d for d in _load(root / "src" / "curriculum.json")["days"] if d["day"] == day)
    file = f"issues/day-{day:02d}.json"
    return {"status": "day", "day": day, "date": date.isoformat(), "kind": plan["kind"], "part": plan["part"],
            "title": plan["title"], "file": file, "published": (root / file).exists()}


def main(argv):
    parser = argparse.ArgumentParser(description="오늘이 몇 일차인지 JSON으로 알려 준다.")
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
