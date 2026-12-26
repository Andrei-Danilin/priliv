import { monthOf } from './domain.js';
import { short, round, day, monthShort, esc } from './format.js';

const H = 200; const T = 14; const B = 22;

const ticks = (lo, hi) => {
  const raw = (hi - lo) / 3 || 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw);
  const out = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step * 0.999; v += step) out.push(Math.abs(v) < step / 1e6 ? 0 : v);
  return out;
};

/** Линия остатка по дням. series: [{ name, cls, values }] в одной валюте. */
export const drawChart = (root, { dates, series, currency }) => {
  const W = Math.max(280, Math.round(root.clientWidth));
  const all = series.flatMap((s) => s.values);
  const ys = ticks(Math.min(0, ...all), Math.max(0, ...all));
  const lo = ys[0]; const hi = ys.at(-1);
  const x = (i) => 4 + (i / (dates.length - 1)) * (W - 10);
  const y = (v) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const path = (vals) => vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const zero = y(0);

  const grid = ys.map((v) => `<line class="${v === 0 ? 'zero' : 'grid'}" x1="0" x2="${W}" y1="${y(v)}" y2="${y(v)}"/>`).join('');
  const labels = ys.map((v) => `<text class="tick" x="0" y="${y(v) - 4}">${esc(short(v))}</text>`).join('');
  const months = dates.map((d, i) => (d.endsWith('-01') ? `<text class="tick" x="${x(i)}" y="${H - 5}" text-anchor="${x(i) > W - 24 ? 'end' : 'start'}">${esc(monthShort(monthOf(d)))}</text>` : '')).join('');
  const single = series.length === 1 ? `<path class="under" clip-path="url(#below)" d="${path(series[0].values)}L${x(dates.length - 1)} ${zero}L${x(0)} ${zero}Z"/>` : '';

  root.innerHTML = `
    <div class="legend" aria-live="off"></div>
    <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" tabindex="0" aria-label="Остаток по дням, ${esc(currency)}. Те же данные по месяцам — в таблице ниже">
      <defs><clipPath id="below"><rect x="0" y="${zero}" width="${W}" height="${Math.max(0, H - zero)}"/></clipPath></defs>
      ${grid}${months}${single}
      ${[...series].reverse().map((s) => `<path class="line ${s.cls}" d="${path(s.values)}"/>`).join('')}${labels}
      <g class="cursor" visibility="hidden"><line y1="${T}" y2="${H - B}"/>${series.map((s) => `<circle class="${s.cls}" r="5"/>`).join('')}</g>
    </svg>`;

  const legend = root.querySelector('.legend');
  const cursor = root.querySelector('.cursor');
  const svg = root.querySelector('svg');
  let at = null;
  const show = (i) => {
    at = i;
    const k = i ?? dates.length - 1;
    legend.innerHTML = `<b>${i === null ? 'К концу срока' : esc(day(dates[k]))}</b>${series.map((s) => `<span><i class="key ${s.cls}"></i>${esc(s.name)} <span class="num">${round(s.values[k])}</span> <span class="cur">${esc(currency)}</span></span>`).join('')}`;
    cursor.setAttribute('visibility', i === null ? 'hidden' : 'visible');
    const line = cursor.querySelector('line');
    line.setAttribute('x1', x(k)); line.setAttribute('x2', x(k));
    cursor.querySelectorAll('circle').forEach((c, j) => { c.setAttribute('cx', x(k)); c.setAttribute('cy', y(series[j].values[k])); });
  };
  const move = (e) => {
    const r = svg.getBoundingClientRect();
    show(Math.max(0, Math.min(dates.length - 1, Math.round((((e.clientX - r.left) / r.width) * W - 4) / (W - 10) * (dates.length - 1)))));
  };
  svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerleave', () => show(null));
  svg.addEventListener('blur', () => show(null));
  svg.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step) { e.preventDefault(); show(Math.max(0, Math.min(dates.length - 1, (at ?? 0) + step * (e.shiftKey ? 7 : 1)))); }
  });
  show(null);
};
