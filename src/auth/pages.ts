import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';

/** Escapes text for HTML. Client names and hosts come from whoever registered the client. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

const STYLE = `
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 30rem; margin: 3rem auto; padding: 0 1rem; color: #1d2b1f; }
  h1 { font-size: 1.4rem; }
  .box { border: 1px solid #cfdccf; border-radius: 12px; padding: 1rem 1.25rem; }
  .warn { background: #fff4e0; border-radius: 8px; padding: .5rem .75rem; }
  button { font: inherit; padding: .55rem 1.1rem; border-radius: 8px; border: 1px solid #2f6b3a; cursor: pointer; }
  .allow { background: #2f6b3a; color: #fff; }
  .deny { background: #fff; color: #2f6b3a; }
  @media (prefers-color-scheme: dark) {
    body { background: #121a14; color: #e4ede5; } .box { border-color: #2e4233; }
    .warn { background: #3a2f18; } .deny { background: transparent; color: #9fd4a8; }
  }`;

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title><style>${STYLE}</style></head>
<body>${body}</body></html>`;
}

/**
 * The page that asks "may this app use your Sprout account?" before Google
 * sign-in. It names the app and where access is sent, so a stranger's app
 * can't quietly ride on someone's Google session.
 */
export function consentPage(details: ConsentDescription, handle: string): string {
  const name = escapeHtml(details.clientName);
  const origin = details.clientDomain
    ? `Published by <strong>${escapeHtml(details.clientDomain)}</strong>.`
    : 'This app registered itself, so its name is not verified.';
  const loopback = details.redirectIsLoopback
    ? '<p class="warn"><strong>This sends access to an app on your own computer.</strong> Continue only if you just started connecting Sprout from it.</p>'
    : '';
  return page(
    `Connect ${details.clientName} to Sprout`,
    `<h1>Let ${name} use your Sprout account?</h1>
<div class="box">
  <p>${origin} Access will be sent to <strong>${escapeHtml(details.redirectHost)}</strong>.</p>
  ${loopback}
  <p>It will be able to save your courses and study progress, and read them back. Next, you'll sign in with Google. Sprout only gets your name and email address.</p>
  <form method="post" action="/authorize">
    <input type="hidden" name="handle" value="${escapeHtml(handle)}">
    <p><button class="allow" name="decision" value="approve">Allow and continue</button>
       <button class="deny" name="decision" value="deny">Deny</button></p>
  </form>
</div>`,
  );
}

export function errorPage(message: string): string {
  return page(
    'Sprout sign-in problem',
    `<h1>Something went wrong signing in</h1><div class="box"><p>${escapeHtml(message)}</p>
<p>Close this tab and try connecting Sprout again.</p></div>`,
  );
}
