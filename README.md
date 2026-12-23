# Sprout

Sprout is a study partner that lives inside Claude. You hand Claude your syllabus or slides, Claude turns them into a map of the concepts in the course, and from then on Sprout remembers what you know and decides what you should study next. Claude does the teaching; Sprout does the remembering and the scheduling.

It ships as a **hosted MCP connector** for claude.ai (Pro plans and up). Once you connect it, it works in any chat, on the web, the desktop app and your phone, with nothing to install.

> Status: early. This repo is the v2 rewrite. The foundation (server, sign-in, database, course tools) is being built first; the study loop and the map card come after.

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

## Development

Needs Node 22.18 or newer.

```sh
npm install
npm test          # unit tests
npm run typecheck # TypeScript
npm run dev       # local Worker on http://localhost:8787
```

## Credits

Sprout started as a team project at MHacks 2026, where it took 3rd place in the Fetch.ai track. Thanks to the first-version team, **Ashmith Yaramada**, **Pranav Divichenchu** and **Nishanth Yeniebera**, who built it with Arush Bodla. Their version is at [ArushNo1/sprout-uagents](https://github.com/ArushNo1/sprout-uagents) and [sproutlearn.tech](https://sproutlearn.tech).

## License

[MIT](LICENSE)
