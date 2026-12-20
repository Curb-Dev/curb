// SMALL CHARTS FOR THE PERSONAL PAGES (/creator, /portfolio): bars by day, a
// line by day, and a weekday-by-hour grid. SVG and a table, drawn to the box's
// width; every value is also in the element's title and data attributes, so a
// screen reader and a test read the same numbers the picture shows.
(function () {
"use strict";
const NS = "http://www.w3.org/2000/svg";
const DAY = 86400;
const svgEl = (name, attrs) => {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, String(v));
  return e;
};
const dayLabel = (day) => new Date(day * DAY * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/// THE TOP OF AN AXIS: the smallest of 1, 2, 5 x 10^n at or above `max`.
function niceMax(max) {
  if (!(max > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 5, 10]) if (m * p >= max) return m * p;
  return 10 * p;
}

/// ONE SERIES [{ day, value }] as bars (kind "bars") or a line (kind "line"),
/// with the top value and the first and last day labelled.
function daily(box, points, { kind = "bars", colour = "var(--paint)", label = "" } = {}) {
  box.replaceChildren();
  box.dataset.values = points.map((p) => p.value).join(",");
  box.dataset.days = points.map((p) => p.day).join(",");
  if (!points.length) return;
  const W = Math.max(280, box.clientWidth || 480), H = Math.max(140, box.clientHeight || 180);
  const padL = 30, padR = 8, padT = 10, padB = 22;
  const top = niceMax(Math.max(...points.map((p) => p.value)));
  const iw = W - padL - padR, ih = H - padT - padB;
  const X = (i) => padL + (points.length === 1 ? iw / 2 : (i / (points.length - 1)) * iw);
  const Y = (v) => padT + ih - (v / top) * ih;
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", role: "img",
    "aria-label": label + ": " + points.map((p) => dayLabel(p.day) + " " + p.value).join(", ") });
  for (const v of [0, top / 2, top]) {
    svg.append(svgEl("line", { x1: padL, x2: W - padR, y1: Y(v), y2: Y(v), stroke: "var(--line)", "stroke-dasharray": v ? "3 4" : "" }));
    const t = svgEl("text", { x: padL - 6, y: Y(v) + 4, "text-anchor": "end" });
    t.textContent = Number.isInteger(v) ? String(v) : v.toFixed(1);
    svg.append(t);
  }
  if (kind === "bars") {
    const bw = Math.max(2, Math.min(22, (iw / points.length) * 0.7));
    points.forEach((p, i) => {
      const x = padL + ((i + 0.5) / points.length) * iw - bw / 2;
      const h = (p.value / top) * ih;
      const r = svgEl("rect", { x, y: padT + ih - h, width: bw, height: Math.max(0, h), rx: Math.min(3, bw / 2), fill: colour });
      const tt = svgEl("title");
      tt.textContent = dayLabel(p.day) + ": " + p.value;
      r.append(tt);
      svg.append(r);
    });
  } else {
    const d = points.map((p, i) => (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(p.value).toFixed(1)).join(" ");
    svg.append(svgEl("path", { d: d + ` L${X(points.length - 1).toFixed(1)} ${padT + ih} L${X(0).toFixed(1)} ${padT + ih} Z`, fill: colour, "fill-opacity": "0.14" }));
    svg.append(svgEl("path", { d, fill: "none", stroke: colour, "stroke-width": 2, "vector-effect": "non-scaling-stroke" }));
  }
  const first = svgEl("text", { x: padL, y: H - 6, "text-anchor": "start" });
  first.textContent = dayLabel(points[0].day);
  const last = svgEl("text", { x: W - padR, y: H - 6, "text-anchor": "end" });
  last.textContent = dayLabel(points[points.length - 1].day);
  svg.append(first, last);
  box.append(svg);
}

/// THE WEEK AS A GRID: seven rows, Monday first, twenty-four hours across (UTC);
/// each cell's shade is its count against the busiest cell.
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
function heat(box, hours) {
  box.replaceChildren();
  const max = Math.max(0, ...hours.flat());
  box.dataset.total = String(hours.flat().reduce((a, b) => a + b, 0));
  const table = document.createElement("table");
  const head = document.createElement("tr");
  head.append(document.createElement("th"));
  for (let h = 0; h < 24; h++) {
    const th = document.createElement("th");
    th.textContent = h % 6 === 0 ? String(h).padStart(2, "0") : "";
    head.append(th);
  }
  const thead = document.createElement("thead");
  thead.append(head);
  table.append(thead);
  const body = document.createElement("tbody");
  hours.forEach((row, wd) => {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.textContent = WEEKDAYS[wd];
    tr.append(th);
    row.forEach((c, h) => {
      const td = document.createElement("td");
      td.dataset.wd = String(wd);
      td.dataset.h = String(h);
      td.dataset.n = String(c);
      td.title = WEEKDAYS[wd] + " " + String(h).padStart(2, "0") + ":00-" + String(h).padStart(2, "0") + ":59 UTC: " + c + (c === 1 ? " trade" : " trades");
      if (c > 0) td.style.background = "rgba(255,174,41," + (0.18 + 0.82 * (c / max)).toFixed(3) + ")";
      tr.append(td);
    });
    body.append(tr);
  });
  table.append(body);
  box.append(table);
  const legend = document.createElement("div");
  legend.className = "pLegend";
  legend.append("Fewer");
  for (const a of [0.18, 0.45, 0.72, 1]) {
    const i = document.createElement("i");
    i.style.background = "rgba(255,174,41," + a + ")";
    legend.append(i);
  }
  legend.append("More");
  box.append(legend);
}

window.CurbCharts = { daily, heat, niceMax, dayLabel, WEEKDAYS };
})();
