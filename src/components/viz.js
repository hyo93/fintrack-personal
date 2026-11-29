// Dashboard visuals (inline SVG): runway gauge, reserve meter, cash curve, work timeline.
// Data-first: every visual carries its numbers in text too (aria-label + visible labels).
import { h } from './dom.js';
import { compact } from './chart.js';

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  return el;
};
const text = (x, y, str, cls, anchor = 'middle') => { const t = svg('text', { x, y, class: cls, 'text-anchor': anchor }); t.textContent = str; return t; };

// Semicircle gauge: zones below `min` (short), min–target (minimum), above target (comfortable).
export function runwayGauge({ value, beyond, min = 3, target = 6, label }) {
  const max = Math.max(12, target * 2);
  const W = 240;
  const H = 140;
  const cx = W / 2;
  const cy = 120;
  const r = 96;
  const pt = (v) => {
    const a = Math.PI * (1 - Math.min(max, Math.max(0, v)) / max);
    return [cx + r * Math.cos(a), cy - r * Math.sin(a)];
  };
  const arc = (from, to) => {
    const [x1, y1] = pt(from);
    const [x2, y2] = pt(to);
    return `M${x1.toFixed(1)},${y1.toFixed(1)} A${r},${r} 0 0 1 ${x2.toFixed(1)},${y2.toFixed(1)}`;
  };
  const v = beyond ? max : value ?? 0;
  const zone = v < min ? 'bad' : v < target ? 'warn' : 'good';
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'gauge', role: 'img', 'aria-label': label });
  root.append(
    svg('path', { d: arc(0, min), class: 'gz gz-bad' }),
    svg('path', { d: arc(min, target), class: 'gz gz-warn' }),
    svg('path', { d: arc(target, max), class: 'gz gz-good' }),
    svg('path', { d: arc(0, Math.max(0.05, v)), class: `gv gv-${zone}` })
  );
  for (const m of [min, target]) {
    const [x, y] = pt(m);
    const [xo, yo] = [cx + (x - cx) * 1.24, cy + (y - cy) * 1.24];
    root.append(svg('line', { x1: x, y1: y, x2: cx + (x - cx) * 0.86, y2: cy + (y - cy) * 0.86, class: 'g-tick' }), text(xo, yo + 4, String(m), 'g-tick-label'));
  }
  const [ex, ey] = pt(v);
  root.append(svg('circle', { cx: ex, cy: ey, r: 7, class: `g-dot gv-${zone}` }));
  root.append(text(cx, cy - 22, beyond ? `${max}+` : value == null ? '—' : value.toFixed(1), 'g-value'), text(cx, cy - 2, 'months', 'g-unit'));
  return root;
}

// Cash against the 3- and 6-month reserve marks.
export function reserveMeter({ cash, minimum, target, fmt, minMonths, targetMonths }) {
  const max = Math.max(target * 1.15, cash * 1.05, 1);
  const pct = (v) => `${Math.max(0, Math.min(100, (v / max) * 100))}%`;
  const zone = cash < minimum ? 'bad' : cash < target ? 'warn' : 'good';
  const fill = h('span', { class: `rm-fill rm-${zone}` });
  fill.style.width = pct(cash);
  const mark = (v, lbl) => { const m = h('span', { class: 'rm-mark' }, h('span', { class: 'rm-mark-label', text: lbl })); m.style.left = pct(v); return m; };
  return h('div', { class: 'rmeter', role: 'img', 'aria-label': `Cash ${fmt(cash)}; ${minMonths}-month reserve ${fmt(minimum)}; ${targetMonths}-month reserve ${fmt(target)}` },
    h('div', { class: 'rm-track' }, fill, mark(minimum, `${minMonths} mo`), mark(target, `${targetMonths} mo`)));
}

// 12-month cash curve: area under the line, zero line when it dips below, lowest point marked.
// zero: include 0 in the scale (cash); false fits the scale to the data (net worth trend).
export function cashCurve({ points, fmt, label, zero = true }) {
  const W = 320;
  const H = 110;
  const pad = { t: 14, b: 18, l: 4, r: 4 };
  const vals = points.map((p) => p.value);
  const dataLo = Math.min(...vals);
  const dataHi = Math.max(...vals);
  const padV = (dataHi - dataLo) * 0.15 || Math.abs(dataHi) * 0.02 || 1;
  const lo = zero ? Math.min(0, dataLo) : dataLo - padV;
  const hi = zero ? Math.max(dataHi, 1) : dataHi + padV;
  const X = (i) => pad.l + (i * (W - pad.l - pad.r)) / Math.max(1, points.length - 1);
  const Y = (v) => pad.t + (H - pad.t - pad.b) * (1 - (v - lo) / (hi - lo || 1));
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.value).toFixed(1)}`).join(' ');
  const area = `${line} L${X(points.length - 1).toFixed(1)},${Y(lo)} L${X(0)},${Y(lo)} Z`;
  const minI = vals.indexOf(Math.min(...vals));
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'curve', role: 'img', 'aria-label': label, preserveAspectRatio: 'none' });
  root.append(svg('path', { d: area, class: `cv-area ${vals.some((v) => v < 0) ? 'neg' : ''}` }));
  if (lo < 0) root.append(svg('line', { x1: pad.l, x2: W - pad.r, y1: Y(0), y2: Y(0), class: 'cv-zero' }));
  root.append(svg('path', { d: line, class: 'cv-line' }));
  root.append(svg('circle', { cx: X(minI), cy: Y(vals[minI]), r: 4, class: `cv-dot ${vals[minI] < 0 ? 'neg' : ''}` }));
  root.append(text(X(0), H - 4, points[0].label, 'cv-label', 'start'), text(X(points.length - 1), H - 4, points.at(-1).label, 'cv-label', 'end'));
  const lowLabel = text(Math.min(W - 40, Math.max(40, X(minI))), Math.max(10, Y(vals[minI]) - 8), `low ${compact(vals[minI] / 100)}`, 'cv-low');
  root.append(lowLabel);
  void fmt;
  return root;
}

// Next N months on one axis: contract work periods, expected payments, baby due date, today.
export function workTimeline({ start, months = 6, contracts, payments, babyDate, today, label, monthLabel }) {
  const W = 640;
  const H = 96;
  const pad = { l: 8, r: 8 };
  const [sy, sm] = start.split('-').map(Number);
  const t0 = Date.UTC(sy, sm - 1, 1);
  const t1 = Date.UTC(sy, sm - 1 + months, 1);
  const X = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    const t = Math.min(t1, Math.max(t0, Date.UTC(y, m - 1, d)));
    return pad.l + ((t - t0) / (t1 - t0)) * (W - pad.l - pad.r);
  };
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'timeline', role: 'img', 'aria-label': label });
  for (let i = 0; i <= months; i++) {
    const x = pad.l + (i * (W - pad.l - pad.r)) / months;
    root.append(svg('line', { x1: x, x2: x, y1: 14, y2: H - 18, class: 'tl-grid' }));
    if (i < months) {
      const d = new Date(Date.UTC(sy, sm - 1 + i, 1));
      root.append(text(x + (W - pad.l - pad.r) / months / 2, H - 4, monthLabel(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`), 'tl-month'));
    }
  }
  // Work periods
  for (const c of contracts) {
    const x1 = X(c.startDate);
    const x2 = X(c.endDate);
    if (x2 <= pad.l || x2 - x1 < 1) continue;
    root.append(svg('rect', { x: x1, y: 22, width: Math.max(3, x2 - x1), height: 16, rx: 4, class: `tl-work ${c.status === 'expected' ? 'expected' : ''}` }));
    if (x2 - x1 > 60) root.append(text(x1 + 6, 34, c.title, 'tl-work-label', 'start'));
  }
  // Payments
  for (const p of payments) {
    const x = X(p.date);
    root.append(svg('circle', { cx: x, cy: 56, r: 6, class: `tl-pay ${p.overdue ? 'overdue' : ''}` }));
    root.append(text(x, 74, compact(p.amount / 100), 'tl-pay-label'));
  }
  // Baby due date
  const inWindow = (iso) => { const [y, m, d] = iso.split('-').map(Number); const t = Date.UTC(y, m - 1, d); return t >= t0 && t < t1; };
  if (babyDate && inWindow(babyDate)) {
    const x = X(babyDate);
    // Keep the label inside the frame near either edge.
    const anchor = x > W - 40 ? 'end' : x < 40 ? 'start' : 'middle';
    root.append(svg('line', { x1: x, x2: x, y1: 12, y2: H - 18, class: 'tl-baby' }), text(x + (anchor === 'end' ? -4 : anchor === 'start' ? 4 : 0), 10, 'Baby', 'tl-baby-label', anchor));
  }
  // Today
  const xt = X(today);
  root.append(svg('line', { x1: xt, x2: xt, y1: 12, y2: H - 18, class: 'tl-today' }));
  return root;
}
