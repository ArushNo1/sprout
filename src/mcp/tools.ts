import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { checkGraph, courseNameSchema, examDateSchema, nodeSchema } from '../courses/nodeBank';
import { forgetCourse, saveCourse } from '../courses/store';
import { saveRule } from '../rules/store';
import { OUTCOMES } from '../state/rules';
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

const notYet = (tool: string): CallToolResult =>
  fail(
    `${tool} isn't available yet: Sprout's study rules (how states change, recall timing, what comes next) are still being written. Saving a course, saving a rule and forgetting a course work now.`,
  );

const courseArg = courseNameSchema.describe('The course name, as saved with save_course');

/** Registers Sprout's six tools for one signed-in student. */
export function registerTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'save_course',
    {
      title: 'Save course',
      description:
        "Stores a course's node bank: its concepts, each with a summary, 2 or 3 check questions with answer keys, a weight from 1 to 3, and the concepts it depends on. Course files are not stored. Saving over an existing course name requires replace: true; then concepts are matched by name, matched concepts keep their progress, and concepts left out are deleted with their progress.",
      inputSchema: {
        course: courseNameSchema.describe('Course name, unique for this student, e.g. "BSCI151 Unit 3"'),
        exam_date: examDateSchema.optional().describe('Exam date as YYYY-MM-DD, if known'),
        nodes: z.array(nodeSchema).min(1).describe('The node bank, in teaching order'),
        replace: z.boolean().default(false).describe('Save over an existing course with this name'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ course, exam_date, nodes, replace }) => {
      const graph = checkGraph(nodes);
      if (!graph.ok) return fail('The node bank was not saved. Fix these problems and send the whole bank again:', graph.problems);
      const result = await saveCourse(ctx.db, {
        studentId: ctx.studentId,
        name: course,
        examDate: exam_date ?? null,
        replace,
        nodes: graph.nodes,
      });
      if (!result.ok) {
        return fail(
          `A course named "${result.course}" already exists. Send replace: true to update it (progress on concepts with the same names is kept), or use a different name.`,
        );
      }
      return ok({
        course: result.course,
        course_id: result.courseId,
        created: result.created,
        nodes: result.nodes,
        added: result.added,
        updated: result.updated,
        removed: result.removed,
      });
    },
  );

  server.registerTool(
    'save_rule',
    {
      title: 'Save study rule',
      description:
        'Stores a study preference the student stated, in their words (for example "skip weight 1 concepts"), for one course or, with no course, for all of them. Saving the same rule twice keeps one copy.',
      inputSchema: {
        rule: z.string().trim().min(1).max(500).describe("The rule, in the student's words"),
        course: courseArg.optional().describe('Limit the rule to this course; leave out for all courses'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ rule, course }) => {
      const result = await saveRule(ctx.db, { studentId: ctx.studentId, text: rule, course });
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
      });
    },
  );

  server.registerTool(
    'forget_course',
    {
      title: 'Forget course',
      description:
        "Permanently deletes one of the student's courses with its node bank, progress, history and course-specific rules. Cannot be undone.",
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
      return ok({ deleted: result.course, nodes_deleted: result.nodes });
    },
  );

  // --- Not built yet: these wait on the study rules (see src/state/rules.ts). ---

  server.registerTool(
    'start_session',
    {
      title: 'Start study session',
      description: "Returns the plan for this study sitting: which concepts to teach, which recalls are due, and the student's rules. Not available yet.",
      inputSchema: { course: courseArg },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    // TODO(state-rules): pick nodes (picking order, bite size) and due recalls; open a session row.
    async () => notYet('start_session'),
  );

  server.registerTool(
    'record_results',
    {
      title: 'Record results',
      description: 'Records graded check answers (pass, partial or fail per concept) and returns the next step. Not available yet.',
      inputSchema: {
        course: courseArg,
        results: z
          .array(z.object({ concept: z.string().trim().min(1), outcome: z.enum(OUTCOMES) }).strict())
          .min(1)
          .describe('One entry per graded concept'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    // TODO(state-rules): map outcomes through TRANSITIONS and apply them with moveNodeState(),
    // which already refuses a 5 within 2 hours of a 4.
    async () => notYet('record_results'),
  );

  server.registerTool(
    'show_map',
    {
      title: 'Show course map',
      description: "Shows the course's concept map with the student's progress. Not available yet.",
      inputSchema: { course: courseArg },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    // TODO(map-card): return the MCP App map card, matching the sprout-uagents / sproutlearn.tech UI.
    async () => notYet('show_map'),
  );
}
