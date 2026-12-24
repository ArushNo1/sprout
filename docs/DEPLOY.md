# Deploying Sprout

This takes you from an empty account to Sprout working in claude.ai. Do the steps in order, because some of them need a value from an earlier one. Nothing here costs money on the free tiers of Neon, Cloudflare and Google Cloud. Adding a custom connector in claude.ai needs a paid Claude plan.

You'll end up with:

- a Neon Postgres database holding the tables,
- a Cloudflare Worker at `https://sprout.<your-subdomain>.workers.dev`,
- a Google OAuth client that the Worker uses to sign students in,
- the connector added in claude.ai, plus the teaching skill uploaded.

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

## 3. Google: the sign-in client

Sprout only asks Google for the student's name and email, which are non-sensitive scopes, so the app doesn't need Google's review.

1. In Google Cloud Console, create a project named `Sprout`, or pick an existing one.
2. Open **Google Auth Platform** (it may be called **OAuth consent screen**) and set it up:
   - **Branding:** app name `Sprout` and your support email. Leave the logo empty, because adding one makes Google want to verify the brand.
   - **Audience:** External.
   - **Data access:** add only `openid`, `.../auth/userinfo.email` and `.../auth/userinfo.profile`.
3. Under **Clients**, create a client of type **Web application**. Add two authorized redirect URIs:
   - `https://sprout.<your-subdomain>.workers.dev/callback`, which must match `PUBLIC_URL` + `/callback` exactly
   - `http://localhost:8787/callback`, for local dev

   Copy the client ID and the client secret.
4. Under **Audience**, press **Publish app** so that anyone with a Google account can sign in. While it's left in Testing, only the test users you list there can sign in.

## 4. Cloudflare: secrets and the real deploy

```sh
npx cf workers secrets update DATABASE_URL --worker sprout --type secret_text          # the pooled Neon string
npx cf workers secrets update GOOGLE_CLIENT_ID --worker sprout --type secret_text
npx cf workers secrets update GOOGLE_CLIENT_SECRET --worker sprout --type secret_text
npm run deploy
```

Each command asks for the value. Paste it at the prompt rather than passing `--text`, which would leave it in your shell history. Secrets go straight to Cloudflare and never into the repo. Commit the `cloudflare.config.ts` change (KV id and `PUBLIC_URL`) if you want the repo to match what's deployed. Neither value is a secret.

## 5. Check that it's up

Replace the URL with yours:

```sh
curl https://sprout.<your-subdomain>.workers.dev/health
# {"name":"sprout","ok":true}

curl https://sprout.<your-subdomain>.workers.dev/.well-known/oauth-authorization-server
# JSON whose authorization_endpoint and token_endpoint start with your URL

curl -i -X POST https://sprout.<your-subdomain>.workers.dev/mcp
# HTTP/2 401, because there's no token yet
```

If the second one shows a URL that isn't yours, `PUBLIC_URL` wasn't set before the last deploy.

## 6. Claude: add the connector

1. In claude.ai, open **Settings > Connectors** and press **Add custom connector**.
2. Name it `Sprout` and give the URL `https://sprout.<your-subdomain>.workers.dev/mcp`. Leave the advanced OAuth fields empty, because Claude registers itself.
3. Press **Connect**. You'll see Sprout's consent page, then Google's sign-in, then you're sent back to claude.ai. Your student row is created on that first sign-in.
4. In a chat, open the tools menu and make sure Sprout is turned on.

## 7. Claude: add the teaching skill

The skill is the teaching recipe. Sprout works without it, but Claude teaches better with it.

```sh
cd skill
zip -r sprout-skill.zip sprout
```

In claude.ai, open **Settings**, find **Skills** (under **Capabilities**), and upload `sprout-skill.zip`. Turn it on.

## 8. Try it

Start a new chat, attach a syllabus or a set of slides, and say something like "add this to Sprout as BSCI151 Unit 3 and start studying". Claude should call `save_course`, then `start_session`, and teach the first bites. "Show my map" calls `show_map`, and the garden card appears in the chat.

## Updating later

After you merge new work:

```sh
git pull
npm ci
DATABASE_URL="<direct string>" npm run migrate   # always before the deploy
npm run deploy
```

Run the migrations first, because new code may expect new columns or tables.

## When something goes wrong

- **Google says `redirect_uri_mismatch`:** the redirect URI in the Google client has to be exactly `PUBLIC_URL` + `/callback`, with `https` and no trailing slash.
- **Google says the app is in testing or access is blocked:** publish the app (step 3.4) or add the account as a test user.
- **claude.ai says it couldn't connect:** check the three `curl` commands in step 5. Then run `npx cf observability tail --worker sprout` and press Connect again, to watch the Worker's logs live.
- **A tool answers with a database error:** the migrations probably haven't run against this database. Run step 1.3 again, and check that `DATABASE_URL` in Cloudflare is the pooled string for the same Neon project.
- **You want to start over:** forgetting a course in Sprout only hides it. To wipe everything, create a new Neon database, run step 1.3 against it, and point the `DATABASE_URL` secret at its pooled string. To sign everyone out, create a new KV namespace and put its id in `cloudflare.config.ts`.

## Local development

```sh
cp .dev.vars.example .dev.vars   # fill in the direct Neon string and the Google client
npm run dev                      # http://localhost:8787
```

To try it in claude.ai while it runs locally, you need a public https tunnel to port 8787, with `PUBLIC_URL` and the Google redirect URI set to the tunnel's address.
