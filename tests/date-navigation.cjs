/* Run with node --test tests/date-navigation.cjs after installing Playwright and Chromium. */
const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..");
const contentTypes = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json" };
let browser, server, url, archive;

before(async () => {
  archive = JSON.parse(await readFile(path.join(root, "data/pageviews.json")));
  server = http.createServer(async (request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    const filename = path.resolve(root, "." + (pathname === "/" ? "/index.html" : pathname));
    if (!filename.startsWith(root + path.sep)) {
      response.writeHead(404).end();
      return;
    }
    try {
      const body = await readFile(filename);
      response.writeHead(200, { "Content-Type": contentTypes[path.extname(filename)] || "application/octet-stream" }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  url = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
});

after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

const msPerDay = 86_400_000;
const formatDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC"
});
const display = n => n.toLocaleString("en-US");
const displayShare = n => n.toLocaleString("en-US", { style: "percent", maximumFractionDigits: 1 });

// Independent reference sums, based on timestamps rather than the UI's chart indices.
function expected(data, end, length, topicId) {
  const endTime = Date.parse(end + "T00:00:00Z");
  const cutoff = endTime - (length - 1) * msPerDay;
  const rows = data.days.filter(row => {
    const t = Date.parse(row.date + "T00:00:00Z");
    return cutoff <= t && t <= endTime;
  });
  const counts = data.topics.map(({ id, label }) => ({
    id, label, count: rows.reduce((sum, row) => sum + row.views[id], 0)
  }));
  const all = counts.reduce((sum, row) => sum + row.count, 0);
  return { rows, counts, all, total: topicId ? counts.find(c => c.id === topicId).count : all };
}

async function verifyReport(page, data, end, length, topicId = "") {
  const { rows, counts, all, total } = expected(data, end, length, topicId);
  assert.equal(await page.locator("#selected-date").inputValue(), end);
  assert.equal(await page.locator("#topic-filter").inputValue(), topicId);
  assert.equal(await page.locator("#total").textContent(), display(total));
  const last = rows.at(-1);
  const daily = topicId ? last.views[topicId] : Object.values(last.views).reduce((a, b) => a + b, 0);
  assert.equal(await page.locator("#day-total").textContent(), display(daily));
  assert.equal(await page.locator("#read-date").textContent(), formatDate.format(Date.parse(end)));
  assert.equal(await page.getByRole("slider").getAttribute("aria-valuemax"), String(rows.length));
  const dateRange = formatDate.formatRange(new Date(rows[0].date), new Date(last.date));
  const coverage = rows.length < length ? rows.length + " of " + length + " days available" : length + " days";
  const normalizeSpaces = text => text.replace(/\s+/gu, " ");
  assert.equal(normalizeSpaces(await page.locator("#chart-dates").textContent()), normalizeSpaces(dateRange + " · " + coverage));
  const actual = await page.locator("#ranking tr").evaluateAll(
    elements => elements.map(row => [row.cells[0].textContent, row.cells[2].textContent, row.cells[3].textContent])
  );
  assert.deepEqual(actual, counts.sort((a,b) => b.count - a.count || a.label.localeCompare(b.label))
    .map(c => [c.label, display(c.count), all ? displayShare(c.count / all) : "—"]));
}

for (const mobile of [false, true]) {
  test("period total, ranking and daily inspection on " + (mobile ? "mobile" : "desktop"), async () => {
    const page = await browser.newPage({
      viewport: { width: mobile ? 375 : 1280, height: 860 }, isMobile: mobile, hasTouch: mobile
    });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    try {
      await page.goto(url);
      await page.locator("#ranking tr").first().waitFor();
      const oldest = archive.days[0].date, newest = archive.days.at(-1).date;
      const date = page.locator("#selected-date");
      const slider = page.getByRole("slider");
      const choose = days => page.getByRole("button", { name: "Show " + days + " days", exact: true }).click();
      const topicId = archive.topics[0].id;
      assert.equal(new URL(page.url()).search, "");
      assert.equal(await date.getAttribute("min"), oldest);
      assert.equal(await date.getAttribute("max"), newest);
      assert.equal(await page.locator("#next-day").isDisabled(), true);
      await verifyReport(page, archive, newest, 90);
      const totals = [];
      for (const length of [7, 30, 90]) {
        await choose(length);
        await verifyReport(page, archive, newest, length);
        totals.push(await page.locator("#total").textContent());
      }
      assert.equal(new Set(totals).size, 3);
      await page.locator("#previous-day").click();
      await verifyReport(page, archive, archive.days.at(-2).date, 90);
      await page.locator("#next-day").click();
      await choose(30);
      await page.locator("#topic-filter").selectOption(topicId);
      await verifyReport(page, archive, newest, 30, topicId);
      const historical = archive.days[32].date;
      await date.fill(historical);
      await verifyReport(page, archive, historical, 30, topicId);
      await choose(7);
      await verifyReport(page, archive, historical, 7, topicId);
      const link = new URL(page.url());
      assert.equal(link.searchParams.get("end"), historical);
      assert.equal(link.searchParams.get("days"), "7");
      assert.equal(link.searchParams.get("topic"), topicId);
      await page.reload();
      await page.locator("#ranking tr").first().waitFor();
      await verifyReport(page, archive, historical, 7, topicId);

      // Looking at a chart day must not move the reporting window or alter its sum.
      const {rows, total} = expected(archive, historical, 7, topicId);
      await slider.press("Home");
      assert.equal(await page.locator("#day-total").textContent(), display(rows[0].views[topicId]));
      assert.equal(await page.locator("#read-date").textContent(), formatDate.format(Date.parse(rows[0].date)));
      await slider.press("ArrowRight");
      assert.equal(await page.locator("#day-total").textContent(), display(rows[1].views[topicId]));
      assert.equal(await date.inputValue(), historical);
      assert.equal(await page.locator("#total").textContent(), display(total));
      assert.equal(page.url(), link.href);
      const size = await slider.boundingBox();
      // Aim at the middle of the first day on the seven-day dial.
      const angle = (4 + 352 / 14) * Math.PI / 180;
      const point = { position: {
        x: size.width * (0.5 + 0.35 * Math.sin(angle)),
        y: size.height * (0.5 - 0.35 * Math.cos(angle))
      } };
      if (mobile) await slider.tap(point);
      else await slider.click(point);
      assert.equal(await page.locator("#day-total").textContent(), display(rows[0].views[topicId]));
      assert.equal(await date.inputValue(), historical);
      assert.equal(await page.locator("#total").textContent(), display(total));
      assert.equal(page.url(), link.href);
      await slider.press("End");
      await verifyReport(page, archive, historical, 7, topicId);

      await date.fill(archive.days[3].date);
      await choose(90);
      await verifyReport(page, archive, archive.days[3].date, 90, topicId);
      await date.fill(oldest);
      await verifyReport(page, archive, oldest, 90, topicId);
      assert.equal(await page.locator("#previous-day").isDisabled(), true);
      // Focusing the next control makes mobile Chromium fire a real blur event.
      await date.fill("");
      await page.locator("#next-day").focus();
      assert.equal(await date.inputValue(), oldest);
      assert.match(await page.locator("#date-notice").textContent(), /Choose a recorded date/);
      await date.fill("2001-01-01");
      assert.equal(await date.inputValue(), "2001-01-01");
      assert.match(await page.locator("#date-notice").textContent(), /Choose a recorded date/);
      await page.locator("#next-day").focus();
      assert.equal(await date.inputValue(), oldest);
      await date.fill(newest);
      await page.locator("#topic-filter").selectOption("");
      await verifyReport(page, archive, newest, 90);
      assert.equal(await page.locator("#date-notice").textContent(), "");
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  });
}

test("unavailable deep links, missing dates and zero observations are labelled", async () => {
  const page = await browser.newPage();
  const fixture = { ...archive, days: archive.days.slice(0, 9).filter((_, i) => i !== 4).map(d => ({
    date: d.date, views: Object.fromEntries(archive.topics.map(t => [t.id, 0]))
  })) };
  try {
    await page.route("**/data/pageviews.json", route => route.fulfill({ json: fixture }));
    await page.goto(url + "/?days=10&end=2030-04-01&topic=missing");
    await page.locator("#ranking tr").first().waitFor();
    assert.match(await page.locator("#date-notice").textContent(), /No observation/);
    await verifyReport(page, fixture, fixture.days.at(-1).date, 90);
    await page.locator("#periods button[value='7']").click();
    await verifyReport(page, fixture, fixture.days.at(-1).date, 7);
    assert.match(await page.locator("#chart-dates").textContent(), /6 of 7 days available/);
  } finally {
    await page.close();
  }
});
