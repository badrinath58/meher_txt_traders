// charts.js — tiny SVG charts with no library: grouped bars or lines, readable on a phone. Needs esc() from ui.js.
// chart(element, { labels: ["Mon", ...], series: [{ name, values: [..] }], type: "bar" | "line", money: true })
const CHART_COLORS = ["#6B5344", "#C9B79C", "#4A4744"];
const short = (n, money) => (money ? "₹" : "") + (Math.abs(n) >= 1e5 ? (n / 1e5).toFixed(1) + "L" : Math.abs(n) >= 1e3 ? (n / 1e3).toFixed(1) + "k" : String(Math.round(n * 10) / 10));
function chart(el, { labels, series, type = "bar", money = false }) {
  if (!labels.length) { el.innerHTML = '<p class="msg ok">No data in this range.</p>'; return; }
  const W = 320, H = 150, p = { l: 40, r: 8, t: 8, b: 24 }, iw = W - p.l - p.r, ih = H - p.t - p.b, n = labels.length, m = series.length;
  const max = Math.max(1, ...series.flatMap(s => s.values.map(Number)));
  const x = i => p.l + (type === "bar" ? (i + 0.5) * iw / n : n === 1 ? iw / 2 : i * iw / (n - 1)), y = v => p.t + ih - Number(v) / max * ih;
  let body = "";
  series.forEach((s, j) => {
    const c = CHART_COLORS[j % 3];
    if (type === "bar") { const bw = Math.max(2, iw / n * 0.8 / m); s.values.forEach((v, i) => body += `<rect x="${(x(i) - bw * m / 2 + j * bw).toFixed(1)}" y="${y(v).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, p.t + ih - y(v)).toFixed(1)}" fill="${c}"><title>${esc(labels[i])}: ${esc(short(v, money))}</title></rect>`); }
    else body += `<polyline fill="none" stroke="${c}" stroke-width="2" points="${s.values.map((v, i) => x(i).toFixed(1) + "," + y(v).toFixed(1)).join(" ")}"/>` + s.values.map((v, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="2.5" fill="${c}"><title>${esc(labels[i])}: ${esc(short(v, money))}</title></circle>`).join("");
  });
  const step = Math.ceil(n / 5), ticks = labels.map((l, i) => i % step === 0 ? `<text x="${x(i).toFixed(1)}" y="${H - 8}" font-size="8" text-anchor="middle" fill="#6F6B65">${esc(String(l).slice(-8))}</text>` : "").join("");
  const axis = `<line x1="${p.l}" y1="${p.t + ih}" x2="${W - p.r}" y2="${p.t + ih}" stroke="#DDD5C6"/><text x="${p.l - 4}" y="${p.t + 6}" font-size="8" text-anchor="end" fill="#6F6B65">${esc(short(max, money))}</text><text x="${p.l - 4}" y="${p.t + ih}" font-size="8" text-anchor="end" fill="#6F6B65">0</text>`;
  const legend = m > 1 ? `<p class="legend">${series.map((s, j) => `<span><i style="background:${CHART_COLORS[j % 3]}"></i>${esc(s.name)}</span>`).join(" ")}</p>` : "";
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="chart" style="width:100%;height:auto">${axis}${body}${ticks}</svg>${legend}`;
}
