"""Append complete UTC days of Wikimedia article pageviews to the public archive."""

import json
import os
import sys
import tempfile
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen


ARCHIVE = Path(__file__).resolve().parents[1] / "data" / "pageviews.json"
API = "https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article"
USER_AGENT = "AttentionAtlas/1.0 (https://github.com/adabillions/attention-atlas)"
TOPICS = [
    {"id": "chatgpt", "title": "ChatGPT", "label": "ChatGPT"},
    {"id": "artificial-intelligence", "title": "Artificial_intelligence", "label": "Artificial intelligence"},
    {"id": "speech-recognition", "title": "Speech_recognition", "label": "Speech recognition"},
    {"id": "speech-synthesis", "title": "Speech_synthesis", "label": "Speech synthesis"},
    {"id": "large-language-model", "title": "Large_language_model", "label": "Large language model"},
    {"id": "machine-translation", "title": "Machine_translation", "label": "Machine translation"},
]
HEADER = {"version": 1, "project": "en.wikipedia.org", "access": "all-access", "agent": "user", "topics": TOPICS}
DAY = timedelta(days=1)
CHUNK_DAYS = 30


def read_api(title, start, end):
    article = quote(title, safe="")
    url = f"{API}/en.wikipedia.org/all-access/user/{article}/daily/{start:%Y%m%d}/{end:%Y%m%d}"
    request = Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    for attempt in range(3):
        try:
            with urlopen(request, timeout=30) as response:
                return json.load(response)
        except (HTTPError, URLError, TimeoutError) as error:
            if isinstance(error, HTTPError) and error.code not in {429, 500, 502, 503, 504}:
                raise
            if attempt == 2:
                raise
            time.sleep(2 ** (attempt + 1))


def valid_count(value):
    return type(value) is int and value >= 0


def dates_between(start, end):
    return [start + i * DAY for i in range((end - start).days + 1)]


def read_counts(payload, topic, dates):
    expected = {d.strftime("%Y%m%d00"): d.isoformat() for d in dates}
    counts = {}
    if not isinstance(payload, dict) or not isinstance(payload.get("items"), list):
        raise ValueError(f"No pageview series for {topic['title']}")
    for row in payload["items"]:
        if not isinstance(row, dict) or not all((
            row.get("project") in ("en.wikipedia", "en.wikipedia.org"),
            row.get("access") == "all-access",
            row.get("agent") == "user",
            row.get("granularity") == "daily",
            row.get("article") == topic["title"],
            valid_count(row.get("views")),
        )):
            raise ValueError(f"Unexpected Wikimedia item for {topic['title']}")
        day = expected.get(row.get("timestamp"))
        if day is None or day in counts:
            raise ValueError(f"Unexpected or duplicate timestamp for {topic['title']}")
        counts[day] = row["views"]
    if len(counts) != len(dates):
        missing = sorted(set(expected.values()) - counts.keys())
        raise ValueError(f"Missing {topic['title']} observations for {', '.join(missing)}")
    return counts


def read_archive(path):
    if not path.exists():
        return []
    archive = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(archive, dict) or any(archive.get(k) != v for k, v in HEADER.items()):
        raise ValueError("Existing archive has unexpected collection settings")
    days = archive.get("days")
    if not isinstance(days, list):
        raise ValueError("Existing archive has no list of dates")
    topic_ids = {topic["id"] for topic in TOPICS}
    previous = None
    for row in days:
        if not isinstance(row, dict) or not isinstance(row.get("date"), str):
            raise ValueError("Existing archive contains an invalid row")
        day = date.fromisoformat(row["date"])
        if day.isoformat() != row["date"] or (previous is not None and day != previous + DAY):
            raise ValueError("Archive dates must be contiguous and ascending")
        views = row.get("views")
        if not isinstance(views, dict) or set(views) != topic_ids or not all(map(valid_count, views.values())):
            raise ValueError(f"Invalid or incomplete counts for {day}")
        previous = day
    return days


def write_archive(path, days):
    """Keep one observation per line for small, reviewable daily Git diffs."""
    header = json.dumps(HEADER, ensure_ascii=False, indent=2).removesuffix("\n}")
    records = ",\n".join("    " + json.dumps(row, ensure_ascii=False) for row in days)
    content = header + ',\n  "days": [\n' + records + "\n  ]\n}\n"
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False)
    try:
        with tmp:
            tmp.write(content)
        os.chmod(tmp.name, 0o644)
        os.replace(tmp.name, path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


def collect_days(start, end, fetch):
    dates = dates_between(start, end)
    rows = {d.isoformat(): {"date": d.isoformat(), "views": {}} for d in dates}
    for topic in TOPICS:
        counts = read_counts(fetch(topic["title"], start, end), topic, dates)
        for day, count in counts.items():
            rows[day]["views"][topic["id"]] = count
    return list(rows.values())


def extend_history(path, minimum_days=90, fetch=read_api):
    """Prepend only the earlier days needed for the dashboard's longest window."""
    days = read_archive(path)
    if not days:
        raise ValueError("Refresh the archive before extending its history")
    missing = minimum_days - len(days)
    if missing <= 0:
        return None
    first = date.fromisoformat(days[0]["date"])
    start, end = first - missing * DAY, first - DAY
    earlier = collect_days(start, end, fetch)
    write_archive(path, [*earlier, *days])
    return start, end


def refresh(path, today, fetch=read_api):
    days = read_archive(path)
    latest = today - 2 * DAY
    if days:
        last = date.fromisoformat(days[-1]["date"])
        if last > latest:
            raise ValueError(f"Archive is ahead of the collection cutoff ({latest})")
        start = last + DAY
    else:
        start = latest - (CHUNK_DAYS - 1) * DAY
    if start > latest:
        return None
    end = min(latest, start + (CHUNK_DAYS - 1) * DAY)
    write_archive(path, [*days, *collect_days(start, end, fetch)])
    return start, end


if __name__ == "__main__":
    try:
        updated = refresh(ARCHIVE, datetime.now(timezone.utc).date())
    except (OSError, ValueError) as error:
        sys.exit(f"Refresh stopped: {error}")
    if updated:
        print(f"Saved complete observations from {updated[0]} through {updated[1]}.")
    else:
        print("The archive already includes every eligible day.")
