/**
 * The first line of an agent's markdown that says something, as plain words for a closed row: headings, rules
 * and code are passed over, and the marks of a list, bold text, code and links are dropped. Empty when nothing is left.
 */
export function gist(markdown: string): string {
  let fenced = false;
  for (const raw of markdown.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('```')) {
      fenced = !fenced;
      continue;
    }
    if (fenced || line === '' || /^(#{1,6}\s|[-*_]{3,}$|\|)/.test(line)) continue;
    return line
      .replace(/^([-*+]|\d+[.)]|>)\s+/, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\*\*|__|`/g, '');
  }
  return '';
}
