import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import { type MapData, READINESS_TARGET, buildMap, readiness, rows } from '../src/map/data';
import { MAP_HTML, MAP_URI } from '../src/map/view';
import { freshDb, makeStudent } from './helpers/db';
import { connectClient, sampleNodes } from './helpers/mcp';

describe('readiness', () => {
  it('is the weighted share of credit per state', () => {
    expect(readiness([{ weight: 3, state: 5 }, { weight: 1, state: 0 }])).toBe(Math.round(((3 * 1 + 1 * 0.15) / 4) * 100));
    expect(readiness([{ weight: 2, state: 5 }])).toBe(100);
    expect(readiness([])).toBe(0);
    expect(READINESS_TARGET).toBe(90);
  });
});

describe('garden rows', () => {
  it('orders rows foundations first (the card draws row 0 at the bottom)', () => {
    const r = rows([
      { id: 'a', dependsOn: [] },
      { id: 'b', dependsOn: ['a'] },
      { id: 'c', dependsOn: ['a', 'b'] },
      { id: 'd', dependsOn: [] },
    ]);
    expect(r).toEqual([[0, 3], [1], [2]]);
  });
});

describe('show_map', () => {
  async function setup() {
    const { db } = await freshDb();
    const studentId = await makeStudent(db);
    let now = new Date('2027-01-10T15:00:00Z');
    const { client, call } = await connectClient(db, studentId, () => now);
    await call('save_course', { course: 'Bio', nodes: sampleNodes() });
    return { client, call, advance: (ms: number) => (now = new Date(now.getTime() + ms)) };
  }

  it('declares the map card and serves it as an MCP App page', async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'show_map')!;
    expect(tool._meta).toMatchObject({ ui: { resourceUri: MAP_URI }, 'ui/resourceUri': MAP_URI });
    const res = await client.readResource({ uri: MAP_URI });
    expect(res.contents[0]).toMatchObject({ uri: MAP_URI, mimeType: 'text/html;profile=mcp-app' });
    expect((res.contents[0] as { text: string }).text).toBe(MAP_HTML);
  });

  it('returns the garden as data plus a text summary, with no ids or times', async () => {
    const { call, advance } = await setup();
    await call('start_session', { course: 'Bio' });
    await call('record_results', {
      course: 'Bio',
      results: [
        { id: 'diffusion', checks: [{ points_hit: 2, points_total: 2 }] },
        { id: 'osmosis', checks: [{ points_hit: 1, points_total: 2 }] },
      ],
    });
    advance(3 * 3_600_000);
    const client = await call('show_map', { course: 'bio' });
    expect(client.isError).toBe(false);
    expect(client.text).toMatch(/^Bio: \d+% ready \(target 90%\)\. 1 of 3 concepts learned/);
    expect(client.text).toMatch(/1 due for recall or review/);
  });

  it('shows the map as a preview when a course is saved', async () => {
    const { db } = await freshDb();
    const studentId = await makeStudent(db);
    const { client } = await connectClient(db, studentId, () => new Date('2027-01-10T15:00:00Z'));
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === 'save_course')!._meta).toMatchObject({ ui: { resourceUri: MAP_URI } });
    const res = (await client.callTool({ name: 'save_course', arguments: { course: 'Bio', nodes: sampleNodes() } })) as unknown as {
      content: { text: string }[];
      structuredContent: MapData;
    };
    expect(JSON.parse(res.content[0]!.text)).toMatchObject({ course: 'Bio', created: true });
    expect(res.structuredContent.preview).toBe(true);
    expect(res.structuredContent.nodes.map((n) => n.stage)).toEqual(['seed', 'seed', 'seed']);
    expect(res.structuredContent.rows[0]).toEqual([0]);
  });

  it('leaves out concepts that were archived from the bank', async () => {
    const { client, call } = await setup();
    await call('save_course', { course: 'Bio', nodes: sampleNodes().slice(0, 2) });
    const res = (await client.callTool({ name: 'show_map', arguments: { course: 'Bio' } })) as unknown as {
      content: { text: string }[];
      structuredContent: { nodes: { concept: string }[] };
    };
    expect(res.content[0]!.text).toMatch(/of 2 concepts/);
    expect(res.structuredContent.nodes.map((n) => n.concept)).toEqual(['Diffusion', 'Osmosis']);
  });

  it('builds the payload from progress', async () => {
    const map = buildMap(
      'Bio',
      [
        { id: 'a', key: 'diffusion', concept: 'Diffusion', summary: 's', weight: 2, state: 4, dependsOn: [], learnedAt: new Date(0), learnedSessionId: 'x' },
        { id: 'b', key: 'osmosis', concept: 'Osmosis', summary: 's', weight: 3, state: 0, dependsOn: ['a'], learnedAt: null, learnedSessionId: null },
      ].map((n, position) => ({
        ...n,
        position,
        checks: [],
        hardPart: null,
        note: null,
        firstTaughtAt: null,
        lastTouchedAt: null,
        reviewStep: null,
        nextReviewAt: null,
      })) as never,
      new Date(3 * 3_600_000),
    );
    expect(map.nodes.map((n) => [n.concept, n.stage, n.due, n.needs])).toEqual([
      ['Diffusion', 'budding', true, []],
      ['Osmosis', 'seed', false, [0]],
    ]);
    expect(map.counts).toEqual({ total: 2, started: 1, learned: 1, retained: 0, due: 1 });
    expect(JSON.stringify(map)).not.toMatch(/"id"|T\d\d:\d\d/);
  });
});

describe('map card page', () => {
  const sample: MapData = {
    course: 'BSCI <b>151</b>',
    readiness: 42,
    target: 90,
    counts: { total: 3, started: 2, learned: 1, retained: 0, due: 1 },
    rows: [[0], [1], [2]],
    nodes: [
      { concept: 'Diffusion', summary: 'Down the gradient.', weight: 2, stage: 'budding', status: 'Learned once', due: true, needs: [] },
      { concept: 'Osmosis <img src=x onerror=alert(1)>', summary: 'Water.', weight: 3, stage: 'sapling', status: 'Still shaky', due: false, needs: [0] },
      { concept: 'Tonicity', summary: 'Hypo and hyper.', weight: 3, stage: 'seed', status: 'Not started', due: false, needs: [1] },
    ],
  };

  function open() {
    const dom = new JSDOM(MAP_HTML, { runScripts: 'dangerously', pretendToBeVisual: true });
    const win = dom.window;
    const sent: any[] = [];
    // jsdom's postMessage leaves event.source empty, and the page only listens to its parent, so send as the parent.
    const fromHost = (data: unknown) => setTimeout(() => win.dispatchEvent(new win.MessageEvent('message', { data, source: win as never })), 0);
    // The page talks to window.parent; in a top-level jsdom window that's itself.
    win.addEventListener('message', (e) => {
      if (e.data?.method === 'ui/initialize') {
        sent.push(e.data);
        fromHost({ jsonrpc: '2.0', id: e.data.id, result: { protocolVersion: '2026-01-26', hostInfo: { name: 'test', version: '1' }, hostCapabilities: {}, hostContext: {} } });
      } else if (e.data?.method) sent.push(e.data);
    });
    return { win, doc: win.document, sent, fromHost };
  }
  const tick = () => new Promise((r) => setTimeout(r, 20));

  it('says hello to the host and draws the garden from the tool result', async () => {
    const { doc, sent, fromHost } = open();
    // The handshake takes two round trips, which a busy machine may not finish in one tick.
    await vi.waitFor(() => expect(sent.map((m) => m.method)).toEqual(expect.arrayContaining(['ui/initialize', 'ui/notifications/initialized'])));
    expect(doc.body.textContent).toMatch(/Loading your map/);

    fromHost({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { content: [], structuredContent: sample } });
    await tick();
    expect(doc.querySelector('h1')!.textContent).toBe('BSCI <b>151</b>');
    expect(doc.querySelector('h1 b')).toBeNull();
    expect(doc.querySelector('img')).toBeNull();
    expect(doc.querySelectorAll('.tile')).toHaveLength(3);
    expect(doc.querySelectorAll('.tile .dot')).toHaveLength(1);
    expect(doc.querySelectorAll('.edge')).toHaveLength(2);
    // Foundations last in the page, so they sit at the bottom by the ground.
    expect([...doc.querySelectorAll('.tile .name')].map((n) => n.textContent)).toEqual(['Tonicity', 'Osmosis <img src=x onerror=alert(1)>', 'Diffusion']);
    expect(doc.querySelector('.ground')).not.toBeNull();
    expect([...doc.querySelectorAll('.legend li')].map((li) => li.textContent)).toEqual(['Not started', 'Just started', 'Getting there', 'Learned', 'Remembered', 'Due for review']);
    expect(doc.body.textContent).toMatch(/42%/);
    expect(doc.body.textContent).toMatch(/1 due for review/);
  });

  it('draws a small first look, with no readiness or legend, after save_course', async () => {
    const { doc, fromHost } = open();
    await tick();
    fromHost({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { content: [], structuredContent: { ...sample, preview: true } } });
    await tick();
    expect(doc.querySelector('.card--preview')).not.toBeNull();
    expect(doc.querySelector('.legend')).toBeNull();
    expect(doc.querySelector('.track')).toBeNull();
    expect(doc.body.textContent).toMatch(/3 concepts\. You start at the bottom/);
    expect(doc.querySelectorAll('.tile')).toHaveLength(3);
  });

  it('shows what a plant builds on and unlocks when tapped', async () => {
    const { win, doc, fromHost } = open();
    await tick();
    fromHost({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { content: [], structuredContent: sample } });
    await tick();
    doc.querySelectorAll('.tile')[1]!.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    const panel = doc.querySelector('.panel')!;
    expect([...panel.querySelectorAll('h3')].map((h) => h.textContent)).toEqual(['Needs first', 'Unlocks']);
    expect(panel.querySelector('h2')!.textContent).toBe('Osmosis <img src=x onerror=alert(1)>');
    const chips = [...panel.querySelectorAll('button.chip')].map((b) => b.textContent);
    expect(chips).toEqual(['Diffusion', 'Tonicity']);
    expect(doc.querySelectorAll('.tile--dim')).toHaveLength(0);
    expect(doc.querySelector('.tile--on .name')!.textContent).toBe('Osmosis <img src=x onerror=alert(1)>');
  });
});
