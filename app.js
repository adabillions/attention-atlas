"use strict";

const byId = (id) => document.getElementById(id);
const number = new Intl.NumberFormat("en-US");
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const longDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC"
});
const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dayMs = 86400000;
const palette = {
  "chatgpt": "#5366cf",
  "artificial-intelligence": "#6aa9ac",
  "large-language-model": "#e6a14e",
  "speech-recognition": "#bc81aa",
  "speech-synthesis": "#8a87be",
  "machine-translation": "#a6ae6c"
};
const svgNs = "http://www.w3.org/2000/svg";
const chart = byId("chart");
const dateInput = byId("selected-date");
let topics = [];
let days = [];
let period = 30;
let windowStart = 0;
let selectedIndex = 0;
let activeTopic = null;
let plot = null;
let chartObserver = null;

function utc(date) { return new Date(date + "T00:00:00Z"); }
function color(topic) { return palette[topic.id] || "#6b768b"; }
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
function swatch(topic) {
  const element = document.createElement("i");
  element.className = "swatch";
  element.style.setProperty("--accent", color(topic));
  element.setAttribute("aria-hidden", "true");
  return element;
}

function chartWindow() {
  const end = Math.min(days.length - 1, windowStart + period - 1);
  return { start: windowStart, end, items: days.slice(windowStart, end + 1) };
}

function setPeriod(value) {
  period = value;
  for (const button of byId("periods").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(Number(button.value) === value));
  }
  selectDay(selectedIndex, true);
}

function upperBound(maximum) {
  const step = 10 ** Math.floor(Math.log10(Math.max(1, maximum)));
  const coarse = maximum / step;
  return (coarse <= 1 ? 1 : coarse <= 2 ? 2 : coarse <= 3 ? 3 : coarse <= 5 ? 5 : Math.ceil(coarse)) * step;
}
function renderChart() {
  const { start, end, items } = chartWindow();
  const mobile = chart.clientWidth < 430;
  const width = Math.max(180, chart.clientWidth);
  const height = window.matchMedia("(max-width: 500px)").matches ? 178 : 213;
  const left = 41, right = width - 11, top = 13, bottom = height - 29;
  const series = activeTopic ? [activeTopic] : topics;
  const totals = items.map((day) => series.reduce((sum, topic) => sum + day.views[topic.id], 0));
  const limit = upperBound(Math.max(...totals));
  const x = (i) => items.length === 1 ? (left + right) / 2 : left + i * (right - left) / (items.length - 1);
  const y = (value) => bottom - value / limit * (bottom - top);
  const svg = svgTag("svg", {
    viewBox: "0 0 " + width + " " + height, tabindex: "0", role: "slider",
    "aria-label": "Day shown in the article breakdown", "aria-valuemin": start + 1, "aria-valuemax": end + 1
  });

  [0, .5, 1].forEach((fraction) => {
    const lineY = y(fraction * limit);
    svg.append(svgTag("line", {x1: left, y1: lineY, x2: right, y2: lineY, stroke: "#d4dce8", "stroke-dasharray": "3 4"}));
    const label = svgTag("text", {x: left - 7, y: lineY + 4, fill: "#506078", "font-size": 11, "text-anchor": "end"});
    label.textContent = compact.format(fraction * limit);
    svg.append(label);
  });
  const cumulative = new Array(items.length).fill(0);
  for (const topic of series) {
    const low = [...cumulative];
    for (let i = 0; i < cumulative.length; i++) cumulative[i] += items[i].views[topic.id];
    if (items.length === 1) {
      svg.append(svgTag("rect", {x: x(0) - 8, y: y(cumulative[0]), width: 16, height: y(low[0]) - y(cumulative[0]), fill: color(topic)}));
    } else {
      const upper = cumulative.map((v, i) => x(i).toFixed(2) + "," + y(v).toFixed(2));
      const lower = low.map((v, i) => x(i).toFixed(2) + "," + y(v).toFixed(2)).reverse();
      svg.append(svgTag("polygon", {points: upper.concat(lower).join(" "), fill: color(topic)}));
    }
  }

  const labelCount = Math.min(items.length, mobile ? 3 : 5);
  for (let tick = 0; tick < labelCount; tick++) {
    const index = labelCount === 1 ? 0 : Math.round(tick * (items.length - 1) / (labelCount - 1));
    const anchor = labelCount === 1 ? "middle" : tick === 0 ? "start" : tick === labelCount - 1 ? "end" : "middle";
    const label = svgTag("text", {x: x(index), y: height - 7, fill: "#506078", "font-size": 11, "text-anchor": anchor});
    label.textContent = shortDate.format(utc(items[index].date));
    svg.append(label);
  }
  const marker = svgTag("line", {y1: top, y2: bottom, stroke: "#24324a", "stroke-width": 1.4, "stroke-dasharray": "3 3"});
  const dot = svgTag("circle", {r: 4, fill: "#24324a", stroke: "white", "stroke-width": 1.5});
  svg.append(marker, dot);
  plot = {svg, marker, dot, x, y, totals, start};
  function choosePoint(event) {
    const bounds = svg.getBoundingClientRect();
    const point = (event.clientX - bounds.left) * width / bounds.width;
    const index = Math.round((point - left) / (right - left) * (items.length - 1));
    selectDay(start + Math.max(0, Math.min(items.length - 1, index)));
  }
  svg.addEventListener("pointerdown", choosePoint);
  svg.addEventListener("keydown", (event) => {
    let target;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") target = selectedIndex + 1;
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") target = selectedIndex - 1;
    else if (event.key === "Home") target = start;
    else if (event.key === "End") target = end;
    else return;
    event.preventDefault();
    selectDay(Math.max(start, Math.min(end, target)));
  });
  chart.replaceChildren(svg);
  drawMarker();
}

function drawMarker() {
  const index = selectedIndex - plot.start;
  const x = plot.x(index);
  plot.marker.setAttribute("x1", x);
  plot.marker.setAttribute("x2", x);
  plot.dot.setAttribute("cx", x);
  plot.dot.setAttribute("cy", plot.y(plot.totals[index]));
  plot.svg.setAttribute("aria-valuenow", selectedIndex + 1);
  plot.svg.setAttribute("aria-valuetext", longDate.format(utc(days[selectedIndex].date)) + ", " + number.format(plot.totals[index]) + " total pageviews");
}

function sparkline(values, stroke) {
  const svg = svgTag("svg", {viewBox: "0 0 95 23", class: "spark", "aria-hidden": "true"});
  const min = Math.min(...values), max = Math.max(...values);
  const points = values.map((value, i) => {
    const x = 2 + 91 * i / Math.max(1, values.length - 1);
    const y = max === min ? 11 : 20 - (value - min) * 17 / (max - min);
    return [x, y];
  });
  svg.append(svgTag("polyline", {points: points.map((point) => point.join(",")).join(" "), fill: "none", stroke, "stroke-width": 1.8, "stroke-linejoin": "round"}));
  if (values.length === 1) svg.append(svgTag("circle", {cx: points[0][0], cy: points[0][1], r: 2, fill: stroke}));
  return svg;
}

function renderRows() {
  const { items } = chartWindow();
  const selected = days[selectedIndex];
  const previous = days[selectedIndex - 1];
  const consecutive = previous && utc(selected.date) - utc(previous.date) === dayMs;
  const ordered = [...topics].sort((a, b) => selected.views[b.id] - selected.views[a.id] || a.label.localeCompare(b.label));
  const rows = ordered.map((topic) => {
    const link = textTag("a", topic.label, "topic");
    link.prepend(swatch(topic));
    link.href = "https://en.wikipedia.org/wiki/" + encodeURIComponent(topic.title);
    const name = document.createElement("td");
    name.append(link);
    const trend = textTag("td", "", "trend-col");
    trend.append(sparkline(items.map((day) => day.views[topic.id]), color(topic)));
    const count = selected.views[topic.id];
    const delta = consecutive ? count - previous.views[topic.id] : null;
    const sign = delta > 0 ? "+" : delta < 0 ? "−" : "";
    const change = textTag("td", delta === null ? "—" : sign + number.format(Math.abs(delta)), "right");
    if (delta > 0) change.classList.add("gain");
    if (delta < 0) change.classList.add("loss");
    const row = document.createElement("tr");
    row.append(name, trend, textTag("td", number.format(count), "right"), change);
    return row;
  });
  byId("ranking").replaceChildren(...rows);
}
function selectDay(index, redraw = false) {
  // Move the chart only far enough to include the selected observation.
  const earliestStart = Math.max(0, index - period + 1);
  const latestStart = Math.min(index, Math.max(0, days.length - period));
  const start = Math.min(latestStart, Math.max(earliestStart, windowStart));
  const windowChanged = start !== windowStart;
  windowStart = start;
  selectedIndex = index;
  if (redraw || windowChanged) {
    const { end, items } = chartWindow();
    byId("chart-dates").textContent = longDate.formatRange(utc(days[start].date), utc(days[end].date));
    byId("scope").textContent = activeTopic ? activeTopic.label + " on English Wikipedia" : topics.length + " English Wikipedia articles";
    byId("trend-heading").textContent = items.length + "-day trend";
    renderChart();
  } else {
    drawMarker();
  }
  const day = days[index];
  byId("total").textContent = number.format(plot.totals[index - plot.start]);
  byId("read-date").textContent = longDate.format(utc(day.date));
  if (dateInput.value !== day.date) dateInput.value = day.date;
  byId("previous-day").disabled = index === 0;
  byId("next-day").disabled = index === days.length - 1;
  byId("date-notice").textContent = "";
  renderRows();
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
  if (!topics.every((topic) => ["id", "title", "label"].every((key) => typeof topic[key] === "string")) ||
      !days.every((day) => /^\d{4}-\d{2}-\d{2}$/.test(day.date) && Number.isFinite(utc(day.date).getTime()) &&
        topics.every((topic) => Number.isSafeInteger(day.views?.[topic.id]) && day.views[topic.id] >= 0))) {
    throw Error("Incomplete archive");
  }
  selectedIndex = days.length - 1;
  windowStart = selectedIndex;
  dateInput.min = days[0].date;
  dateInput.max = days[selectedIndex].date;
  activeTopic = null;
  byId("legend").replaceChildren(...topics.map((topic) => {
    const button = textTag("button", topic.label);
    button.type = "button";
    button.setAttribute("aria-pressed", "false");
    button.prepend(swatch(topic));
    button.addEventListener("click", () => {
      activeTopic = activeTopic === topic ? null : topic;
      for (const sibling of byId("legend").children) sibling.setAttribute("aria-pressed", String(activeTopic !== null && sibling === button));
      setPeriod(period);
    });
    return button;
  }));
  byId("periods").querySelectorAll("button").forEach((button) => button.remove());
  const options = [7, 30, 90].filter((value, i, all) => i === 0 || days.length > all[i - 1]);
  for (const value of options) {
    const button = textTag("button", Math.min(days.length, value) + "D");
    button.type = "button";
    button.value = value;
    button.setAttribute("aria-label", "Show " + Math.min(days.length, value) + " days");
    button.addEventListener("click", () => setPeriod(value));
    byId("periods").append(button);
  }
  byId("status").hidden = true;
  byId("dashboard").hidden = false;
  setPeriod(Math.min(30, options[options.length - 1]));
  function applyDate() {
    const index = days.findIndex((day) => day.date === dateInput.value);
    if (index >= 0 && index !== selectedIndex) selectDay(index);
  }
  dateInput.oninput = applyDate;
  dateInput.onchange = applyDate;
  dateInput.onblur = () => {
    if (dateInput.value !== days[selectedIndex].date) {
      dateInput.value = days[selectedIndex].date;
      byId("date-notice").textContent = "Choose an archive date between " +
        longDate.format(utc(dateInput.min)) + " and " + longDate.format(utc(dateInput.max)) + ".";
    }
  };
  byId("previous-day").onclick = () => selectDay(selectedIndex - 1);
  byId("next-day").onclick = () => selectDay(selectedIndex + 1);
  if (chartObserver) chartObserver.disconnect();
  chartObserver = new ResizeObserver(() => renderChart());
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
      const response = await fetch(url, {signal: controller.signal, cache: "no-cache"});
      if (!response.ok) throw Error("Archive request failed");
      const body = await response.text();
      initialize(JSON.parse(body));
      const download = document.querySelector(".source-links a[download]");
      if (download.href.startsWith("blob:")) URL.revokeObjectURL(download.href);
      download.href = URL.createObjectURL(new Blob([body], {type: "application/json"}));
      return;
    } catch {
      // A deployed site can fall back to its bundled snapshot.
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
