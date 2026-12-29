import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { checkGraph, courseNameSchema, examDateSchema, nodeIdSchema, nodeSchema } from '../courses/nodeBank';
import { findCourse, forgetCourse, listCourseNames, saveCourse } from '../courses/store';
import { buildMap, mapSummary } from '../map/data';
import { MAP_HTML, MAP_URI } from '../map/view';
import { loadCourseNodes } from '../state/store';
import { saveRule } from '../rules/store';
import { recordResults, startSession } from '../study/session';
import type { ToolContext } from './server';

/** A small JSON reply. */
function ok(data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data) }] };
}

/** An error Claude can read and act on. */
function fail(message: string, details?: string[]): CallToolResult {
  const text = details?.length ? `${message}\n${details.map((d) => `- ${d}`).join('\n')}` : message;
  return { isError: true, content: [{ type: 'text', text }] };
}

const noCourse = (course: string, courses: string[]): CallToolResult =>
  fail(`No course named "${course}".`, courses.length ? [`Saved courses: ${courses.join(', ')}`] : ['No courses are saved yet.']);

/** The MIME type that marks a resource as an MCP App page. */
const MCP_APP_MIME = 'text/html;profile=mcp-app';

const courseArg = courseNameSchema.describe('The course name, as saved with save_course');

/** Registers Sprout's six tools for one signed-in student. */
export function registerTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'save_course',
    {
      title: 'Save course',
      description:
        "Stores or updates a course's node bank: its concepts, each with a short id, a name, a summary, 2 or 3 check questions with answer keys, a weight from 1 to 3, and the ids of the concepts it depends on. Course files are not stored. Saving a course that already exists updates it: concepts are matched by id and keep their progress, new ids start fresh, and ids left out are archived with their progress kept. Nothing is deleted.",
      inputSchema: {
        course: courseNameSchema.describe('Course name, unique for this student, e.g. "BSCI151 Unit 3"'),
        exam_date: examDateSchema.optional().describe('Exam date as YYYY-MM-DD, if known'),
        nodes: z.array(nodeSchema).min(1).describe('The node bank, in teaching order'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      // The student sees a small first look at the map as soon as the course is saved.
      _meta: { ui: { resourceUri: MAP_URI }, 'ui/resourceUri': MAP_URI },
    },
    async ({ course, exam_date, nodes }) => {
      const graph = checkGraph(nodes);
      if (!graph.ok) return fail('The node bank was not saved. Fix these problems and send the whole bank again:', graph.problems);
      const result = await saveCourse(ctx.db, {
        studentId: ctx.studentId,
        name: course,
        examDate: exam_date ?? null,
        nodes: graph.nodes,
      });
      const reply = ok({
        course: result.course,
        created: result.created,
        concepts: result.concepts,
        added: result.added,
        updated: result.updated,
        archived: result.archived,
        restored: result.restored,
      });
      const saved = await findCourse(ctx.db, ctx.studentId, result.course);
      if (!saved) return reply;
      const preview = buildMap(saved.name, await loadCourseNodes(ctx.db, ctx.studentId, saved.id), ctx.now(), { preview: true });
      return { ...reply, structuredContent: preview as unknown as Record<string, unknown> };
    },
  );

  server.registerTool(
    'save_rule',
    {
      title: 'Save study rule',
      description:
        'Stores a study preference the student stated, in their words (for example "quiz me with diagrams"), for one course or, with no course, for all of them. start_session hands the rules back. A rule about session length can also set bites_per_sitting, which the server uses. Saving the same rule twice keeps one copy.',
      inputSchema: {
        rule: z.string().trim().min(1).max(500).describe("The rule, in the student's words"),
        course: courseArg.optional().describe('Limit the rule to this course; leave out for all courses'),
        bites_per_sitting: z
          .number()
          .int()
          .min(2)
          .max(20)
          .optional()
          .describe('When the rule is about session length ("longer sessions"): bites per sitting, default 8'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ rule, course, bites_per_sitting }) => {
      const result = await saveRule(ctx.db, { studentId: ctx.studentId, text: rule, course, bitesPerSitting: bites_per_sitting });
      if (!result.ok) {
        if (result.error === 'too_many_rules') return fail('This student already has the maximum of 100 saved rules.');
        return fail(
          `No course named "${course}".`,
          result.courses.length ? [`Saved courses: ${result.courses.join(', ')}`] : ['No courses are saved yet.'],
        );
      }
      return ok({
        rule: result.rule,
        course: result.course ?? 'all courses',
        already_saved: result.duplicate,
        total_rules: result.totalRules,
        ...(result.bitesPerSitting ? { bites_per_sitting: result.bitesPerSitting } : {}),
      });
    },
  );

  server.registerTool(
    'forget_course',
    {
      title: 'Forget course',
      description:
        "Takes one of the student's courses off their list, so it no longer shows up anywhere and its name is free to use again. Its progress is kept out of sight, not deleted.",
      inputSchema: { course: courseArg },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ course }) => {
      const result = await forgetCourse(ctx.db, ctx.studentId, course);
      if (!result.ok) {
        return fail(
          `No course named "${course}".`,
          result.courses.length ? [`Saved courses: ${result.courses.join(', ')}`] : ['No courses are saved yet.'],
        );
      }
      return ok({ forgotten: result.course });
    },
  );

  server.registerTool(
    'start_session',
    {
      title: 'Start study session',
      description:
        "Opens a study sitting for a course and returns its plan: due recalls (with the part to ask about), the concepts to teach in order (summary, checks and answer keys), the student's own rules, and the format for bites, checks and recalls. The server picks everything; the result also says when the next recall is due if nothing is due now.",
      inputSchema: { course: courseArg },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ course }) => {
      const result = await startSession(ctx.db, { studentId: ctx.studentId, course, now: ctx.now() });
      if (!result.ok) return noCourse(course, result.courses);
      return ok(result.data);
    },
  );

  server.registerTool(
    'record_results',
    {
      title: 'Record results',
      description:
        'Records one block of graded answers for the current sitting, all at once. For each concept send either its graded checks (how many answer_key points each answer made, out of how many) or known: true when the student says they already know it. The server decides the new state and says what is left of the sitting.',
      inputSchema: {
        course: courseArg,
        results: z
          .array(
            z
              .object({
                id: nodeIdSchema.describe('Concept id from the plan'),
                checks: z
                  .array(
                    z
                      .object({
                        points_hit: z.number().int().min(0).describe('Answer key points the answer made'),
                        points_total: z.number().int().min(1).max(12).describe('Answer key points the question had'),
                        skipped: z.boolean().optional().describe('The student skipped or said they did not know'),
                      })
                      .strict(),
                  )
                  .max(12)
                  .optional()
                  .describe('One entry per question asked on this concept in this block'),
                known: z.literal(true).optional().describe('The student says they already know this; it gets checked later'),
                hard_part: z
                  .string()
                  .trim()
                  .max(300)
                  .optional()
                  .describe('On a first pass: the part to ask about at recall, phrased without giving the answer'),
                note: z.string().trim().max(200).optional().describe('On a partial: what was missing, in a dozen words or fewer'),
              })
              .strict(),
          )
          .min(1)
          .max(60)
          .describe('One entry per concept graded in this block'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ course, results }) => {
      const result = await recordResults(ctx.db, { studentId: ctx.studentId, course, results, now: ctx.now() });
      if (!result.ok) {
        if (result.error === 'course_not_found') return noCourse(course, result.courses);
        if (result.error === 'no_session') return fail(`No sitting is open for "${course}". Call start_session first.`);
        return fail('Nothing was recorded. Fix these and send the whole block again:', result.problems);
      }
      return ok(result.data);
    },
  );

  // The map card is an MCP App: claude.ai fetches this page and shows it inline, then hands it show_map's result.
  server.registerResource(
    'map',
    MAP_URI,
    { title: 'Sprout course map', description: 'The garden view of a course', mimeType: MCP_APP_MIME },
    async () => ({
      contents: [{ uri: MAP_URI, mimeType: MCP_APP_MIME, text: MAP_HTML, _meta: { ui: { prefersBorder: false } } }],
    }),
  );

  server.registerTool(
    'show_map',
    {
      title: 'Show course map',
      description:
        "Shows the course as a map card: one plant per concept, growing as the student learns it, with the foundations at the bottom and harder concepts above them, overall readiness, and what's due for review. Also returns a one-paragraph text summary.",
      inputSchema: { course: courseArg },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: MAP_URI }, 'ui/resourceUri': MAP_URI },
    },
    async ({ course }) => {
      const found = await findCourse(ctx.db, ctx.studentId, course);
      if (!found) return noCourse(course, await listCourseNames(ctx.db, ctx.studentId));
      const map = buildMap(found.name, await loadCourseNodes(ctx.db, ctx.studentId, found.id), ctx.now());
      return { content: [{ type: 'text', text: mapSummary(map) }], structuredContent: map as unknown as Record<string, unknown> };
    },
  );
}
