import { type NodeState, isCold, reviewDue } from '../state/rules';
import type { NodeRow } from '../state/store';

/** How much each state counts toward readiness, from the BSCI151 map. */
export const READINESS_CREDIT: Record<NodeState, number> = { 0: 0.15, 1: 0.15, 2: 0.5, 3: 0.8, 4: 0.85, 5: 1 };
export const READINESS_TARGET = 90;

export type Stage = 'seed' | 'sprout' | 'sapling' | 'budding' | 'flowering';

/** Plant stage per state, so the garden reads like the old Sprout: seeds grow into flowers. */
export const STAGE_FOR_STATE: Record<NodeState, Stage> = {
  0: 'seed',
  1: 'sprout',
  2: 'sapling',
  3: 'sapling',
  4: 'budding',
  5: 'flowering',
};

/** One word per plant stage, used in the legend and when a plant is tapped. */
export const STAGE_WORDS: Record<NodeState, string> = {
  0: 'Not started',
  1: 'Just started',
  2: 'Getting there',
  3: 'Getting there',
  4: 'Learned',
  5: 'Remembered',
};

/** Readiness: the weighted share of credit across the course, as a whole percent. */
export function readiness(nodes: Pick<NodeRow, 'weight' | 'state'>[]): number {
  const total = nodes.reduce((sum, n) => sum + n.weight, 0);
  if (total === 0) return 0;
  const earned = nodes.reduce((sum, n) => sum + n.weight * READINESS_CREDIT[n.state], 0);
  return Math.round((earned / total) * 100);
}

/** Depth 0 has no prerequisites; otherwise 1 + the deepest prerequisite. Cycles can't happen (save_course refuses them). */
export function depths(nodes: Pick<NodeRow, 'id' | 'dependsOn'>[]): Map<string, number> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const depth = new Map<string, number>();
  const visit = (id: string, guard: Set<string>): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (guard.has(id)) return 0;
    guard.add(id);
    let d = 0;
    for (const dep of byId.get(id)?.dependsOn ?? []) if (byId.has(dep)) d = Math.max(d, visit(dep, guard) + 1);
    depth.set(id, d);
    return d;
  };
  for (const n of nodes) visit(n.id, new Set());
  return depth;
}

/**
 * Rows of node indexes by depth, foundations first. The card draws row 0 at
 * the bottom, so a student starts at the ground and works up. Within a row,
 * nodes sit near the average position of their prerequisites so the
 * connecting lines stay short.
 */
export function rows(nodes: Pick<NodeRow, 'id' | 'dependsOn'>[]): number[][] {
  const depth = depths(nodes);
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const out: number[][] = [];
  nodes.forEach((n, i) => (out[depth.get(n.id) ?? 0] ??= []).push(i));
  const compact = out.filter((r) => r && r.length > 0);
  const x = new Map<number, number>();
  compact.forEach((row, r) => {
    if (r > 0) {
      const score = (i: number) => {
        const xs = nodes[i]!.dependsOn.map((d) => x.get(index.get(d)!)).filter((v): v is number => v !== undefined);
        return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0.5;
      };
      const s = new Map(row.map((i) => [i, score(i)]));
      row.sort((a, b) => s.get(a)! - s.get(b)! || a - b);
    }
    row.forEach((i, j) => x.set(i, (j + 0.5) / row.length));
  });
  return compact;
}

export interface MapNode {
  concept: string;
  summary: string;
  weight: number;
  stage: Stage;
  status: string;
  due: boolean;
  /** Indexes into nodes. */
  needs: number[];
}

export interface MapData {
  course: string;
  /** Set when the card follows save_course: a small first look at the course, before any studying. */
  preview?: boolean;
  readiness: number;
  target: number;
  counts: { total: number; started: number; learned: number; retained: number; due: number };
  rows: number[][];
  nodes: MapNode[];
}

/** Everything the map card draws. No ids or times, so nothing private leaks into the chat. */
export function buildMap(course: string, nodes: NodeRow[], now: Date, options: { preview?: boolean } = {}): MapData {
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const mapNodes: MapNode[] = nodes.map((n) => ({
    concept: n.concept,
    summary: n.summary,
    weight: n.weight,
    stage: STAGE_FOR_STATE[n.state],
    status: STAGE_WORDS[n.state],
    due: (n.state === 4 && isCold(n, '', now)) || reviewDue(n, now),
    needs: n.dependsOn.map((d) => index.get(d)).filter((i): i is number => i !== undefined),
  }));
  return {
    course,
    ...(options.preview ? { preview: true } : {}),
    readiness: readiness(nodes),
    target: READINESS_TARGET,
    counts: {
      total: nodes.length,
      started: nodes.filter((n) => n.state > 0).length,
      learned: nodes.filter((n) => n.state >= 4).length,
      retained: nodes.filter((n) => n.state === 5).length,
      due: mapNodes.filter((n) => n.due).length,
    },
    rows: rows(nodes),
    nodes: mapNodes,
  };
}

/** The plain-text version, for Claude and for apps that can't show the card. */
export function mapSummary(map: MapData): string {
  const c = map.counts;
  const lines = [
    `${map.course}: ${map.readiness}% ready (target ${map.target}%).`,
    `${c.learned} of ${c.total} concepts learned, ${c.retained} retained, ${c.started} started.`,
  ];
  if (c.due > 0) lines.push(`${c.due} due for recall or review.`);
  const weakest = map.nodes
    .map((n, i) => ({ n, i }))
    .filter(({ n }) => n.stage !== 'budding' && n.stage !== 'flowering' && n.weight >= 2)
    .sort((a, b) => b.n.weight - a.n.weight || a.i - b.i)
    .slice(0, 3)
    .map(({ n }) => n.concept);
  if (weakest.length) lines.push(`Most important still to learn: ${weakest.join(', ')}.`);
  return lines.join(' ');
}
