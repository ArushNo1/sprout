# Deploying Sprout

This takes you from an empty account to Sprout working in claude.ai. Do the steps in order, because some of them need a value from an earlier one. Nothing here costs money on the free tiers of Neon, Cloudflare and Google Cloud. Adding a custom connector in claude.ai needs a paid Claude plan.

You'll end up with:

- a Neon Postgres database holding the tables,
- a Cloudflare Worker at `https://sprout.<your-subdomain>.workers.dev`,
- a Google OAuth client that the Worker uses to sign students in,
- the Sprout Learn plugin added in claude.ai, which bundles the connector and the teaching skill.

Keep a scratch note open. You'll collect five values along the way: two Neon connection strings, the Worker URL, and the Google client ID and secret. None of them go in the repo except the Worker URL.

## 0. Before you start

- Node 22.19 or newer (`node --version`).
- Accounts on [Neon](https://neon.tech), [Cloudflare](https://dash.cloudflare.com) and [Google Cloud](https://console.cloud.google.com).

```sh
git clone https://github.com/ArushNo1/sprout.git
cd sprout
npm ci
npm test
```

All tests should pass before you deploy anything.

The Cloudflare steps use [`cf`](https://developers.cloudflare.com/cf/), Cloudflare's CLI. `npm ci` installs it, so run it as `npx cf`.

## 1. Neon: the database

1. In Neon, create a project. Pick the AWS region closest to you, for example US East (N. Virginia). The default database `neondb` is fine.
2. Open **Connect** on the project dashboard. Copy the connection string twice:
   - with **Connection pooling** off. This is the **direct** string, for migrations.
   - with **Connection pooling** on. This is the **pooled** string, for the Worker. Its host has `-pooler` in it.
3. Create the tables with the direct string:

   ```sh
   DATABASE_URL="<direct string>" npm run migrate
   ```

   It should print `Applied: 0001_init, 0002_node_ids, 0003_study_loop`. Running it again prints `Already up to date.`, which is how you can check it worked.

## 2. Cloudflare: the KV store and the Worker URL

1. Sign in to Cloudflare from the terminal:

   ```sh
   npx cf auth login
   ```

2. Create the KV namespace that holds OAuth clients and tokens:

   ```sh
   npx cf kv namespaces create --title sprout-oauth
   ```

   It prints an `id`. Paste it into `cloudflare.config.ts` as the `id` of `OAUTH_KV`, replacing the one that's there.

3. Deploy once to find out the Worker's URL:

   ```sh
   npm run deploy
   ```

   The output ends with a URL like `https://sprout.<your-subdomain>.workers.dev`. If this is your first Worker, Cloudflare may ask you to pick the subdomain first. The Worker can't sign anyone in yet. That's expected.

4. In `cloudflare.config.ts`, set `PUBLIC_URL` to that URL, with `https` and no trailing slash.
5. In `plugins/sprout-learn/.mcp.json`, set `url` to the same URL with `/mcp` on the end. `npm test` fails if the two don't match, so you can't ship one without the other.

## 3. Google: the sign-in client

Sprout only asks Google for the student's name and email, which are non-sensitive scopes, so the app doesn't need Google's review.

1. In Google Cloud Console, create a project named `Sprout`, or pick an existing one.
2. Open **Google Auth Platform** (it may be called **OAuth consent screen**) and set it up:
   - **Branding:** app name `Sprout Learn` and your support email. Leave the logo empty, because adding one makes Google want to verify the brand.
   - **Audience:** External.
   - **Data access:** add only `openid`, `.../auth/userinfo.email` and `.../auth/userinfo.profile`.
3. Under **Clients**, create a client of type **Web application**. Add two authorized redirect URIs:
   - `https://sprout.<your-subdomain>.workers.dev/callback`, which must match `PUBLIC_URL` + `/callback` exactly
   - `http://localhost:8787/callback`, for local dev

   Copy the client ID and the client secret.
4. Under **Audience**, press **Publish app** so that anyone with a Google account can sign in. While it's left in Testing, only the test users you list there can sign in.

## 4. Cloudflare: secrets and the real deploy

```sh
npx cf workers secrets update DATABASE_URL --worker sprout-learn --type secret_text          # the pooled Neon string
npx cf workers secrets update GOOGLE_CLIENT_ID --worker sprout-learn --type secret_text
npx cf workers secrets update GOOGLE_CLIENT_SECRET --worker sprout-learn --type secret_text
npm run deploy
```

Each command asks for the value. Paste it at the prompt rather than passing `--text`, which would leave it in your shell history. Secrets go straight to Cloudflare and never into the repo. The `cloudflare.config.ts` and `.mcp.json` changes aren't secrets, and step 6 commits them.

## 5. Check that it's up

Replace the URL with yours:

```sh
curl https://sprout.<your-subdomain>.workers.dev/health
# {"name":"sprout-learn","ok":true}

curl https://sprout.<your-subdomain>.workers.dev/.well-known/oauth-authorization-server
# JSON whose authorization_endpoint and token_endpoint start with your URL

curl -i -X POST https://sprout.<your-subdomain>.workers.dev/mcp
# HTTP/2 401, because there's no token yet
```

If the second one shows a URL that isn't yours, `PUBLIC_URL` wasn't set before the last deploy.

## 6. GitHub: publish the plugin

The plugin is the `plugins/sprout-learn` folder: the teaching skill and a pointer to your Worker's `/mcp`. The repo root holds `.claude-plugin/marketplace.json`, which makes the whole repo a plugin marketplace that claude.ai can read.

Commit the changes from step 2 (the KV id and `PUBLIC_URL` in `cloudflare.config.ts`, and the URL in `plugins/sprout-learn/.mcp.json`) and push them to `main`. Neither is a secret: everyone who installs the plugin gets its files, so never put a key in `.mcp.json`.

The repo is public, so anyone you give its name to can add the marketplace. If you make it private later, people need to connect GitHub and give the Claude GitHub App access to it when they add it.

## 7. Claude: add the plugin and connect

1. In claude.ai or the desktop app, go to **Customize > Plugins > Add > Add marketplace** and enter `ArushNo1/sprout`.
2. Find **Sprout Learn** in the list and add it. That adds the teaching skill straight away, but not the connector.
3. Open the plugin and go to its **Connectors** tab. The sprout-learn connector shows **Not added**. Add it, then press **Connect**. You'll see Sprout's consent page, then Google's sign-in, then you're sent back to claude.ai. Your student row is created on that first sign-in.
4. In a chat, ask which skills you have from plugins. Sprout Learn should be one of them.

To try the plugin before pushing, run `npm run plugin:zip` and use **Customize > Plugins > Add > Upload plugin** with `dist/sprout-learn-plugin.zip` instead. That copy doesn't update itself, so remove it once you switch to the marketplace.

Claude Code picks the plugin up from your account at its next start. On its own, it installs with `/plugin install sprout-learn --marketplace ArushNo1/sprout`.

## 8. Try it

Start a new chat, attach a syllabus or a set of slides, and say something like "add this to Sprout as BSCI151 Unit 3 and start studying". Claude should call `save_course`, then `start_session`, and teach the first bites. "Show my map" calls `show_map`, and the garden card appears in the chat.

## 9. Get listed so people can search for it

Until Sprout Learn is in Anthropic's directory, **Customize > Plugins** search only finds it for people who already added the `ArushNo1/sprout` marketplace, and claude.ai shows a stand-in picture for it. Once it's listed, anyone on a paid plan can search "Sprout Learn" and get it with its icon.

It takes two submissions from [claude.ai/directory/manage](https://claude.ai/directory/manage) > **Submit new**, connector first:

1. **MCP connector:** paste `https://sprout-learn.arushno1.workers.dev/mcp`. Name it `Sprout Learn`, upload `plugins/sprout-learn/.claude-plugin/icon.png` as the icon, and give a throwaway Google account with one course and some progress as the reviewer test account. It's an MCP App, so it also needs 3 to 5 PNG screenshots of the map card, at least 1000px wide.
2. **Plugin bundle:** repository `ArushNo1/sprout`, plugin path `plugins/sprout-learn`. The listing reads its name, icon and links from `plugin.json`. Pair it with the connector listing once both are in.

The Worker also serves the icon itself, at `/favicon.ico` and `/icon.png`, and in the MCP server's `icons`, for apps that show a connector by its own address before it's listed.

## Updating later

After you merge new work:

```sh
git pull
npm ci
DATABASE_URL="<direct string>" npm run migrate   # always before the deploy
npm run deploy
```

Run the migrations first, because new code may expect new columns or tables.

When you change the skill or `.mcp.json`, raise `version` in `plugins/sprout-learn/.claude-plugin/plugin.json` and push to `main`. People who added the marketplace get the new version when it syncs, or straight away if they press **Check for updates** on the plugin. The server and the plugin deploy separately, so a skill change needs no Worker deploy, and a server change needs no new plugin version.

## Deleting someone's data

The [privacy policy](../PRIVACY.md) promises to delete a person's data within 30 days of an email from the address they sign in with. Check the request came from that address, then:

```sh
DATABASE_URL="<direct string>" npm run delete-student -- them@example.com        # shows what would go
DATABASE_URL="<direct string>" npm run delete-student -- them@example.com --yes  # deletes it for good
```

This removes their account, courses, progress and preferences. Their old sign-in tokens then point at nothing and expire on their own.

## When something goes wrong

- **Google says `redirect_uri_mismatch`:** the redirect URI in the Google client has to be exactly `PUBLIC_URL` + `/callback`, with `https` and no trailing slash.
- **Google says the app is in testing or access is blocked:** publish the app (step 3.4) or add the account as a test user.
- **claude.ai says it couldn't connect:** check the three `curl` commands in step 5, and that `plugins/sprout-learn/.mcp.json` on `main` has your real URL. Then run `npx cf observability tail --worker sprout-learn` and press Connect again, to watch the Worker's logs live.
- **The plugin won't install:** the upload or marketplace has to find `.claude-plugin/plugin.json` at the top of the plugin folder. Run `claude plugin validate ./plugins/sprout-learn` if you have Claude Code. It also warns about a missing icon and privacy policy, which only matter for Anthropic's directory.
- **A tool answers with a database error:** the migrations probably haven't run against this database. Run step 1.3 again, and check that `DATABASE_URL` in Cloudflare is the pooled string for the same Neon project.
- **You want to start over:** forgetting a course in Sprout only hides it. To wipe everything, create a new Neon database, run step 1.3 against it, and point the `DATABASE_URL` secret at its pooled string. To sign everyone out, create a new KV namespace and put its id in `cloudflare.config.ts`.

## Local development

```sh
cp .dev.vars.example .dev.vars   # fill in the direct Neon string and the Google client
npm run dev                      # http://localhost:8787
```

To try it in claude.ai while it runs locally, you need a public https tunnel to port 8787, with `PUBLIC_URL` and the Google redirect URI set to the tunnel's address.
