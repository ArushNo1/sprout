import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';

/** Everything the Worker gets from cloudflare.config.ts and its secrets. */
export interface Env {
  /** Public https origin, e.g. https://sprout.example.com (no trailing slash). */
  PUBLIC_URL: string;
  /** Neon connection string (pooled). Secret. */
  DATABASE_URL: string;
  /** Google OAuth client for the "Sign in with Google" step. Secrets. */
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  /** Where the OAuth library keeps clients, grants and tokens (hashed). */
  OAUTH_KV: KVNamespace;
  /** Added by the OAuth library at runtime for the sign-in pages. */
  OAUTH_PROVIDER: OAuthHelpers;
}

/** What a Sprout access token carries, encrypted, to every MCP request. */
export interface SproutProps {
  studentId: string;
}
