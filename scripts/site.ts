/**
 * The two public pages (home and privacy policy), served by pointing a static
 * host at site/. The policy page is rendered from PRIVACY.md so there is one
 * copy of the text: run `npm run site` after editing it.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const inline = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<a href="mailto:$&">$&</a>');

/** Just enough Markdown for PRIVACY.md: headings, paragraphs and flat lists. */
export function markdown(source: string): string {
  return source
    .trim()
    .split(/\n{2,}/)
    .map((block) => {
      const heading = /^(#{1,3}) (.*)$/.exec(block);
      if (heading) return `<h${heading[1]!.length}>${inline(heading[2]!)}</h${heading[1]!.length}>`;
      if (block.startsWith('- ')) {
        return `<ul>\n${block.split('\n').map((line) => `<li>${inline(line.slice(2))}</li>`).join('\n')}\n</ul>`;
      }
      return `<p>${inline(block)}</p>`;
    })
    .join('\n');
}

export function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
body { margin: 0 auto; max-width: 40rem; padding: 2rem 1.25rem 4rem; font: 1rem/1.6 system-ui, sans-serif; color: #1f2a20; background: #f4eadf; }
h1, h2 { font-family: Georgia, serif; font-weight: 500; line-height: 1.25; }
a { color: #0b5d1e; }
</style>
</head>
<body>
${body}
</body>
</html>
`;
}

export const HOME = `# Sprout Learn

Study a course with Claude. Sprout Learn remembers what you know, picks what to review next and shows your progress as a garden.

Attach your syllabus, slides or exam guide, and Claude turns it into a map of the course. Sign in with Google so your progress is there in your next chat.

[How to add it](https://github.com/ArushNo1/sprout#readme)

[Privacy policy](/privacy)

Questions: abodla@umd.edu`;

export function buildSite(privacy: string): Record<'index.html' | 'privacy.html', string> {
  return {
    'index.html': page('Sprout Learn', markdown(HOME)),
    'privacy.html': page('Sprout Learn privacy policy', markdown(privacy)),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = new URL('../', import.meta.url);
  const pages = buildSite(readFileSync(new URL('PRIVACY.md', root), 'utf8'));
  for (const [name, html] of Object.entries(pages)) writeFileSync(new URL(`site/${name}`, root), html);
}
