/** How agents open a text by naming it ("Plan", "Summary: …", "Done. …"), which its row's label has said. */
const NAMES_ITSELF = /^(plan|summary|report|build report|result|done)(:\s*|\s*[.–—-]+\s+|\s*$)/i;

/**
 * The first line of an agent's markdown that says something, as plain words for a closed row: headings, rules,
 * code and the text's own name are passed over, and the marks of a list, bold text, code and links are dropped. Empty when nothing is left.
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
    const words = line
      .replace(/^([-*+]|\d+[.)]|>)\s+/, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\*\*|__|`/g, '');
    const said = words.replace(NAMES_ITSELF, '');
    // What followed the name began mid-sentence; a line of its own keeps its case ("iOS build fixed").
    if (said !== '') return said === words ? words : said.charAt(0).toUpperCase() + said.slice(1);
  }
  return '';
}
