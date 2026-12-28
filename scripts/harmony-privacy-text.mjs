import assert from 'node:assert/strict';

const entities = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
};
const brk = '\u0000';

// public/privacy.html is the single source of truth for the policy text. The
// HarmonyOS first-launch consent screen renders this plain-text projection so
// the bundled copy can never drift from the published one.
export function privacyHtmlToText(html) {
  const body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1];
  assert.ok(body, 'public/privacy.html must contain a <body>');
  const lines = body
    .replace(
      /<a\s+[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi,
      (_match, href, label) => {
        const text = label.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
        return text === href ? href : `${text}（${href}）`;
      },
    )
    .replace(/<li[^>]*>\s*/gi, `${brk}• `)
    .replace(/<h2[^>]*>/gi, brk)
    .replace(/<br\s*\/?>/gi, brk)
    .replace(/<\/(h1|h2|h3|p|li|ul)>/gi, brk)
    .replace(/<[^>]+>/g, '')
    .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (match) => entities[match])
    .split(brk)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const blocks = [];
  for (const line of lines) {
    const previous = blocks.at(-1);
    if (line.startsWith('• ') && previous?.startsWith('• '))
      blocks[blocks.length - 1] = `${previous}\n${line}`;
    else blocks.push(line);
  }
  const text = blocks.join('\n\n');
  assert.match(text, /隐私政策/, 'privacy text lost its title');
  assert.match(text, /一、/, 'privacy text lost its numbered sections');
  return `${text}\n`;
}
