import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';

/** Escapes text for HTML. Client names and hosts come from whoever registered the client. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

/** Claude's own web hosts. Access sent here goes to Claude, so the page can just say "Claude". */
const CLAUDE_HOSTS = new Set(['claude.ai', 'claude.com', 'www.claude.ai', 'www.claude.com']);

/** The young plant from the plugin icon, drawn small. */
const LOGO = `<svg class="logo" viewBox="0 0 64 64" width="56" height="56" aria-hidden="true">
<rect width="64" height="64" rx="14" fill="#f4eadf"/>
<ellipse cx="32" cy="50" rx="22" ry="6" fill="#dccbb2"/>
<path d="M32 48 Q29 32 33 17" stroke="#0b6122" stroke-width="3" fill="none" stroke-linecap="round"/>
<path d="M31 34 C27 27 20 28 17 33 C22 36 27 36 31 34Z" fill="#0b6122"/>
<path d="M33 27 C37 21 44 21 46 25 C42 29 37 29 33 27Z" fill="#0b6122"/>
<path d="M33 17 C30 11 25 12 25 15 C26 19 30 19 33 17Z M33 17 C36 11 41 12 41 15 C40 19 36 19 33 17Z" fill="#4e8a5e"/>
</svg>`;

const STYLE = `
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 26rem; margin: 0 auto; padding: 3rem 1.25rem; color: #1d2b1f; background: #fbf8f3; }
  .logo { display: block; margin-bottom: 1rem; }
  h1 { font-size: 1.4rem; line-height: 1.3; margin: 0 0 .75rem; }
  p { margin: 0 0 .75rem; }
  .note { background: #fff4e0; border-radius: 8px; padding: .6rem .8rem; }
  .actions { display: flex; flex-direction: column; gap: .5rem; margin-top: 1.5rem; }
  button { font: inherit; font-weight: 600; padding: .75rem 1rem; border-radius: 10px; cursor: pointer; width: 100%; }
  .allow { background: #2f6b3a; color: #fff; border: 1px solid #2f6b3a; }
  .deny { background: transparent; color: #2f6b3a; border: 1px solid transparent; }
  @media (prefers-color-scheme: dark) {
    body { background: #121a14; color: #e4ede5; } .note { background: #3a2f18; }
    .deny { color: #9fd4a8; }
  }`;

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title><style>${STYLE}</style></head>
<body>${LOGO}${body}</body></html>`;
}

/** Who is asking, in words a student understands, and whether to warn them. */
function asker(details: ConsentDescription): { name: string; warning: string } {
  const host = details.redirectHost;
  if (CLAUDE_HOSTS.has(host)) return { name: 'Claude', warning: '' };
  const name = escapeHtml(details.clientDomain ?? details.clientName);
  if (details.redirectIsLoopback) {
    return {
      name,
      warning: `<p class="note">This connects an app on your own computer. Only continue if you just started connecting Sprout Learn from it.</p>`,
    };
  }
  return {
    name,
    warning: `<p class="note">Your Sprout Learn access goes to <strong>${escapeHtml(host)}</strong>. Only continue if you started connecting from there.</p>`,
  };
}

/**
 * The page before Google sign-in. For Claude it reads as one plain question.
 * For any other app it also names where access goes, so a stranger's app
 * can't quietly ride on someone's Google session.
 */
export function consentPage(details: ConsentDescription, handle: string): string {
  const { name, warning } = asker(details);
  return page(
    'Connect Sprout Learn',
    `<h1>Connect Sprout Learn to ${name}</h1>
<p>Sprout Learn saves your courses and study progress, so ${name} can pick up where you left off in any chat.</p>
${warning}
<p>Next, you'll sign in with Google. Sprout Learn only gets your name and email.</p>
<form method="post" action="/authorize" class="actions">
  <input type="hidden" name="handle" value="${escapeHtml(handle)}">
  <button class="allow" name="decision" value="approve">Continue with Google</button>
  <button class="deny" name="decision" value="deny">Cancel</button>
</form>`,
  );
}

export function errorPage(message: string): string {
  return page(
    'Sprout Learn sign-in problem',
    `<h1>Sprout Learn couldn't finish signing you in</h1><p>${escapeHtml(message)}</p>
<p>Close this tab and connect Sprout Learn again from Claude.</p>`,
  );
}
