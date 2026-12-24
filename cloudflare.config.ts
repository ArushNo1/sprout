import { bindings, defineConfig } from "cf/config";

// Cloudflare Worker config for Sprout. Deploying your own copy? Replace PUBLIC_URL
// and the KV namespace id with yours (see docs/DEPLOY.md).
//
// Secrets (set with `npx cf workers secrets update`, never committed):
//   DATABASE_URL          Neon connection string (pooled)
//   GOOGLE_CLIENT_ID      Google OAuth client (Web application)
//   GOOGLE_CLIENT_SECRET

export default defineConfig({
	worker: {
		name: "sprout-learn",
		compatibilityDate: "2026-12-01",
		// global_fetch_strictly_public: required by the OAuth library for client metadata
		// document fetches (stops them from reaching private or same-zone addresses).
		compatibilityFlags: [
			"nodejs_compat",
			"global_fetch_strictly_public",
		],
		entrypoint: "src/index.ts",
		observability: {
			enabled: true,
		},
		env: {
			// The public https origin the Worker is served from, with no trailing slash.
			PUBLIC_URL: bindings.text("https://sprout-learn.arushno1.workers.dev"),
			// OAuth clients, grants and tokens (stored hashed). Create with:
			//   npx cf kv namespaces create --title sprout-oauth
			OAUTH_KV: bindings.kv({
				id: "d437edfa190c4c1f9e3a7c130f7eceda",
			}),
		},
	},
});
