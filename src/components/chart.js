// Inline-SVG charts following the dataviz method: one y-axis, hairline solid grid, 2px lines,
// legend for 2+ series, crosshair tooltip on hover/focus, values also available in a table elsewhere.
// Colours come from CSS custom properties (--series-1…, --chart-*), so light/dark are both validated steps.
import { h } from './dom.js';

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  return el;
};

// Draws when the box gets a size and on resize; stops observing once the chart leaves the page.
function observeSize(box, draw) {
  let attached = false;
  const ro = new ResizeObserver(() => {
    if (!box.isConnected) { if (attached) ro.disconnect(); return; }
    attached = true;
    draw();
  });
  ro.observe(box);
}

// 1,234,000 -> "1.2M", 950 -> "950"
export function compact(n) {
  const a = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (a >= 1e6) return `${sign}${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(/\.0$/, '')}M`;
  if (a >= 1e3) return `${sign}${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1).replace(/\.0$/, '')}K`;
  return `${sign}${Math.round(a)}`;
}

function niceTicks(min, max, count = 4) {
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks;
}

/*
 lineChart({
   labels: ['Dec', 'Jan', …], tooltipLabels?: [...],
   series: [{ name, color: 'var(--series-1)', values: [major units], emphasis?: true }],
   reference?: { value, label },   // e.g. emergency target
   format: (v) => 'RM 1,234',       // tooltip values
   ariaLabel
 })
*/
export function lineChart({ labels, tooltipLabels = labels, series, reference, format = String, ariaLabel }) {
  const wrap = h('figure', { class: 'chart' });
  const key = (color) => { const k = h('span', { class: 'key-line' }); k.style.background = color; return k; };
  const legend = series.length > 1 && h('ul', { class: 'chart-legend' }, series.map((s) => h('li', {}, key(s.color), s.name)));
  const box = h('div', { class: 'chart-box' });
  const tip = h('div', { class: 'chart-tip', role: 'status', hidden: true });
  wrap.append(...[legend, box, tip].filter(Boolean));

  const draw = () => {
    const W = Math.max(280, box.clientWidth || 600);
    const H = W < 480 ? 200 : 240;
    const pad = { t: 12, r: 44, b: 24, l: 44 };
    const iw = W - pad.l - pad.r;
    const ih = H - pad.t - pad.b;
    const all = series.flatMap((s) => s.values).concat(reference ? [reference.value] : [], [0]);
    const ticks = niceTicks(Math.min(...all), Math.max(...all));
    const lo = ticks[0];
    const hi = ticks.at(-1);
    const n = labels.length;
    const X = (i) => pad.l + (n === 1 ? iw / 2 : (i * iw) / (n - 1));
    const Y = (v) => pad.t + ih - ((v - lo) / (hi - lo)) * ih;

    const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': ariaLabel, class: 'chart-svg' });
    for (const t of ticks) {
      root.append(svg('line', { x1: pad.l, x2: W - pad.r, y1: Y(t), y2: Y(t), class: t === 0 ? 'grid zero' : 'grid' }));
      const lbl = svg('text', { x: pad.l - 6, y: Y(t) + 4, 'text-anchor': 'end', class: 'tick' });
      lbl.textContent = compact(t);
      root.append(lbl);
    }
    const every = n > 8 && W < 480 ? 2 : 1;
    labels.forEach((l, i) => {
      if (i % every) return;
      const t = svg('text', { x: X(i), y: H - 6, 'text-anchor': 'middle', class: 'tick' });
      t.textContent = l;
      root.append(t);
    });
    if (reference) {
      root.append(svg('line', { x1: pad.l, x2: W - pad.r, y1: Y(reference.value), y2: Y(reference.value), class: 'ref' }));
      const t = svg('text', { x: W - pad.r + 4, y: Y(reference.value) + 4, class: 'tick ref-label' });
      t.textContent = reference.label;
      root.append(t);
    }
    // Draw de-emphasised series first so the main one sits on top.
    for (const s of [...series].sort((a, b) => Number(Boolean(a.emphasis)) - Number(Boolean(b.emphasis)))) {
      const d = s.values.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
      root.append(svg('path', { d, class: `series ${s.emphasis === false ? 'muted' : ''}`, stroke: s.color }));
      const last = s.values.length - 1;
      root.append(svg('circle', { cx: X(last), cy: Y(s.values[last]), r: 4, fill: s.color, class: 'end-dot' }));
    }
    // Crosshair + hit layer
    const cross = svg('line', { y1: pad.t, y2: pad.t + ih, class: 'crosshair', visibility: 'hidden' });
    const hit = svg('rect', { x: pad.l - 12, y: 0, width: iw + 24, height: H, fill: 'transparent', tabindex: 0, 'aria-label': 'Chart values: use arrow keys' });
    root.append(cross, hit);
    let idx = -1;
    const show = (i) => {
      idx = Math.max(0, Math.min(n - 1, i));
      cross.setAttribute('x1', X(idx));
      cross.setAttribute('x2', X(idx));
      cross.setAttribute('visibility', 'visible');
      tip.replaceChildren(h('div', { class: 'tip-title', text: tooltipLabels[idx] }),
        ...series.map((s) => {
          const row = h('div', { class: 'tip-row' }, h('span', { class: 'key-line' }), h('strong', { text: format(s.values[idx]) }), h('span', { class: 'muted', text: s.name }));
          row.firstChild.style.background = s.color;
          return row;
        }));
      tip.hidden = false;
      const x = X(idx);
      tip.style.left = `${Math.min(Math.max(0, x - 80), W - 170)}px`;
    };
    const hide = () => { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; };
    hit.addEventListener('pointermove', (e) => {
      const r = root.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * W;
      show(Math.round(((x - pad.l) / iw) * (n - 1)));
    });
    hit.addEventListener('pointerleave', hide);
    hit.addEventListener('blur', hide);
    hit.addEventListener('focus', () => show(idx < 0 ? 0 : idx));
    hit.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') { show(idx + 1); e.preventDefault(); }
      if (e.key === 'ArrowLeft') { show(idx - 1); e.preventDefault(); }
      if (e.key === 'Escape') hide();
    });
    box.replaceChildren(root);
  };
  observeSize(box, draw);
  return wrap;
}

// Bar with a 4px rounded data end and a square baseline end.
function barPath(x, y0, y1, w, r = 4) {
  const up = y1 < y0;
  const rr = Math.min(r, Math.abs(y1 - y0), w / 2);
  if (up) return `M${x},${y0} V${y1 + rr} Q${x},${y1} ${x + rr},${y1} H${x + w - rr} Q${x + w},${y1} ${x + w},${y1 + rr} V${y0} Z`;
  return `M${x},${y0} V${y1 - rr} Q${x},${y1} ${x + rr},${y1} H${x + w - rr} Q${x + w},${y1} ${x + w},${y1 - rr} V${y0} Z`;
}

function attachTip(wrap, tip, target, rows, x, W) {
  const show = () => {
    tip.replaceChildren(h('div', { class: 'tip-title', text: rows.title }), ...rows.items.map((it) => {
      const row = h('div', { class: 'tip-row' }, h('span', { class: 'key-line' }), h('strong', { text: it.value }), h('span', { class: 'muted', text: it.name }));
      row.firstChild.style.background = it.color;
      return row;
    }));
    tip.hidden = false;
    tip.style.left = `${Math.min(Math.max(0, x - 80), W - 170)}px`;
    target.classList.add('hover');
  };
  const hide = () => { tip.hidden = true; target.classList.remove('hover'); };
  target.addEventListener('pointerenter', show);
  target.addEventListener('pointerleave', hide);
  target.addEventListener('focus', show);
  target.addEventListener('blur', hide);
}

// Grouped columns per period (e.g. income vs spending by month). One y-axis, zero baseline.
export function columnChart({ labels, tooltipLabels = labels, series, format = String, ariaLabel }) {
  const wrap = h('figure', { class: 'chart' });
  const key = (color) => { const k = h('span', { class: 'key-swatch' }); k.style.background = color; return k; };
  if (series.length > 1) wrap.append(h('ul', { class: 'chart-legend' }, series.map((s) => h('li', {}, key(s.color), s.name))));
  const box = h('div', { class: 'chart-box' });
  const tip = h('div', { class: 'chart-tip', role: 'status', hidden: true });
  wrap.append(box, tip);
  const draw = () => {
    const W = Math.max(280, box.clientWidth || 600);
    const H = W < 480 ? 200 : 240;
    const pad = { t: 12, r: 8, b: 24, l: 44 };
    const iw = W - pad.l - pad.r;
    const ih = H - pad.t - pad.b;
    const ticks = niceTicks(Math.min(0, ...series.flatMap((s) => s.values)), Math.max(0, ...series.flatMap((s) => s.values)));
    const lo = ticks[0];
    const hi = ticks.at(-1);
    const Y = (v) => pad.t + ih - ((v - lo) / (hi - lo)) * ih;
    const n = labels.length;
    const band = iw / n;
    const barW = Math.min(24, (band * 0.7 - 2 * (series.length - 1)) / series.length);
    const groupW = barW * series.length + 2 * (series.length - 1);
    const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': ariaLabel, class: 'chart-svg' });
    for (const t of ticks) {
      root.append(svg('line', { x1: pad.l, x2: W - pad.r, y1: Y(t), y2: Y(t), class: t === 0 ? 'grid zero' : 'grid' }));
      const lbl = svg('text', { x: pad.l - 6, y: Y(t) + 4, 'text-anchor': 'end', class: 'tick' });
      lbl.textContent = compact(t);
      root.append(lbl);
    }
    const every = n > 8 && W < 480 ? 2 : 1;
    labels.forEach((l, i) => {
      const cx = pad.l + band * i + band / 2;
      if (i % every === 0) {
        const t = svg('text', { x: cx, y: H - 6, 'text-anchor': 'middle', class: 'tick' });
        t.textContent = l;
        root.append(t);
      }
      const g = svg('g', { class: 'bar-group', tabindex: 0, 'aria-label': `${tooltipLabels[i]}: ${series.map((s) => `${s.name} ${format(s.values[i])}`).join(', ')}` });
      g.append(svg('rect', { x: pad.l + band * i, y: pad.t, width: band, height: ih, fill: 'transparent' }));
      series.forEach((s, j) => {
        const v = s.values[i];
        if (!v) return;
        const x = cx - groupW / 2 + j * (barW + 2);
        g.append(svg('path', { d: barPath(x, Y(0), Y(v), barW), fill: s.color, class: 'bar' }));
      });
      attachTip(wrap, tip, g, { title: tooltipLabels[i], items: series.map((s) => ({ name: s.name, value: format(s.values[i]), color: s.color })) }, cx, W);
      root.append(g);
    });
    box.replaceChildren(root);
  };
  observeSize(box, draw);
  return wrap;
}

// Ranked horizontal bars, one series: value at the tip, label on the left (HTML, so long names wrap).
export function rankedBars({ rows, color = 'var(--series-1)', format = String, ariaLabel }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return h('figure', { class: 'chart ranked', 'aria-label': ariaLabel, role: 'img' },
    h('ul', {}, rows.map((r) => {
      const bar = h('span', { class: 'rbar' });
      bar.style.width = `${Math.max(1, (r.value / max) * 100)}%`;
      bar.style.background = color;
      return h('li', { title: `${r.label}: ${format(r.value)}` },
        h('span', { class: 'rlabel', text: r.label }),
        h('span', { class: 'rtrack' }, bar),
        h('span', { class: 'rvalue amount', text: format(r.value) }),
        r.note && h('span', { class: 'rnote', text: r.note }));
    })));
}

// One 100% stacked bar with a legend (asset allocation). Segments separated by a 2px surface gap.
export function stackedBar({ segments, format = String, ariaLabel }) {
  const total = segments.reduce((s, x) => s + Math.max(0, x.value), 0) || 1;
  const bar = h('div', { class: 'stack-bar', role: 'img', 'aria-label': ariaLabel });
  for (const s of segments) {
    if (s.value <= 0) continue;
    const seg = h('span', { title: `${s.label}: ${format(s.value)} (${((s.value / total) * 100).toFixed(1)}%)` });
    seg.style.flexGrow = String(s.value / total);
    seg.style.background = s.color;
    bar.append(seg);
  }
  const legend = h('ul', { class: 'chart-legend stack-legend' }, segments.filter((s) => s.value > 0).map((s) => {
    const k = h('span', { class: 'key-swatch' });
    k.style.background = s.color;
    return h('li', {}, k, h('span', { text: s.label }), h('strong', { class: 'amount', text: `${((s.value / total) * 100).toFixed(0)}%` }));
  }));
  return h('figure', { class: 'chart' }, bar, legend);
}
