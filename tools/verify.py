"""파이썬 데일리 발행 전 검증기."""

import datetime as dt
import json
import pathlib


def load_json(path):
    return json.loads(pathlib.Path(path).read_text(encoding="utf-8"))


def expected_date(day, config):
    """N일차의 날짜: start_date부터 skip_dates를 건너뛰며 센 N번째 날."""
    if day < 1:
        raise ValueError(f"day must be >= 1: {day}")
    skips = {dt.date.fromisoformat(s) for s in config.get("skip_dates", [])}
    d = dt.date.fromisoformat(config["start_date"])
    count = 0
    while True:
        if d not in skips:
            count += 1
            if count == day:
                return d
        d += dt.timedelta(days=1)
