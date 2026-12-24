/**
 * The map card: one self-contained HTML page that claude.ai shows in a
 * sandboxed frame when show_map runs (an MCP App). It talks to the chat app
 * over postMessage, gets show_map's result, and draws the course as the old
 * Sprout garden: one plant per concept, seeds growing into flowers, with
 * prerequisites on the rows above what they unlock.
 *
 * No external scripts, fonts or requests, so it needs no CSP exceptions. All
 * text from the course goes in through textContent, never as HTML.
 */

export const MAP_URI = 'ui://sprout-learn/map.html';

const CSS = String.raw`
:root {
  --card: #f4eadf; --paper: #fbf6ef; --green: #0b6122; --primary: #0a4d17; --bar-fill: #4e8a5e;
  --track: #dccbb2; --vein: #a4d7a2; --ink: #222; --bloom: #e8a33d; --wilt: #b0584c; --focus: #1f6fb2;
  --serif: 'Instrument Serif', Georgia, 'Times New Roman', serif;
}
* { box-sizing: border-box; }
html, body { margin: 0; background: transparent; }
body { font-family: var(--serif); color: var(--ink); font-size: 17px; line-height: 1.3; }
.card { background: linear-gradient(160deg, var(--paper), var(--card)); border-radius: 18px; padding: 16px 18px 14px; }
h1 { margin: 0; font-weight: 400; color: var(--green); font-size: 28px; line-height: 1.1; }
.eyebrow { margin: 0 0 2px; color: var(--bar-fill); font-style: italic; font-size: 15px; }
.ready { display: flex; align-items: baseline; gap: 8px; margin-top: 10px; color: var(--green); }
.ready b { font-weight: 400; font-size: 34px; line-height: 1; }
.track { position: relative; height: 10px; border-radius: 6px; background: var(--track); margin: 8px 0 10px; overflow: hidden; }
.track i { position: absolute; inset: 0 auto 0 0; background: var(--bar-fill); border-radius: 6px; }
.track .target { position: absolute; top: -2px; bottom: -2px; width: 2px; background: var(--primary); }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { font: inherit; font-size: 15px; border: 1px solid var(--track); background: var(--paper); color: var(--green);
  border-radius: 999px; padding: 2px 10px; cursor: default; }
button.chip { cursor: pointer; }
.chip--due { border-color: var(--wilt); color: var(--wilt); }
.garden { overflow-x: auto; margin: 12px -18px 0; padding: 0 18px; }
svg.map { display: block; margin: 0 auto; }
.edge { fill: none; stroke: var(--track); stroke-width: 2; }
.edge--needs { stroke: var(--bar-fill); stroke-width: 3; }
.edge--unlocks { stroke: var(--bloom); stroke-width: 3; }
.cell { cursor: pointer; }
.cell:focus { outline: none; }
.cell:focus .halo, .cell--on .halo { stroke: var(--focus); stroke-width: 2.5; fill: rgba(255,255,255,0.55); }
.halo { fill: transparent; stroke: transparent; }
.cell--dim { opacity: 0.35; }
.name { font-family: var(--serif); font-size: 16px; fill: var(--green); text-anchor: middle; }
.badge { fill: var(--wilt); }
.panel { margin-top: 10px; padding: 12px 14px; border-radius: 14px; background: var(--paper); border: 1px solid var(--track); }
.panel h2 { margin: 0 0 4px; font-weight: 400; color: var(--green); font-size: 22px; }
.panel p { margin: 0 0 8px; }
.panel .label { margin: 8px 0 4px; color: var(--bar-fill); font-style: italic; font-size: 15px; }
.legend { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 10px; color: var(--green); font-style: italic; font-size: 14px; }
.legend span { display: inline-flex; align-items: flex-end; gap: 3px; white-space: nowrap; }
.hint { margin: 8px 0 0; color: var(--bar-fill); font-size: 14px; }
.empty { color: var(--bar-fill); font-style: italic; }
`;

// Plant drawings, ported from the first Sprout (web/components/Plant.tsx). Static shapes only.
const PLANT_JS = String.raw`
const C = { card: '#F4EADF', green: '#0B6122', bar: '#4E8A5E', track: '#DCCBB2', primary: '#0A4D17', vein: '#A4D7A2' };
const BX = 40, BY = 86;
function leaf(x, y, a, L, W, fill, vein) {
  fill = fill || C.green;
  return '<g transform="translate(' + x + ' ' + y + ') rotate(' + a + ')"><path d="M0 0 C' + L*0.25 + ' ' + (-W) + ' ' + L*0.75 + ' ' + (-W) + ' ' + L + ' 0 C' + L*0.75 + ' ' + W + ' ' + L*0.25 + ' ' + W + ' 0 0Z" fill="' + fill + '"/>' +
    (vein === false ? '' : '<path d="M' + L*0.12 + ' 0 L' + L*0.8 + ' 0" stroke="' + C.vein + '" stroke-width="1.3" stroke-linecap="round"/>') + '</g>';
}
function stem(top, bend) {
  const mid = (BY + top) / 2;
  return '<path d="M' + BX + ' ' + BY + ' Q' + (BX + bend) + ' ' + mid + ' ' + BX + ' ' + top + '" stroke="' + C.green + '" stroke-width="2.6" stroke-linecap="round" fill="none"/>';
}
function flower(cx, cy) {
  let s = '';
  for (const a of [0, 60, 120, 180, 240, 300]) s += '<ellipse cx="' + cx + '" cy="' + (cy - 8.5) + '" rx="5.2" ry="8.5" transform="rotate(' + a + ' ' + cx + ' ' + cy + ')" fill="' + C.track + '" stroke="' + C.green + '" stroke-width="1.3"/>';
  return s + '<circle cx="' + cx + '" cy="' + cy + '" r="5.4" fill="' + C.primary + '"/><circle cx="' + (cx - 1.4) + '" cy="' + (cy - 1.4) + '" r="1.8" fill="' + C.vein + '"/>';
}
function bud(cx, cy) {
  return '<path d="M' + cx + ' ' + (cy-11) + ' C' + (cx+7) + ' ' + (cy-5) + ' ' + (cx+6) + ' ' + (cy+3) + ' ' + cx + ' ' + (cy+3) + ' C' + (cx-6) + ' ' + (cy+3) + ' ' + (cx-7) + ' ' + (cy-5) + ' ' + cx + ' ' + (cy-11) + 'Z" fill="' + C.track + '" stroke="' + C.green + '" stroke-width="1.3"/>' +
    leaf(cx, cy + 3, -125, 8, 3.2, null, false) + leaf(cx, cy + 3, -55, 8, 3.2, null, false);
}
function growth(stage, wilted) {
  const head = (x, y, inner) => wilted ? '<g transform="rotate(38 ' + x + ' ' + y + ')">' + inner + '</g>' : inner;
  switch (stage) {
    case 'seed': return '<ellipse cx="' + BX + '" cy="82.5" rx="8.5" ry="6" transform="rotate(-18 ' + BX + ' 82.5)" fill="' + C.card + '" stroke="' + C.green + '" stroke-width="1.6"/><path d="M' + (BX-4) + ' 81 Q' + BX + ' 78 ' + (BX+4) + ' 79.5" stroke="' + C.bar + '" stroke-width="1.1" stroke-linecap="round" fill="none"/>';
    case 'sprout': return stem(68, 3) + head(BX, 68, leaf(BX, 68, -155, 13, 6, C.bar, false) + leaf(BX, 68, -25, 13, 6, C.bar, false));
    case 'sapling': return stem(50, -4) + leaf(BX-1, 74, -165, 17, 7) + leaf(BX-1, 64, -15, 17, 7) + head(BX, 50, leaf(BX, 51, -140, 12, 5, C.bar, false) + leaf(BX, 51, -40, 12, 5, C.bar, false));
    case 'budding': return stem(38, 4) + leaf(BX+1, 76, -168, 19, 8) + leaf(BX+1, 66, -12, 19, 8) + leaf(BX+1, 55, -150, 15, 6.5) + head(BX, 38, bud(BX, 35));
    default: return stem(36, -4) + leaf(BX-1, 76, -168, 19, 8) + leaf(BX-1, 67, -12, 19, 8) + leaf(BX-1, 56, -155, 15, 6.5) + leaf(BX-1, 48, -28, 13, 5.5) + head(BX, 36, flower(BX, 24));
  }
}
function plantSvg(stage, wilted) {
  return '<g transform="' + (wilted ? 'rotate(14 ' + BX + ' ' + BY + ')' : '') + '">' + growth(stage, wilted) + '</g>' +
    '<ellipse cx="' + BX + '" cy="91" rx="27" ry="7.5" fill="' + C.track + '"/><path d="M22 89.5 Q40 86 58 89.5" stroke="' + C.card + '" stroke-opacity="0.55" stroke-width="1.2" fill="none" stroke-linecap="round"/>';
}
`;

const APP_JS = String.raw`
const NS = 'http://www.w3.org/2000/svg';
const CELL = { w: 132, h: 150 }, GAP = { x: 12, y: 40 }, PLANT = 86;
const root = document.getElementById('app');
let data = null, selected = null, nextId = 1;
const pending = new Map();

function send(msg) { window.parent.postMessage(msg, '*'); }
function request(method, params) {
  const id = nextId++;
  send({ jsonrpc: '2.0', id, method, params });
  return new Promise((resolve) => pending.set(id, resolve));
}
function notify(method, params) { send({ jsonrpc: '2.0', method, params }); }

window.addEventListener('message', (event) => {
  if (event.source !== window.parent) return;
  const msg = event.data;
  if (!msg || msg.jsonrpc !== '2.0') return;
  if (msg.id !== undefined && !msg.method && pending.has(msg.id)) { pending.get(msg.id)(msg.result); pending.delete(msg.id); return; }
  if (msg.method === 'ui/notifications/tool-result') {
    const sc = msg.params && msg.params.structuredContent;
    if (sc && Array.isArray(sc.nodes)) { data = sc; selected = null; render(); }
  } else if (msg.method === 'ui/resource-teardown' && msg.id !== undefined) {
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  } else if (msg.id !== undefined && msg.method) {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } });
  }
});

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function svgEl(tag, attrs) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
}
function wrap(name, max) {
  const words = name.split(/\s+/).filter(Boolean), lines = [];
  let line = '';
  for (const w of words) { if (line && (line + ' ' + w).length > max) { lines.push(line); line = w; } else line = line ? line + ' ' + w : w; }
  if (line) lines.push(line);
  if (lines.length <= 2) return lines;
  const tail = lines.slice(1).join(' ');
  return [lines[0], tail.length > max ? tail.slice(0, max - 1).trimEnd() + '…' : tail];
}
function unlocks(i) { return data.nodes.map((n, j) => n.needs.includes(i) ? j : -1).filter((j) => j >= 0); }

function render() {
  root.textContent = '';
  if (!data) { root.appendChild(el('p', 'empty', 'Loading your garden…')); return report(); }
  const card = el('section', 'card');
  card.appendChild(el('p', 'eyebrow', 'Your garden'));
  card.appendChild(el('h1', '', data.course));

  const ready = el('div', 'ready');
  ready.appendChild(el('b', '', data.readiness + '%'));
  ready.appendChild(el('span', '', 'ready, aiming for ' + data.target + '%'));
  card.appendChild(ready);
  const track = el('div', 'track');
  const fill = el('i'); fill.style.width = Math.min(100, data.readiness) + '%'; track.appendChild(fill);
  const target = el('span', 'target'); target.style.left = data.target + '%'; track.appendChild(target);
  track.setAttribute('role', 'img');
  track.setAttribute('aria-label', data.readiness + ' percent ready out of a ' + data.target + ' percent target');
  card.appendChild(track);

  const chips = el('div', 'chips');
  const c = data.counts;
  if (c.due) chips.appendChild(el('span', 'chip chip--due', c.due + ' due for review'));
  chips.appendChild(el('span', 'chip', c.learned + ' of ' + c.total + ' learned'));
  chips.appendChild(el('span', 'chip', c.retained + ' in bloom'));
  chips.appendChild(el('span', 'chip', (c.total - c.started) + ' not started'));
  card.appendChild(chips);

  card.appendChild(garden());
  card.appendChild(selected === null ? legend() : panel(selected));
  root.appendChild(card);
  report();
}

function garden() {
  const box = el('div', 'garden');
  const pos = [];
  const widest = Math.max(1, ...data.rows.map((r) => r.length));
  const width = widest * (CELL.w + GAP.x);
  data.rows.forEach((row, r) => row.forEach((i, k) => {
    pos[i] = { x: width / 2 + (k - (row.length - 1) / 2) * (CELL.w + GAP.x), y: r * (CELL.h + GAP.y) + CELL.h / 2 };
  }));
  const height = data.rows.length * (CELL.h + GAP.y) - GAP.y;
  const svg = svgEl('svg', { class: 'map', viewBox: '0 0 ' + width + ' ' + height, width: width, height: height, role: 'group', 'aria-label': 'Concept map. Plants higher up are learned first.' });
  const near = selected === null ? null : new Set([selected, ...data.nodes[selected].needs, ...unlocks(selected)]);

  data.nodes.forEach((n, i) => n.needs.forEach((d) => {
    const a = pos[d], b = pos[i];
    if (!a || !b) return;
    const y1 = a.y + CELL.h / 2 + 2, y2 = b.y - CELL.h / 2 + 6, my = (y1 + y2) / 2;
    const cls = selected === i ? 'edge edge--needs' : selected === d ? 'edge edge--unlocks' : 'edge';
    const tone = selected === i ? ['#4E8A5E', 3] : selected === d ? ['#E8A33D', 3] : ['#DCCBB2', 2];
    svg.appendChild(svgEl('path', { class: cls, fill: 'none', stroke: tone[0], 'stroke-width': tone[1], d: 'M' + a.x + ' ' + y1 + ' C' + a.x + ' ' + my + ' ' + b.x + ' ' + my + ' ' + b.x + ' ' + y2 }));
  }));

  data.nodes.forEach((n, i) => {
    const p = pos[i];
    if (!p) return;
    const g = svgEl('g', { class: 'cell' + (selected === i ? ' cell--on' : '') + (near && !near.has(i) ? ' cell--dim' : ''), transform: 'translate(' + p.x + ' ' + p.y + ')', tabindex: '0', role: 'button', 'aria-label': n.concept + ', ' + n.status + (n.due ? ', due for review' : '') });
    g.appendChild(svgEl('rect', { class: 'halo', fill: 'none', stroke: 'none', x: -CELL.w / 2, y: -CELL.h / 2, width: CELL.w, height: CELL.h, rx: 18 }));
    const plant = svgEl('svg', { x: -PLANT / 2, y: -CELL.h / 2 + 4, width: PLANT, height: PLANT * 98 / 80, viewBox: '0 2 80 98' });
    plant.innerHTML = plantSvg(n.stage, n.due);
    g.appendChild(plant);
    if (n.due) g.appendChild(svgEl('circle', { class: 'badge', fill: '#B0584C', cx: PLANT / 2 - 6, cy: -CELL.h / 2 + 16, r: 6 }));
    wrap(n.concept, 15).forEach((line, li) => {
      const t = svgEl('text', { class: 'name', fill: '#0B6122', 'font-size': 16, 'text-anchor': 'middle', 'font-family': 'Georgia, serif', x: 0, y: -CELL.h / 2 + PLANT * 98 / 80 + 18 + li * 18 });
      t.textContent = line;
      g.appendChild(t);
    });
    const pick = () => { selected = selected === i ? null : i; render(); };
    g.addEventListener('click', pick);
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } if (e.key === 'Escape') { selected = null; render(); } });
    svg.appendChild(g);
  });
  box.appendChild(svg);
  return box;
}

function panel(i) {
  const n = data.nodes[i];
  const p = el('div', 'panel');
  p.setAttribute('aria-live', 'polite');
  p.appendChild(el('p', 'eyebrow', n.due ? 'Due for review' : n.status));
  p.appendChild(el('h2', '', n.concept));
  p.appendChild(el('p', '', n.summary));
  const list = (label, ids, none) => {
    p.appendChild(el('p', 'label', label));
    const row = el('div', 'chips');
    if (!ids.length) row.appendChild(el('span', 'empty', none));
    ids.forEach((j) => { const b = el('button', 'chip', data.nodes[j].concept); b.addEventListener('click', () => { selected = j; render(); }); row.appendChild(b); });
    p.appendChild(row);
  };
  list('Builds on', n.needs, 'Nothing: a good place to start');
  list('Unlocks', unlocks(i), 'Nothing further');
  return p;
}

function legend() {
  const box = el('div');
  const l = el('div', 'legend');
  [['seed', 'not started'], ['sprout', "didn't know it"], ['sapling', 'shaky'], ['budding', 'learned once'], ['flowering', 'retained']].forEach(([stage, text]) => {
    const s = el('span');
    const icon = svgEl('svg', { width: 22, height: 27, viewBox: '0 2 80 98', 'aria-hidden': 'true' });
    icon.innerHTML = plantSvg(stage, false);
    s.appendChild(icon);
    s.appendChild(document.createTextNode(text));
    l.appendChild(s);
  });
  box.appendChild(l);
  box.appendChild(el('p', 'hint', 'Tap a plant to see what it builds on and unlocks. A drooping plant is due for review.'));
  return box;
}

let lastHeight = 0;
function report() {
  requestAnimationFrame(() => {
    const height = Math.ceil(document.documentElement.scrollHeight);
    if (height !== lastHeight) { lastHeight = height; notify('ui/notifications/size-changed', { width: Math.ceil(document.documentElement.scrollWidth), height }); }
  });
}

render();
request('ui/initialize', { appInfo: { name: 'sprout-learn-map', version: '0.1.0' }, appCapabilities: {}, protocolVersion: '2026-01-26' })
  .then(() => notify('ui/notifications/initialized', {}));
`;

export const MAP_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sprout map</title><style>${CSS}</style></head>
<body><main id="app"></main>
<script>${PLANT_JS}${APP_JS}</script>
</body></html>`;
