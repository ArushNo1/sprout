# Sprout

Sprout is a study partner that lives inside Claude. You hand Claude your syllabus or slides, Claude turns them into a map of the concepts in the course, and from then on Sprout remembers what you know and decides what you should study next. Claude does the teaching; Sprout does the remembering and the scheduling.

It ships as a **hosted MCP connector** for claude.ai (Pro plans and up). Once you connect it, it works in any chat, on the web, the desktop app and your phone, with nothing to install.

> Status: early. This repo is the v2 rewrite. It is deployed and works in claude.ai.

## Try it

Add Sprout Learn (see [The plugin](#the-plugin)), then ask Claude:

1. "Add the attached slides to Sprout as BSCI151 Unit 3 and start studying." Claude builds the concept list and starts your first sitting.
2. "Study BSCI151 Unit 3, and make my sessions longer." Sprout picks what is due, and remembers the preference.
3. "Show my map for BSCI151 Unit 3." You get the course as a garden, with readiness and what is due.

**Trouble?** If nothing saves, open the plugin's Connectors tab and connect Sprout again. Questions: abodla@umd.edu or [GitHub issues](https://github.com/ArushNo1/sprout/issues).

## Connect it

To use the connector on its own, without the plugin:

1. In claude.ai, go to **Customize > Connectors** and choose **Add custom connector**.
2. Name it `Sprout Learn` and enter `https://sprout-learn.arushno1.workers.dev/mcp`.
3. Press **Connect**, then **Continue with Google**, and sign in.

The plugin adds the teaching skill on top of the connector, so Claude follows Sprout's study method more closely.

## Privacy

See the [privacy policy](PRIVACY.md).

## How it works, in plain terms

- **Claude is the tutor.** It reads your course files in the chat, explains concepts, asks check questions and grades your answers.
- **Sprout is the memory.** It stores the course as a list of concepts (the *node bank*) and how well you know each one. It never sees your conversation and never calls an AI model, so running it costs hosting and a database, not tokens.
- **The server makes the decisions.** Which concept comes next, when a cold recall is due, and whether you've really mastered something are rules in this server, not judgment calls Claude makes in the moment. That keeps progress honest and consistent from one chat to the next.

## Stack

| Piece | Choice | Why |
|---|---|---|
| Runtime | Cloudflare Workers | Cheap, fast cold starts, serves the MCP endpoint and the sign-in pages from one place |
| Database | Postgres on Neon | A mature relational database; the course map is a graph of rows with foreign keys |
| Sign-in | Sprout runs its own OAuth server toward Claude, and hands the actual login to Google | Claude needs an OAuth server to connect to; Google means students don't make yet another password |
| Protocol | MCP over Streamable HTTP | What claude.ai connectors speak |

## Tools

Claude sees six tools. Each one does one job and answers with a small JSON result or a plain error Claude can act on.

| Tool | What it does | Status |
|---|---|---|
| `save_course` | Stores a course's node bank, or updates it if the course already exists | Working |
| `save_rule` | Stores a study rule the student stated, for one course or all of them; can set bites per sitting | Working |
| `forget_course` | Hides a course from the student's list. Nothing is deleted. | Working |
| `start_session` | Opens a sitting and returns its plan: due recalls, what to teach, the student's rules, the format | Working |
| `record_results` | Takes one block of graded answers and says what's left of the sitting | Working |
| `show_map` | The course map card, plus a one-paragraph text summary | Working |

### The node bank

A course is a list of concepts. Claude writes it from the student's files and sends it to `save_course`:

```json
{
  "course": "BSCI151 Unit 3",
  "exam_date": "2027-03-04",
  "nodes": [
    {
      "id": "osmosis",
      "concept": "Osmosis",
      "summary": "Diffusion of water across a semipermeable membrane, toward higher solute concentration.",
      "checks": [
        { "question": "Which way does water move between a 0.1 M and a 0.3 M solution?", "answer_key": ["Toward the 0.3 M side"] },
        { "question": "Why does a red blood cell burst in pure water?", "answer_key": ["Water moves in by osmosis", "The cell has no wall to resist the pressure"] }
      ],
      "weight": 3,
      "depends_on": ["diffusion"]
    }
  ]
}
```

Each concept has a short `id` that Claude picks (lowercase letters, digits, `-` or `_`). The id is what the server goes by: `depends_on` lists ids, and progress is tied to the id, not the name. So a concept can be renamed or rewritten and keep its progress, as long as its id stays the same.

`save_course` checks the bank strictly and saves nothing if anything is wrong. It lists every problem at once: unknown or missing fields, a bad id, a weight outside 1 to 3, fewer than 2 or more than 3 checks, two concepts with the same id or the same name (case doesn't count), a dependency on an id that isn't in the bank, and dependency cycles, which it names (`"A" -> "B" -> "A"`).

Saving a course that already exists updates it, with no question to the student:

- An id that's already saved keeps its progress and takes the new name, summary, checks and weight.
- A new id starts at state 0.
- An id that's left out is archived. It drops out of study and the map, but its progress is kept, and saving it again later brings it back as it was.

Nothing is deleted, but `save_course` and `forget_course` change what the student already has, so both are marked as destructive, as Anthropic's directory asks of tools that modify data. claude.ai may ask the student to confirm them. `forget_course` works the same way: the course is hidden with all its progress, and its name is free for a new course.

### The study rules

All of them live in [`src/state/rules.ts`](src/state/rules.ts) as plain functions, with every tunable number as a named constant at the top. Claude grades; the server decides what a grade means.

**States.** 0 not started, 1 didn't know it, 2 shaky, 3 says they know it (unchecked), 4 passed a check once, 5 passed a cold recall.

**Grading.** Each check's answer key lists the points a full answer makes. Claude reports how many points each answer hit. The server adds up a concept's checks in the block: all points is a pass, at least half is a partial, less is a fail. A skip or "I don't know" scores zero.

| At | Pass | Partial | Fail |
|---|---|---|---|
| 0 to 3 | 4 | 2 | 1 |
| 4, under 2 hours or the same sitting | stays 4 | 2 | 1 |
| 4, 2+ hours and a later sitting | 5 | 2 | 1 |
| 5 | stays 5 (climbs the review ladder if a review was due) | 2 | 1 |

- **On a pass to 4** the server stores when, in which sitting, and the hard part to ask about at recall. **On a partial** it stores a short note.
- **Review ladder.** After a node reaches 5 it comes back 1, 3, 7 and 14 days after each passed review, then stops. A miss drops it like any other miss.
- **"I already know this"** sets 3. It never sets 4 or 5 and never lowers a node. A 3 counts as a met prerequisite, and the node still gets its check when it comes up.
- **Picking.** Weight 3 before 2, then lower state, then the node touched longest ago. Weight 1 is skipped (the plan says how many). A concept with unmet prerequisites brings them along, taught right before it.
- **Recall starts** once 80% of weight 2 and 3 nodes have been taught once. Due recalls go first, weight 3 first, oldest first.
- **Bites per sitting** default to 8, and recalls count toward them. A student can change it with a rule ("longer sessions", `bites_per_sitting: 12`).
- **Every answer is logged** in `attempt` with the server's time, so a mastery model like BKT can be fitted later from real data.

The exam date has no effect on timing yet.

### The map card

`show_map` returns the course as data, and claude.ai draws it with [`src/map/view.ts`](src/map/view.ts), a self-contained page shown inline as an [MCP App](https://github.com/modelcontextprotocol/ext-apps). It keeps the first Sprout's garden look, sized for a phone: one plant per concept, a seed until it's started and a flower once it's remembered. Foundations sit at the bottom by the ground and harder concepts grow above them, so the card opens at the bottom and the student works up. Rows wrap instead of scrolling sideways, a legend says what each plant means, and a red dot marks a concept due for review. Tapping a plant shows what it needs first and what it unlocks. `save_course` shows a smaller version of the same card, so a new course starts with a first look at its map.

Readiness is the weighted share of credit across the course (state 0 or 1 is worth 0.15, 2 is 0.5, 3 is 0.8, 4 is 0.85, 5 is 1), against a target of 90%.

![Map card preview](docs/map-card-preview.png)

The preview is the page rendered with sample data, not a screenshot from claude.ai.

## Database

Postgres on Neon. The schema lives in numbered SQL files in [`migrations/`](migrations), applied in order by `npm run migrate`, which records each one in a `schema_migrations` table so it never runs twice.

| Table | Holds |
|---|---|
| `student` | One row per Google account: Google's stable id, email, name |
| `course` | A student's course: name (unique per student among courses that aren't forgotten), an optional exam date, and when it was forgotten, if it was |
| `node` | One concept in a course's node bank: id, name, summary, 2 or 3 check questions, each with the points a full answer makes, weight 1 to 3, and when it was archived, if it was |
| `node_dependency` | "This concept builds on that one" edges, within one course |
| `node_state` | Where the student is on each concept, state 0 to 5 |
| `state_change` | Every state move with its time, so timing rules can be checked from history |
| `study_rule` | Rules the student gave in their own words, for one course or all of them |
| `study_session` | One sitting: when it started and which concepts its plan picked |
| `attempt` | Every graded answer or self-rating, with the server's time and the state before and after |

Course files and slides are never stored, only the node bank Claude compiles from them.

Tests run the real migrations against [PGlite](https://pglite.dev), which is Postgres compiled to WebAssembly, so they need no database server.

## Sign-in

Claude can only connect to a remote MCP server that speaks OAuth, so Sprout is its own small OAuth server. It doesn't keep passwords, though: the actual login is "Sign in with Google".

What happens when a student connects Sprout in claude.ai:

1. Claude finds Sprout's OAuth details at `/.well-known/oauth-authorization-server` and registers itself (dynamic client registration, or a client metadata document).
2. Claude sends the student to `/authorize`. Sprout shows a short page with **Continue with Google** and **Cancel**. For Claude it's one plain sentence. For any other app it also names the app and the host that access goes to, which is what stops a stranger's app from quietly using someone's Google session to get a Sprout token.
3. On Continue, Sprout sends the student to Google, asking only for `openid email profile`. Those are non-sensitive scopes, so the Google app needs no verification review.
4. Google sends the student back to `/callback`. Sprout reads their Google id, email and name, finds or creates their `student` row, and throws the Google token away. It never calls Google again.
5. Claude gets a Sprout access token (1 hour) and refresh token. Every `/mcp` request carries the token, and the server knows whose data to use from it.

[`@cloudflare/workers-oauth-provider`](https://github.com/cloudflare/workers-oauth-provider) does the OAuth protocol work: discovery, registration, PKCE, tokens stored only as hashes. Sprout's code is the three pages in [`src/auth/handler.ts`](src/auth/handler.ts). A student who uses Sprout at least once every 60 days stays signed in.

## Setup

These steps are for deploying your own copy. [`docs/DEPLOY.md`](docs/DEPLOY.md) walks through every step in order, with checks and fixes for common problems. In short:

1. **Neon.** Create a project and database. Copy two connection strings: the pooled one for the Worker and the direct one for migrations. Run `DATABASE_URL="<direct string>" npm run migrate`.
2. **Google.** In Google Cloud Console, create an OAuth client of type *Web application*. Add `https://<your domain>/callback` as an authorized redirect URI (and `http://localhost:8787/callback` for local dev). On the consent screen, add only the `openid`, `email` and `profile` scopes.
3. **Cloudflare.**
   - `npx cf auth login`, then `npx cf kv namespaces create --title sprout-oauth`, and put the id in `cloudflare.config.ts`.
   - Set `PUBLIC_URL` in `cloudflare.config.ts` to the https origin the Worker will serve from.
   - `npm run deploy`, to create the Worker.
   - `npx cf workers secrets update <NAME> --worker sprout-learn --type secret_text` for `DATABASE_URL` (the pooled string), `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
   - `npm run deploy`.
4. **Plugin.** Put the same URL, plus `/mcp`, in `plugins/sprout-learn/.mcp.json` and push. In claude.ai, Customize > Plugins > Add > Add marketplace `ArushNo1/sprout`, add Sprout Learn, then connect its connector from the plugin's Connectors tab.

For local dev, copy `.dev.vars.example` to `.dev.vars` and fill it in.

## The plugin

Sprout ships as a Claude plugin in [`plugins/sprout-learn`](plugins/sprout-learn): the teaching skill (`skills/sprout-learn/SKILL.md`) plus `.mcp.json`, which points at the Worker's `/mcp`. The repo root's `.claude-plugin/marketplace.json` makes this repo a plugin marketplace, so people add Sprout Learn in claude.ai with **Customize > Plugins > Add > Add marketplace** and `ArushNo1/sprout`. Adding the plugin brings the skill. The connector is added and signed in from the plugin's Connectors tab. `npm run plugin:zip` builds `dist/sprout-learn-plugin.zip` for **Upload plugin**.

## Development

Needs Node 22.19 or newer.

```sh
npm install
npm test          # unit tests
npm run typecheck # TypeScript
npm run dev       # local Worker on http://localhost:8787
npm run migrate   # apply migrations to DATABASE_URL
```

## Credits

Sprout started as a team project at MHacks 2026, where it took 3rd place in the Fetch.ai track. Thanks to the first-version team, **Ashmith Yaramada**, **Pranav Divichenchu** and **Nishanth Yeniebera**, who built it with Arush Bodla. Their version is at [ArushNo1/sprout-uagent](https://github.com/ArushNo1/sprout-uagent) and [sproutlearn.tech](https://sproutlearn.tech).

## License

[MIT](LICENSE)
