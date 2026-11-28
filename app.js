"use strict";

const byId = (id) => document.getElementById(id);
const number = new Intl.NumberFormat("en-US");
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });
const longDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC"
});
const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dayMs = 86400000;
const periods = [7, 30, 90];
const svgNs = "http://www.w3.org/2000/svg";
const chart = byId("chart");
const dateInput = byId("selected-date");
const topicInput = byId("topic-filter");
let topics, days, activeTopic, endIndex, period, report, inspected, plot, chartObserver;

function utc(date) { return new Date(date + "T00:00:00Z"); }
function svgTag(tag, attributes) {
  const element = document.createElementNS(svgNs, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}
function textTag(tag, value, className) {
  const element = document.createElement(tag);
  element.textContent = value;
  if (className) element.className = className;
  return element;
}

// Apply the inclusive UTC cutoff before summing. Never fill missing dates with zero.
function calculateReport() {
  const end = days[endIndex].date;
  const cutoff = new Date(utc(end).getTime() - (period - 1) * dayMs).toISOString().slice(0, 10);
  let start = endIndex;
  while (start > 0 && days[start - 1].date >= cutoff) start--;
  const items = days.slice(start, endIndex + 1);
  const totals = new Map(topics.map(topic => [topic.id, 0]));
  const daily = items.map(day => {
    let allViews = 0;
    for (const { id } of topics) {
      totals.set(id, totals.get(id) + day.views[id]);
      allViews += day.views[id];
    }
    return activeTopic ? day.views[activeTopic.id] : allViews;
  });
  const allViews = [...totals.values()].reduce((sum, value) => sum + value, 0);
  return { items, daily, totals, allViews, total: activeTopic ? totals.get(activeTopic.id) : allViews };
}

function axisMaximum(max) {
  const base = 10 ** Math.floor(Math.log10(Math.max(1, max)));
  const step = Math.max(1, base / 2);
  return Math.max(2, Math.ceil(max / step) * step);
}

function drawMarker() {
  const x = plot.positions[inspected], y = plot.y(report.daily[inspected]);
  plot.marker.setAttribute("x1", x);
  plot.marker.setAttribute("x2", x);
  plot.dot.setAttribute("cx", x);
  plot.dot.setAttribute("cy", y);
  const day = longDate.format(utc(report.items[inspected].date));
  const views = number.format(report.daily[inspected]);
  plot.svg.setAttribute("aria-valuenow", inspected + 1);
  plot.svg.setAttribute("aria-valuetext", day + ", " + views + " pageviews");
  byId("read-date").textContent = day;
  byId("day-total").textContent = views;
}

function chartSegments(points, items) {
  const segments = [];
  for (const [i, point] of points.entries()) {
    if (i === 0 || utc(items[i].date) - utc(items[i - 1].date) !== dayMs) segments.push([]);
    segments.at(-1).push(point);
  }
  return segments;
}

function renderChart() {
  const { items, daily } = report;
  const width = Math.max(180, chart.clientWidth);
  const height = Math.max(150, chart.clientHeight);
  const left = 43, right = width - 11, top = 12, bottom = height - 27;
  const times = items.map(day => utc(day.date).getTime());
  const span = times.at(-1) - times[0];
  const positions = times.map(time => span ? left + (right - left) * (time - times[0]) / span : (left + right) / 2);
  const ceiling = axisMaximum(Math.max(...daily));
  const y = value => bottom - value / ceiling * (bottom - top);
  const hadFocus = document.activeElement === plot?.svg;
  const svg = svgTag("svg", { viewBox: [0, 0, width, height].join(" "), tabindex: "0", role: "slider",
    "aria-label": "Inspect daily pageviews within this reporting period", "aria-valuemin": 1, "aria-valuemax": items.length });
  for (const fraction of [0, .5, 1]) {
    const at = y(ceiling * fraction);
    svg.append(svgTag("line", { x1: left, y1: at, x2: right, y2: at, stroke: "var(--grid)" }));
    const label = svgTag("text", { x: left - 7, y: at + 4, fill: "var(--axis)", "font-size": 11, "text-anchor": "end" });
    label.textContent = compact.format(ceiling * fraction);
    svg.append(label);
  }

  const points = daily.map((value, index) => [positions[index], y(value)]);
  for (const segment of chartSegments(points, items)) {
    if (segment.length === 1) {
      svg.append(svgTag("circle", { cx: segment[0][0], cy: segment[0][1], r: 3, fill: "var(--data)" }));
      continue;
    }
    const path = segment.map(([x, v], i) => (i ? "L" : "M") + x.toFixed(2) + " " + v.toFixed(2)).join(" ");
    svg.append(svgTag("path", { d: path + " L" + segment.at(-1)[0] + " " + bottom + " L" + segment[0][0] + " " + bottom + " Z", fill: "var(--chart-fill)" }));
    svg.append(svgTag("path", { d: path, fill: "none", stroke: "var(--data)", "stroke-width": 2.4,
      "stroke-linejoin": "round", "stroke-linecap": "round" }));
  }
  const ticks = Math.min(items.length, width < 430 ? 3 : 5);
  for (let tick = 0; tick < ticks; tick++) {
    const i = ticks === 1 ? 0 : Math.round(tick * (items.length - 1) / (ticks - 1));
    const anchor = ticks === 1 ? "middle" : tick === 0 ? "start" : tick === ticks - 1 ? "end" : "middle";
    const label = svgTag("text", { x: positions[i], y: height - 4, fill: "var(--axis)", "font-size": 11, "text-anchor": anchor });
    label.textContent = shortDate.format(utc(items[i].date));
    svg.append(label);
  }

  const marker = svgTag("line", { y1: top, y2: bottom, stroke: "var(--axis)", "stroke-dasharray": "2 4" });
  const dot = svgTag("circle", { r: 4, fill: "var(--data)", stroke: "white", "stroke-width": 1.5 });
  svg.append(marker, dot);
  plot = { svg, marker, dot, positions, y };
  function inspectPointer(event) {
    const bounds = svg.getBoundingClientRect();
    const point = (event.clientX - bounds.left) * width / bounds.width;
    inspected = positions.reduce((best, x, i) => Math.abs(x - point) < Math.abs(positions[best] - point) ? i : best, 0);
    drawMarker();
  }
  svg.addEventListener("pointerdown", inspectPointer);
  svg.addEventListener("pointermove", event => { if (event.pointerType === "mouse") inspectPointer(event); });
  svg.addEventListener("keydown", event => {
    let target;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") target = inspected + 1;
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") target = inspected - 1;
    else if (event.key === "Home") target = 0;
    else if (event.key === "End") target = items.length - 1;
    else return;
    event.preventDefault();
    inspected = Math.max(0, Math.min(items.length - 1, target));
    drawMarker();
  });
  chart.replaceChildren(svg);
  if (hadFocus) svg.focus({ preventScroll: true });
  drawMarker();
}

function sparkline(id) {
  const values = report.items.map(day => day.views[id]);
  const times = report.items.map(day => utc(day.date).getTime());
  const span = times.at(-1) - times[0];
  const min = Math.min(...values), max = Math.max(...values);
  const points = values.map((v, i) => [span ? 2 + 91 * (times[i] - times[0]) / span : 47,
    max === min ? 11 : 20 - (v - min) * 17 / (max - min)]);
  const svg = svgTag("svg", { viewBox: "0 0 95 23", class: "spark", "aria-hidden": "true" });
  for (const segment of chartSegments(points, report.items)) {
    if (segment.length === 1) svg.append(svgTag("circle", { cx: segment[0][0], cy: segment[0][1], r: 2, fill: "currentColor" }));
    else svg.append(svgTag("polyline", { points: segment.map(p => p.join(",")).join(" "), fill: "none", stroke: "currentColor",
      "stroke-width": 1.7, "stroke-linejoin": "round" }));
  }
  return svg;
}

function renderRows() {
  const sorted = [...topics].sort((a, b) => report.totals.get(b.id) - report.totals.get(a.id) || a.label.localeCompare(b.label));
  const rows = sorted.map(topic => {
    const link = textTag("a", topic.label, "topic");
    link.href = "https://en.wikipedia.org/wiki/" + encodeURIComponent(topic.title);
    const name = document.createElement("td");
    name.append(link);
    const trend = textTag("td", "", "trend-col");
    trend.append(sparkline(topic.id));
    const count = report.totals.get(topic.id);
    const share = report.allViews ? count / report.allViews : 0;
    const cell = textTag("td", "", "right share-cell");
    cell.style.setProperty("--share", (share * 100).toFixed(2) + "%");
    const meter = textTag("span", "", "share-meter");
    meter.setAttribute("aria-hidden", "true");
    cell.append(meter, textTag("span", report.allViews ? percent.format(share) : "—", "share-value"));
    const row = document.createElement("tr");
    row.classList.toggle("is-active", activeTopic?.id === topic.id);
    row.append(name, trend, textTag("td", number.format(count), "right"), cell);
    return row;
  });
  byId("ranking").replaceChildren(...rows);
}

function renderReport() {
  report = calculateReport();
  inspected = report.items.length - 1;
  const first = utc(report.items[0].date), last = utc(report.items.at(-1).date);
  const available = report.items.length;
  const coverage = available < period ? available + " of " + period + " days available" : period + " days";
  byId("chart-dates").textContent = longDate.formatRange(first, last) + " · " + coverage;
  byId("scope").textContent = topicInput.selectedOptions[0].textContent;
  byId("total").textContent = number.format(report.total);
  const selectedDate = days[endIndex].date;
  if (dateInput.value !== selectedDate) dateInput.value = selectedDate;
  byId("previous-day").disabled = endIndex === 0;
  byId("next-day").disabled = endIndex === days.length - 1;
  for (const button of byId("periods").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(Number(button.value) === period));
  }
  renderRows();
  renderChart();
}

function showSelection() {
  byId("date-notice").textContent = "";
  renderReport();
  const url = new URL(location.href);
  url.searchParams.set("end", days[endIndex].date);
  url.searchParams.set("days", String(period));
  if (activeTopic) url.searchParams.set("topic", activeTopic.id);
  else url.searchParams.delete("topic");
  history.replaceState(null, "", url);
}

function initialize(data) {
  if (data.version !== 1 || !Array.isArray(data.topics) || !Array.isArray(data.days)) throw Error("Unexpected archive format");
  topics = data.topics;
  days = data.days;
  if (!days.length || !topics.length) {
    byId("dashboard").hidden = true;
    byId("status").hidden = false;
    byId("status").dataset.state = "empty";
    byId("status").textContent = "The archive has no complete days yet. Check again after the next daily update.";
    return;
  }
  if (!topics.every(topic => ["id", "title", "label"].every(key => typeof topic[key] === "string")) ||
      new Set(topics.map(t => t.id)).size !== topics.length ||
      !days.every((day, i) => /^\d{4}-\d{2}-\d{2}$/.test(day.date) && Number.isFinite(utc(day.date).getTime()) &&
        utc(day.date).toISOString().slice(0, 10) === day.date && (!i || day.date > days[i - 1].date) &&
        topics.every(topic => Number.isSafeInteger(day.views?.[topic.id]) && day.views[topic.id] >= 0))) {
    throw Error("Invalid archive observations");
  }

  const params = new URLSearchParams(location.search);
  const notices = [];
  const requestedEnd = days.findIndex(day => day.date === params.get("end"));
  endIndex = requestedEnd < 0 ? days.length - 1 : requestedEnd;
  const requestedDays = periods.find(n => String(n) === params.get("days"));
  period = requestedDays || 30;
  activeTopic = topics.find(topic => topic.id === params.get("topic")) || null;
  if (params.has("days") && !requestedDays) {
    notices.push("That period is unavailable. Showing 30 days.");
  }
  if (params.has("end") && requestedEnd < 0) {
    notices.push("No observation for the requested date. Showing " + longDate.format(utc(days[endIndex].date)) + ".");
  }
  if (params.has("topic") && !activeTopic) notices.push("That article is unavailable. Showing all articles.");
  dateInput.min = days[0].date;
  dateInput.max = days.at(-1).date;
  byId("archive-end").textContent = longDate.format(utc(days.at(-1).date));

  const allLabel = topics.length === 6 ? "All six articles" : "All " + topics.length + " articles";
  topicInput.replaceChildren(new Option(allLabel, ""), ...topics.map(t => new Option(t.label, t.id)));
  topicInput.value = activeTopic?.id || "";
  topicInput.onchange = () => {
    activeTopic = topics.find(t => t.id === topicInput.value) || null;
    showSelection();
  };
  byId("periods").querySelectorAll("button").forEach(button => button.remove());
  for (const n of periods) {
    const button = textTag("button", n + " days");
    button.type = "button";
    button.value = n;
    button.setAttribute("aria-label", "Show " + n + " days");
    button.onclick = () => {
      if (period === n) return;
      period = n;
      showSelection();
    };
    byId("periods").append(button);
  }
  const boundsMessage = "Choose a recorded date between " + longDate.format(utc(dateInput.min)) +
    " and " + longDate.format(utc(dateInput.max)) + ".";
  function applyDate() {
    const index = days.findIndex(day => day.date === dateInput.value);
    if (index < 0) {
      byId("date-notice").textContent = dateInput.value ? boundsMessage : "";
      return;
    }
    byId("date-notice").textContent = "";
    if (index !== endIndex) { endIndex = index; showSelection(); }
  }
  dateInput.oninput = applyDate;
  dateInput.onchange = applyDate;
  dateInput.onblur = () => {
    if (dateInput.value !== days[endIndex].date) {
      dateInput.value = days[endIndex].date;
      byId("date-notice").textContent = boundsMessage;
    }
  };
  byId("previous-day").onclick = () => { endIndex--; showSelection(); };
  byId("next-day").onclick = () => { endIndex++; showSelection(); };
  byId("status").hidden = true;
  byId("dashboard").hidden = false;
  renderReport();
  byId("date-notice").textContent = notices.join(" ");
  chartObserver?.disconnect();
  chartObserver = new ResizeObserver(renderChart);
  chartObserver.observe(chart);
}

async function load() {
  const status = byId("status");
  status.dataset.state = "loading";
  status.textContent = "Loading the readership archive…";
  const relative = "./data/pageviews.json";
  const official = location.hostname === "adabillions.github.io" && location.pathname.startsWith("/attention-atlas/");
  const raw = "https://raw.githubusercontent.com/adabillions/attention-atlas/main/data/pageviews.json";
  for (const url of official ? [raw, relative] : [relative]) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch(url, { signal: controller.signal, cache: "no-cache" });
      if (!response.ok) throw Error("Archive request failed");
      const body = await response.text();
      initialize(JSON.parse(body));
      const download = document.querySelector("a[download]");
      if (download.href.startsWith("blob:")) URL.revokeObjectURL(download.href);
      download.href = URL.createObjectURL(new Blob([body], { type: "application/json" }));
      return;
    } catch {
      // If the live archive cannot load, try the local snapshot.
    } finally { clearTimeout(timeout); }
  }
  byId("dashboard").hidden = true;
  status.hidden = false;
  status.dataset.state = "error";
  status.textContent = "The readership archive could not be loaded.";
  const retry = textTag("button", "Try again");
  retry.type = "button";
  retry.addEventListener("click", load);
  status.append(retry);
}
load();
