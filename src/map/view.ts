/**
 * The map card: one self-contained HTML page that claude.ai shows in a
 * sandboxed frame when show_map or save_course runs (an MCP App). It talks to
 * the chat app over postMessage, gets the tool's result, and draws the course
 * as a garden: one plant per concept, seeds growing into flowers.
 *
 * Built for a phone first. Foundations sit at the bottom and harder concepts
 * grow upward, so the garden opens scrolled to the bottom and the student
 * moves up as they learn. Rows wrap instead of scrolling sideways, and lines
 * are drawn after layout from where each plant actually landed.
 *
 * No external scripts, fonts or requests, so it needs no CSP exceptions. All
 * text from the course goes in through textContent, never as HTML.
 */

export const MAP_URI = 'ui://sprout-learn/map.html';

const CSS = String.raw`
:root {
  --card: #f4eadf; --paper: #fbf6ef; --green: #0b6122; --muted: #4e8a5e; --bar: #4e8a5e;
  --track: #dccbb2; --ink: #1f2a20; --wilt: #b0584c; --bloom: #e8a33d; --focus: #1f6fb2;
  --serif: 'Instrument Serif', Georgia, 'Times New Roman', serif;
  --sans: system-ui, -apple-system, 'Segoe UI', sans-serif;
}
* { box-sizing: border-box; }
html, body { margin: 0; background: transparent; }
body { font-family: var(--sans); color: var(--ink); font-size: 15px; line-height: 1.35; }
.card { background: var(--card); border-radius: 16px; padding: 16px; }
h1 { margin: 0; font-family: var(--serif); font-weight: 400; color: var(--green); font-size: 26px; line-height: 1.15; }
.ready { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 10px; margin-top: 8px; color: var(--green); }
.ready b { font-family: var(--serif); font-weight: 400; font-size: 32px; line-height: 1; }
.due { color: var(--wilt); font-weight: 600; }
.track { position: relative; height: 8px; border-radius: 4px; background: var(--track); margin: 8px 0 2px; }
.track i { position: absolute; inset: 0 auto 0 0; background: var(--bar); border-radius: 4px; }
.track .goal { position: absolute; top: -3px; bottom: -3px; width: 2px; background: var(--green); }
.goal-label { text-align: right; color: var(--muted); font-size: 13px; }
.sub { margin: 6px 0 0; color: var(--muted); }
.legend { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 2px 8px; margin: 12px 0 0; padding: 0; list-style: none; font-size: 13px; color: var(--ink); }
.legend li { display: inline-flex; align-items: flex-end; gap: 2px; white-space: nowrap; }
.legend svg { width: 24px; height: 29px; flex: none; }
.legend .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--wilt); margin: 0 4px 0 6px; }
.garden { position: relative; margin: 12px -16px 0; max-height: 420px; overflow-y: auto; overscroll-behavior: contain; background: var(--paper); }
.card--preview .garden { max-height: 260px; }
.field { position: relative; padding: 16px 8px 0; }
.lines { position: absolute; inset: 0; pointer-events: none; overflow: visible; }
.edge { fill: none; stroke: var(--track); stroke-width: 2; }
.edge--needs { stroke: var(--bar); stroke-width: 3; }
.edge--unlocks { stroke: var(--bloom); stroke-width: 3; }
.row { display: flex; flex-wrap: wrap; justify-content: center; gap: 22px 6px; margin-bottom: 22px; }
.tile { position: relative; width: 88px; padding: 4px 1px 6px; border: 0; border-radius: 12px; background: var(--paper);
  font: inherit; font-size: 13px; line-height: 1.2; color: var(--green); text-align: center; cursor: pointer; }
.tile svg { display: block; width: 44px; height: 52px; margin: 0 auto 2px; }
.tile .name { hyphens: auto; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; min-height: 2.4em; }
.tile:focus-visible, .tile--on { outline: 2.5px solid var(--focus); outline-offset: -1px; }
.tile--dim { opacity: 0.35; }
.tile .dot { position: absolute; top: 4px; right: 18px; width: 9px; height: 9px; border-radius: 50%; background: var(--wilt); }
.ground { height: 10px; background: var(--track); }
.hint { margin: 10px 0 0; color: var(--muted); font-size: 13px; }
.panel { margin-top: 12px; }
.panel:empty { display: none; }
.panel .state { margin: 0; color: var(--muted); font-size: 13px; }
.panel .state.due { color: var(--wilt); }
.panel h2 { margin: 2px 0 4px; font-family: var(--serif); font-weight: 400; color: var(--green); font-size: 22px; line-height: 1.2; }
.panel p { margin: 0 0 8px; }
.panel h3 { margin: 10px 0 4px; font-size: 13px; font-weight: 600; color: var(--muted); }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { font: inherit; font-size: 14px; border: 1px solid var(--track); background: var(--paper); color: var(--green); border-radius: 999px; padding: 3px 10px; cursor: pointer; }
.empty { color: var(--muted); }
`;

/**
 * Plant drawings, simplified from the first Sprout so each stage reads at
 * 40px on a phone: seed, two leaves, a small plant, a bud, a flower. Drawn in
 * a 40 x 48 box with the soil at the bottom.
 */
const PLANT_JS = String.raw`
const PLANT_BOX = '0 0 40 48';
const P = { green: '#0B6122', light: '#4E8A5E', soil: '#DCCBB2', seed: '#B98B5A', bud: '#F2C27A', petal: '#E8A33D', eye: '#7A4A12' };
function leafAt(x, y, dir, size, fill) {
  const cx = x + dir * size * 0.85, cy = y - size * 0.35;
  return '<ellipse cx="' + cx + '" cy="' + cy + '" rx="' + size + '" ry="' + (size * 0.48) + '" transform="rotate(' + (dir * -30) + ' ' + cx + ' ' + cy + ')" fill="' + (fill || P.green) + '"/>';
}
function stemTo(top) { return '<path d="M20 44 L20 ' + top + '" stroke="' + P.green + '" stroke-width="2.4" stroke-linecap="round"/>'; }
function plantSvg(stage) {
  let s = '<ellipse cx="20" cy="44.5" rx="15" ry="3.5" fill="' + P.soil + '"/>';
  switch (stage) {
    case 'seed': return s + '<ellipse cx="20" cy="41" rx="5" ry="3.6" fill="' + P.seed + '"/>';
    case 'sprout': return s + stemTo(34) + leafAt(20, 35, -1, 5.5, P.light) + leafAt(20, 35, 1, 5.5, P.light);
    case 'sapling': return s + stemTo(24) + leafAt(20, 37, -1, 7) + leafAt(20, 31, 1, 7) + leafAt(20, 25, -1, 5, P.light) + leafAt(20, 25, 1, 5, P.light);
    case 'budding': return s + stemTo(18) + leafAt(20, 37, -1, 7) + leafAt(20, 31, 1, 7) + leafAt(20, 25, -1, 6) +
      '<path d="M20 7 C25 11 25 17 20 19 C15 17 15 11 20 7Z" fill="' + P.bud + '" stroke="' + P.green + '" stroke-width="1.2"/>';
    default:
      s += stemTo(18) + leafAt(20, 37, -1, 7) + leafAt(20, 31, 1, 7) + leafAt(20, 25, -1, 6);
      for (let i = 0; i < 5; i++) {
        const t = (i * 72 - 90) * Math.PI / 180;
        s += '<circle cx="' + (20 + Math.cos(t) * 5.2).toFixed(1) + '" cy="' + (12 + Math.sin(t) * 5.2).toFixed(1) + '" r="4.2" fill="' + P.petal + '"/>';
      }
      return s + '<circle cx="20" cy="12" r="3" fill="' + P.eye + '"/>';
  }
}
`;

const APP_JS = String.raw`
const NS = 'http://www.w3.org/2000/svg';
const STAGES = [['seed', 'Not started'], ['sprout', 'Just started'], ['sapling', 'Getting there'], ['budding', 'Learned'], ['flowering', 'Remembered']];
const root = document.getElementById('app');
let data = null, selected = null, nextId = 1, parts = null, observer = null;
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
function icon(stage) {
  const s = svgEl('svg', { viewBox: PLANT_BOX, 'aria-hidden': 'true' });
  s.innerHTML = plantSvg(stage);
  return s;
}
function unlocks(i) { return data.nodes.map((n, j) => n.needs.includes(i) ? j : -1).filter((j) => j >= 0); }
function word(n) { return n.due ? 'Due for review' : n.status; }

function render() {
  root.textContent = '';
  parts = null;
  if (observer) { observer.disconnect(); observer = null; }
  if (!data) { root.appendChild(el('p', 'empty', 'Loading your map…')); return report(); }
  const card = el('section', 'card' + (data.preview ? ' card--preview' : ''));
  card.appendChild(el('h1', '', data.course));
  if (data.preview) {
    const n = data.counts.total;
    card.appendChild(el('p', 'sub', n + (n === 1 ? ' concept' : ' concepts') + '. You start at the bottom and grow up from there.'));
  } else {
    card.appendChild(header());
    card.appendChild(legend());
  }
  const g = garden();
  card.appendChild(g.box);
  card.appendChild(el('p', 'hint', 'Start at the bottom and work up. Tap a plant to see what it needs.'));
  const panel = el('div', 'panel');
  panel.setAttribute('aria-live', 'polite');
  card.appendChild(panel);
  root.appendChild(card);
  parts = { box: g.box, field: g.field, lines: g.lines, tiles: g.tiles, panel };
  drawLines();
  // Open on the foundations: once laid out, scroll the garden to its ground.
  requestAnimationFrame(() => { drawLines(); g.box.scrollTop = g.box.scrollHeight; report(); });
  if (typeof ResizeObserver === 'function') { observer = new ResizeObserver(() => drawLines()); observer.observe(g.field); }
  report();
}

function header() {
  const box = el('div');
  const ready = el('div', 'ready');
  ready.appendChild(el('b', '', data.readiness + '%'));
  ready.appendChild(el('span', '', 'ready'));
  if (data.counts.due) ready.appendChild(el('span', 'due', data.counts.due + ' due for review'));
  box.appendChild(ready);
  const track = el('div', 'track');
  const fill = el('i'); fill.style.width = Math.min(100, data.readiness) + '%'; track.appendChild(fill);
  const goal = el('span', 'goal'); goal.style.left = data.target + '%'; track.appendChild(goal);
  track.setAttribute('role', 'img');
  track.setAttribute('aria-label', data.readiness + ' percent ready, goal ' + data.target + ' percent');
  box.appendChild(track);
  box.appendChild(el('div', 'goal-label', 'Goal ' + data.target + '%'));
  return box;
}

function legend() {
  const list = el('ul', 'legend');
  list.setAttribute('aria-label', 'What each plant means');
  STAGES.forEach(([stage, text]) => {
    const li = el('li');
    li.appendChild(icon(stage));
    li.appendChild(document.createTextNode(text));
    list.appendChild(li);
  });
  if (data.counts.due) {
    const li = el('li');
    li.appendChild(el('span', 'dot'));
    li.appendChild(document.createTextNode('Due for review'));
    list.appendChild(li);
  }
  return list;
}

function garden() {
  const box = el('div', 'garden');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Course map. The concepts at the bottom come first.');
  const field = el('div', 'field');
  const lines = svgEl('svg', { class: 'lines', 'aria-hidden': 'true' });
  field.appendChild(lines);
  const tiles = [];
  // Hardest row first in the page, so the foundations end up at the bottom by the ground.
  data.rows.slice().reverse().forEach((row) => {
    const r = el('div', 'row');
    row.forEach((i) => {
      const n = data.nodes[i];
      const t = el('button', 'tile');
      t.type = 'button';
      t.setAttribute('aria-label', n.concept + ', ' + word(n));
      t.setAttribute('aria-pressed', 'false');
      t.appendChild(icon(n.stage));
      t.appendChild(el('span', 'name', n.concept));
      if (n.due) t.appendChild(el('span', 'dot'));
      t.addEventListener('click', () => select(selected === i ? null : i));
      t.addEventListener('keydown', (e) => { if (e.key === 'Escape') select(null); });
      tiles[i] = t;
      r.appendChild(t);
    });
    field.appendChild(r);
  });
  field.appendChild(el('div', 'ground'));
  box.appendChild(field);
  return { box, field, lines, tiles };
}

function drawLines() {
  if (!parts) return;
  const { field, lines, tiles } = parts;
  lines.textContent = '';
  lines.setAttribute('width', field.scrollWidth);
  lines.setAttribute('height', field.scrollHeight);
  const at = (t) => ({ x: t.offsetLeft + t.offsetWidth / 2, top: t.offsetTop, bottom: t.offsetTop + t.offsetHeight });
  data.nodes.forEach((n, i) => n.needs.forEach((d) => {
    const up = tiles[i], down = tiles[d];
    if (!up || !down) return;
    const a = at(down), b = at(up);
    const y1 = a.top + 2, y2 = b.bottom - 2, my = (y1 + y2) / 2;
    const cls = selected === i ? 'edge edge--needs' : selected === d ? 'edge edge--unlocks' : 'edge';
    lines.appendChild(svgEl('path', { class: cls, d: 'M' + a.x + ' ' + y1 + ' C' + a.x + ' ' + my + ' ' + b.x + ' ' + my + ' ' + b.x + ' ' + y2 }));
  }));
}

function select(i) {
  selected = i;
  const near = i === null ? null : new Set([i, ...data.nodes[i].needs, ...unlocks(i)]);
  parts.tiles.forEach((t, j) => {
    if (!t) return;
    t.classList.toggle('tile--on', j === i);
    t.classList.toggle('tile--dim', near !== null && !near.has(j));
    t.setAttribute('aria-pressed', String(j === i));
  });
  drawLines();
  fillPanel();
  report();
}

function fillPanel() {
  const p = parts.panel;
  p.textContent = '';
  if (selected === null) return;
  const n = data.nodes[selected];
  p.appendChild(el('p', 'state' + (n.due ? ' due' : ''), word(n)));
  p.appendChild(el('h2', '', n.concept));
  p.appendChild(el('p', '', n.summary));
  const list = (label, ids) => {
    if (!ids.length) return;
    p.appendChild(el('h3', '', label));
    const row = el('div', 'chips');
    ids.forEach((j) => {
      const b = el('button', 'chip', data.nodes[j].concept);
      b.type = 'button';
      b.addEventListener('click', () => {
        select(j);
        if (parts.tiles[j].scrollIntoView) parts.tiles[j].scrollIntoView({ block: 'nearest' });
      });
      row.appendChild(b);
    });
    p.appendChild(row);
  };
  list('Needs first', n.needs);
  list('Unlocks', unlocks(selected));
}

let lastHeight = 0;
function report() {
  requestAnimationFrame(() => {
    const height = Math.ceil(document.documentElement.scrollHeight);
    if (height !== lastHeight) { lastHeight = height; notify('ui/notifications/size-changed', { width: Math.ceil(document.documentElement.scrollWidth), height }); }
  });
}

render();
request('ui/initialize', { appInfo: { name: 'sprout-learn-map', version: '0.2.0' }, appCapabilities: {}, protocolVersion: '2026-01-26' })
  .then(() => notify('ui/notifications/initialized', {}));
`;

export const MAP_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sprout map</title><style>${CSS}</style></head>
<body><main id="app"></main>
<script>${PLANT_JS}${APP_JS}</script>
</body></html>`;
