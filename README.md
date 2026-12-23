# Sprout

Sprout is a study partner that lives inside Claude. You hand Claude your syllabus or slides, Claude turns them into a map of the concepts in the course, and from then on Sprout remembers what you know and decides what you should study next. Claude does the teaching; Sprout does the remembering and the scheduling.

It ships as a **hosted MCP connector** for claude.ai (Pro plans and up). Once you connect it, it works in any chat, on the web, the desktop app and your phone, with nothing to install.

> Status: early. This repo is the v2 rewrite. The server, sign-in, database and course tools work; the study loop (`start_session`, `record_results`) waits on the study rules, and the map card comes after that.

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
| `save_rule` | Stores a study rule the student stated, for one course or all of them | Working |
| `forget_course` | Hides a course from the student's list. Nothing is deleted. | Working |
| `start_session` | The plan for this sitting: what to teach, which recalls are due | Waiting on the study rules |
| `record_results` | Takes pass, partial or fail per concept and returns the next step | Waiting on the study rules |
| `show_map` | The course map card | Waiting on the map card |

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
        { "question": "Which way does water move between a 0.1 M and a 0.3 M solution?", "answer_key": "Toward the 0.3 M side" },
        { "question": "Why does a red blood cell burst in pure water?", "answer_key": "Water enters by osmosis faster than it can leave" }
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

Nothing is deleted, so neither `save_course` nor `forget_course` is marked as destructive, and claude.ai has no reason to stop and ask the student for permission. `forget_course` works the same way: the course is hidden with all its progress, and its name is free for a new course.

### Study states

Each concept is in a state from 0 to 5. The one rule settled so far is enforced in [`src/state/store.ts`](src/state/store.ts), the only code that changes a state: a concept can't move to 5 (passed a cold recall) until 2 hours after it reached 4 (passed once). The rest of the rules (what pass, partial and fail do in each state, recall timing, bite size, what comes next) are marked `TODO(state-rules)` in [`src/state/rules.ts`](src/state/rules.ts).

## Database

Postgres on Neon. The schema lives in numbered SQL files in [`migrations/`](migrations), applied in order by `npm run migrate`, which records each one in a `schema_migrations` table so it never runs twice.

| Table | Holds |
|---|---|
| `student` | One row per Google account: Google's stable id, email, name |
| `course` | A student's course: name (unique per student among courses that aren't forgotten), an optional exam date, and when it was forgotten, if it was |
| `node` | One concept in a course's node bank: id, name, summary, 2 or 3 check questions with answer keys, weight 1 to 3, and when it was archived, if it was |
| `node_dependency` | "This concept builds on that one" edges, within one course |
| `node_state` | Where the student is on each concept, state 0 to 5 |
| `state_change` | Every state move with its time, so timing rules can be checked from history |
| `study_rule` | Rules the student gave in their own words, for one course or all of them |

Course files and slides are never stored, only the node bank Claude compiles from them.

Tests run the real migrations against [PGlite](https://pglite.dev), which is Postgres compiled to WebAssembly, so they need no database server.

## Sign-in

Claude can only connect to a remote MCP server that speaks OAuth, so Sprout is its own small OAuth server. It doesn't keep passwords, though: the actual login is "Sign in with Google".

What happens when a student connects Sprout in claude.ai:

1. Claude finds Sprout's OAuth details at `/.well-known/oauth-authorization-server` and registers itself (dynamic client registration, or a client metadata document).
2. Claude sends the student to `/authorize`. Sprout shows a short page naming the app and where access will go, with **Allow** and **Deny**. This page is what stops a stranger's app from quietly using someone's Google session to get a Sprout token.
3. On Allow, Sprout sends the student to Google, asking only for `openid email profile`. Those are non-sensitive scopes, so the Google app needs no verification review.
4. Google sends the student back to `/callback`. Sprout reads their Google id, email and name, finds or creates their `student` row, and throws the Google token away. It never calls Google again.
5. Claude gets a Sprout access token (1 hour) and refresh token. Every `/mcp` request carries the token, and the server knows whose data to use from it.

[`@cloudflare/workers-oauth-provider`](https://github.com/cloudflare/workers-oauth-provider) does the OAuth protocol work: discovery, registration, PKCE, tokens stored only as hashes. Sprout's code is the three pages in [`src/auth/handler.ts`](src/auth/handler.ts). A student who uses Sprout at least once every 60 days stays signed in.

## Setup

Nothing here has been created in any account yet. To deploy your own copy:

1. **Neon.** Create a project and database. Copy two connection strings: the pooled one for the Worker and the direct one for migrations. Run `DATABASE_URL="<direct string>" npm run migrate`.
2. **Google.** In Google Cloud Console, create an OAuth client of type *Web application*. Add `https://<your domain>/callback` as an authorized redirect URI (and `http://localhost:8787/callback` for local dev). On the consent screen, add only the `openid`, `email` and `profile` scopes.
3. **Cloudflare.**
   - `npx wrangler kv namespace create OAUTH_KV`, then put the id in `wrangler.jsonc`.
   - Set `PUBLIC_URL` in `wrangler.jsonc` to the https origin the Worker will serve from.
   - `npx wrangler secret put DATABASE_URL` (the pooled string), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
   - `npm run deploy`.
4. **Claude.** In claude.ai, Settings > Connectors > Add custom connector, with the URL `https://<your domain>/mcp`.

For local dev, copy `.dev.vars.example` to `.dev.vars` and fill it in.

## Development

Needs Node 22.18 or newer.

```sh
npm install
npm test          # unit tests
npm run typecheck # TypeScript
npm run dev       # local Worker on http://localhost:8787
npm run migrate   # apply migrations to DATABASE_URL
```

## Credits

Sprout started as a team project at MHacks 2026, where it took 3rd place in the Fetch.ai track. Thanks to the first-version team, **Ashmith Yaramada**, **Pranav Divichenchu** and **Nishanth Yeniebera**, who built it with Arush Bodla. Their version is at [ArushNo1/sprout-uagents](https://github.com/ArushNo1/sprout-uagents) and [sproutlearn.tech](https://sproutlearn.tech).

## License

[MIT](LICENSE)
