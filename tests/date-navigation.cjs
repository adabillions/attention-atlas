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

for (const mobile of [false, true]) {
  test("archive dates, chart and article data stay in sync on " + (mobile ? "mobile" : "desktop"), async () => {
    const page = await browser.newPage({
      viewport: { width: mobile ? 375 : 1280, height: 860 }, isMobile: mobile, hasTouch: mobile
    });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      await page.goto(url);
      await page.locator("#ranking tr").first().waitFor();
      const date = page.locator("#selected-date");
      const slider = page.getByRole("slider");
      const oldest = archive.days[0];
      const newest = archive.days.at(-1);
      const historical = archive.days[3];
      assert.equal(await date.getAttribute("min"), oldest.date);
      assert.equal(await date.getAttribute("max"), newest.date);
      const period = n => page.getByRole("button", { name: "Show " + n + " days", exact: true });
      const previous = page.getByRole("button", { name: "Previous day", exact: true });
      const next = page.getByRole("button", { name: "Next day", exact: true });

      async function expectDay(day, topic) {
        assert.equal(await date.inputValue(), day.date);
        const total = topic ? day.views[topic.id] : Object.values(day.views).reduce((sum, n) => sum + n, 0);
        assert.equal(await page.locator("#total").textContent(), total.toLocaleString("en-US"));
        assert.equal(Number(await slider.getAttribute("aria-valuenow")), archive.days.indexOf(day) + 1);
        const rowCounts = await page.locator("#ranking tr").evaluateAll(rows =>
          rows.map(row => Number(row.querySelectorAll("td")[2].textContent.replaceAll(",", ""))));
        assert.deepEqual(rowCounts, Object.values(day.views).sort((a, b) => b - a));
      }

      await expectDay(newest);
      assert.equal(await next.isDisabled(), true);
      await date.fill(historical.date);
      await expectDay(historical);
      await period(7).click();
      await expectDay(historical);
      const topic = archive.topics[0];
      await page.getByRole("button", { name: topic.label, exact: true }).click();
      await period(90).click();
      await expectDay(historical, topic);
      await previous.click();
      await expectDay(archive.days[2], topic);
      await next.click();
      await expectDay(historical, topic);
      await page.getByRole("button", { name: topic.label, exact: true }).click();
      await date.fill(oldest.date);
      await expectDay(oldest);
      assert.equal(await previous.isDisabled(), true);
      await period(7).click();
      await slider.press("End");
      await expectDay(archive.days[6]);
      await next.click();
      await expectDay(archive.days[7]); // crosses the edge of the displayed seven-day chart
      await slider.press("Home");
      await expectDay(archive.days[1]);

      await date.fill("");
      assert.equal(await date.inputValue(), "");
      await date.blur();
      await expectDay(archive.days[1]);
      assert.ok((await page.locator("#date-notice").textContent()).length > 0);
      await date.fill("2001-01-01");
      assert.equal(await date.inputValue(), "2001-01-01");
      await date.blur();
      await expectDay(archive.days[1]);
      await date.fill(newest.date);
      await expectDay(newest);
      assert.equal(await page.locator("#date-notice").textContent(), "");
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  });
}
