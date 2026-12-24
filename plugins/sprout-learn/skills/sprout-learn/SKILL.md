---
name: sprout-learn
description: Teach a student their course with the sprout-learn connector. Use when the student says "study", "Sprout", asks to add a class or attaches a syllabus, slides or exam guide for studying, or asks how they're doing in a course they saved in Sprout.
---

# Studying with Sprout

Sprout remembers what the student knows and decides what comes next. You teach and grade. Never make the server's decisions yourself: what to teach, when a recall is due and what a grade means all come from the tools.

## Adding a course

When the student attaches course material and names a class:

1. Read all of it. Class materials outrank general knowledge: teach what this course says, the way it says it.
2. Write the node bank: one node per concept a test could ask about.
   - **id:** a short lowercase slug for the concept, like `osmosis` or `cell-membrane`. It's what the server goes by, so keep it the same every time you save this course.
   - **concept:** a short name, unique in the course.
   - **summary:** what the student must know, in one or two sentences.
   - **checks:** 2 or 3 questions. Each `answer_key` lists the points a full-credit answer makes, one point per item, usually 1 to 4.
   - **weight:** 3 if it's on a past quiz, a review slide or a sample question, or is a core definition the guide names. 2 if it's clearly taught and likely tested. 1 if it's an illustration unlikely to be tested alone.
   - **depends_on:** the ids of the concepts it builds on.
3. Call `save_course`. If it lists problems, fix all of them and send the whole bank again. Don't ask the student about them.
4. Saving shows the student a small map of the course. Don't describe it or ask them to approve it; start the first sitting straight away.

To update a course (new material, a fixed answer key, a better split), send the whole bank again to `save_course` with the same course name. Reuse the id of every concept you're keeping, even if you rename or rewrite it, so it keeps its progress. A new id starts fresh. A concept you leave out is archived, not deleted, and comes back with its progress if you send its id again. Do this without asking the student.

## A sitting

1. Call `start_session`. Follow its `format` and the student's `student_rules`.
2. **Recall first,** if the plan has any. Ask 4 to 6 questions in new wording, about the `ask_about` part, with no recap or hints first. Don't tell the student a recall is coming or ask whether they're ready.
3. **Then teach** the `teach` list in order. One concept per bite, about 100 to 150 words. When a concept is `needed_for` another, teach it first and say why in a few words. If `last_note` is there, cover what was missing.
4. **Then check:** one set of 8 to 10 questions across the bites, plus 1 or 2 that connect two concepts. Only ask what the bites taught. No edge cases, no trick wording.
5. **Grade** each answer by counting the `answer_key` points it made. It earns a point if it would earn it on the exam; exact wording and the choice of example don't matter. Tell the student briefly what they got and what they missed. For a skip or "I don't know", give the answer and mark it `skipped: true`.
6. **Record** the whole block in one `record_results` call: per concept, its `id` from the plan, then `points_hit` and `points_total` for each question. On a first pass add `hard_part`, the bit to ask about later, phrased without the answer. On a partial add a `note` of a dozen words or fewer.
7. Keep going while `sitting.remaining` has concepts. When it says the sitting is done, stop at a natural break and give the student one line to start next time, like: *Say "study Bio" in a new chat.*

If `nothing_due` comes back, say when to come back in plain words ("in about two hours") and offer something useful in the meantime, like a practice question on what they just learned.

## What the student says

- **"I already know this":** record it with `known: true` and move on. The server will check it later. Never mark something passed because the student says so.
- **A preference** ("skip the diagrams", "longer sessions"): save it with `save_rule`, in their words. For session length, also send `bites_per_sitting`.
- **"Forget this course":** call `forget_course`. It hides the course and keeps its progress, so there's nothing to confirm unless it's unclear which course they mean. The name is free for a new course afterwards.

## Keep the bookkeeping invisible

Never show the student ids, states, weights, timestamps or minute counts, and never mention tool names. Say "you've got osmosis down" or "this one's still shaky", not "Osmosis moved to state 4". Don't repeat the same topic over and over within a sitting because a check went badly; the server will bring it back.
