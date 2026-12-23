import { z } from 'zod';

/**
 * The node bank: a course as a list of concepts. Claude compiles it from the
 * student's syllabus or slides and sends it to save_course. Each node is:
 *
 *   concept     short name, unique within the course (case-insensitive)
 *   summary     one or two sentences on what the student must know
 *   checks      2 or 3 check questions, each with an answer key listing the
 *               points a full-credit answer makes (all = pass, half = partial)
 *   weight      1 to 3, how much it matters on the exam (3 = most)
 *   depends_on  names of other concepts in this course it builds on
 *
 * Validation is strict: unknown fields, missing fields, duplicate names,
 * dependencies on concepts that aren't in the bank, and dependency cycles
 * are all rejected, with every problem listed so Claude can fix them in one go.
 */

export const LIMITS = {
  nodes: 400,
  conceptLength: 120,
  summaryLength: 600,
  questionLength: 1000,
  answerKeyLength: 400,
  pointsPerCheck: 6,
  dependencies: 15,
  courseNameLength: 120,
} as const;

export const checkSchema = z
  .object({
    question: z.string().trim().min(1).max(LIMITS.questionLength).describe('A check question the student answers'),
    answer_key: z
      .array(z.string().trim().min(1).max(LIMITS.answerKeyLength))
      .min(1)
      .max(LIMITS.pointsPerCheck)
      .describe('The points a full-credit answer must make, one per item. Grading counts how many the answer hit.'),
  })
  .strict();

export const nodeSchema = z
  .object({
    concept: z.string().trim().min(1).max(LIMITS.conceptLength).describe('Concept name, unique in this course'),
    summary: z.string().trim().min(1).max(LIMITS.summaryLength).describe('What the student must know, in a sentence or two'),
    checks: z.array(checkSchema).min(2).max(3).describe('2 or 3 check questions with answer keys'),
    weight: z.number().int().min(1).max(3).describe('Exam importance: 1 low, 2 medium, 3 high'),
    depends_on: z
      .array(z.string().trim().min(1).max(LIMITS.conceptLength))
      .max(LIMITS.dependencies)
      .default([])
      .describe('Concept names in this course that this one builds on'),
  })
  .strict();

export const courseNameSchema = z.string().trim().min(1).max(LIMITS.courseNameLength);

export const examDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), 'Not a real date');

export type NodeInput = z.infer<typeof nodeSchema>;

export interface ValidNode extends NodeInput {
  key: string;
  position: number;
}

/** How two concept names are compared: trimmed, spaces collapsed, case ignored. */
export function conceptKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export type GraphCheck = { ok: true; nodes: ValidNode[] } | { ok: false; problems: string[] };

const MAX_PROBLEMS = 25;

/**
 * Checks the parts a schema can't: unique names, dependencies that resolve,
 * and no cycles. Expects nodes that already passed nodeSchema.
 */
export function checkGraph(nodes: NodeInput[]): GraphCheck {
  const problems: string[] = [];
  const label = (i: number) => `nodes[${i}] "${nodes[i]!.concept}"`;

  if (nodes.length === 0) problems.push('The node bank is empty: send at least one node.');
  if (nodes.length > LIMITS.nodes) problems.push(`The node bank has ${nodes.length} nodes; the limit is ${LIMITS.nodes}.`);

  const indexByKey = new Map<string, number>();
  nodes.forEach((node, i) => {
    const key = conceptKey(node.concept);
    const first = indexByKey.get(key);
    if (first !== undefined) problems.push(`${label(i)}: same concept name as nodes[${first}]. Concept names must be unique.`);
    else indexByKey.set(key, i);
  });

  const edges: number[][] = nodes.map(() => []);
  nodes.forEach((node, i) => {
    const seen = new Set<string>();
    for (const dep of node.depends_on) {
      const key = conceptKey(dep);
      if (seen.has(key)) {
        problems.push(`${label(i)}: lists "${dep}" in depends_on more than once.`);
        continue;
      }
      seen.add(key);
      const target = indexByKey.get(key);
      if (target === undefined) problems.push(`${label(i)}: depends_on "${dep}", which is not a concept in this node bank.`);
      else if (target === i) problems.push(`${label(i)}: depends on itself.`);
      else edges[i]!.push(target);
    }
  });

  for (const cycle of findCycles(edges)) {
    problems.push(`Dependency cycle: ${[...cycle, cycle[0]!].map((i) => `"${nodes[i]!.concept}"`).join(' -> ')}.`);
  }

  if (problems.length > 0) {
    const shown = problems.slice(0, MAX_PROBLEMS);
    if (problems.length > MAX_PROBLEMS) shown.push(`...and ${problems.length - MAX_PROBLEMS} more.`);
    return { ok: false, problems: shown };
  }
  return { ok: true, nodes: nodes.map((n, position) => ({ ...n, key: conceptKey(n.concept), position })) };
}

/** Finds dependency cycles with a depth-first search; each is listed once, as node indexes. */
export function findCycles(edges: number[][]): number[][] {
  const WHITE = 0, GREY = 1, BLACK = 2;
  const color = edges.map(() => WHITE);
  const stack: number[] = [];
  const cycles: number[][] = [];
  const seen = new Set<string>();

  const visit = (u: number) => {
    color[u] = GREY;
    stack.push(u);
    for (const v of edges[u]!) {
      if (color[v] === GREY) {
        const cycle = stack.slice(stack.indexOf(v));
        const id = [...cycle].sort((a, b) => a - b).join(',');
        if (!seen.has(id)) {
          seen.add(id);
          cycles.push(cycle);
        }
      } else if (color[v] === WHITE) {
        visit(v);
      }
    }
    stack.pop();
    color[u] = BLACK;
  };
  edges.forEach((_, u) => color[u] === WHITE && visit(u));
  return cycles;
}
