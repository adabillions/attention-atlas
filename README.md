# Attention Atlas

Compare readership for six English Wikipedia articles about AI and voice technology. Choose an end date and a 7-, 30-, or 90-day period to see how many pageviews those articles received.

**[Open the interactive Atlas](https://adabillions.github.io/attention-atlas/)** · [Try a 7-day report](https://adabillions.github.io/attention-atlas/?days=7) · [Download the dataset](https://raw.githubusercontent.com/adabillions/attention-atlas/main/data/pageviews.json)

<details>
<summary>View a screenshot</summary>

[![Attention Atlas showing a period total, six rings of daily readership, and article rankings](preview.png)](https://adabillions.github.io/attention-atlas/)

</details>

## Reading the chart

The report opens on the latest 90 days in the archive. Each of the six rings represents one article. Start at the top and read clockwise. The longest bar in each ring marks that article’s busiest day. Use the table to compare absolute counts across articles.

The headline includes the end date. For example, a seven-day report ending November 26 includes November 20 through 26. The report labels partial periods and counts only recorded dates. Point at a date or use the arrow keys to read the daily count in the centre. Select a day to hold it. Press Escape to return to the full period.

Pick an article under the headline or select rows to compare a group. The ranking shows every article’s share of all six articles’ pageviews over the selected period. Share your selection by copying the address. Older links with a single `topic` and newer links with a `topics` list both work. **Export CSV** saves the selected articles by day. The reading guide includes the full JSON archive.

The collection covers ChatGPT, artificial intelligence, large language models, speech recognition, speech synthesis, and machine translation. It uses Wikimedia’s `all-access` and `user` filters across desktop, mobile web, and mobile app traffic. A person can view an article more than once. [Wikimedia pageview definitions](https://doc.wikimedia.org/generated-data-platform/aqs/analytics-api/concepts/page-views.html)

## Daily archive

The collector waits two UTC days before requesting observations. It adds a date only after Wikimedia returns a valid count for every article. A rerun with the same dates leaves the file untouched. After a gap, one run can recover up to 30 missing days.

The cloud publisher runs daily at 06:17 UTC. It fills the dashboard’s first 90 days from Wikimedia, then appends new complete days. It uses a GitHub deploy key scoped to this repository and identifies the automated collection in each commit. An evening Codex check can recover a missed update. [Collection script](scripts/refresh.py) · [Cloud publisher](scripts/cloud_publish.py) · [Archive history](https://github.com/adabillions/attention-atlas/commits/main/data/pageviews.json)

## Run locally

From the repository directory, run the tests, refresh the archive, and serve the site with Python 3.10 or later.

```sh
python3 -m unittest discover -s tests -v
python3 scripts/refresh.py
python3 -m http.server 8000
```

Open `http://localhost:8000`. The collector uses Python’s standard library and Wikimedia’s public API.

To test the cloud publisher in an isolated environment, install `requirements.txt` and run `python3 -m unittest discover -s tests/cloud -v`. These tests use temporary local Git repositories.

With Node.js installed, use the following commands to test date selection, chart windows, and article totals on desktop and mobile.

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node --test tests/date-navigation.cjs
```
