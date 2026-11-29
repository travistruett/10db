const FENCE = /^\s*(`{3,}|~{3,})/;
const OPENS_BLOCK_COMMENT = /^\s*<!--/;

/**
 * Markdown without its block-level HTML comments, as Claude Code strips them from a memory file: a line
 * that opens with `<!--` is dropped through the line holding its `-->`. A comment inside a code fence, or
 * one that opens mid-line, stays.
 */
export function stripBlockComments(text: string): string {
  const kept: string[] = [];
  let fence: string | null = null;
  let inComment = false;
  for (const line of text.split('\n')) {
    if (inComment) {
      if (line.includes('-->')) inComment = false;
      continue;
    }
    const marker = FENCE.exec(line)?.[1];
    if (fence !== null) {
      if (marker?.startsWith(fence) === true)
        fence = null;
      kept.push(line);
      continue;
    }
    if (marker !== undefined) {
      fence = marker;
      kept.push(line);
      continue;
    }
    if (OPENS_BLOCK_COMMENT.test(line)) {
      const close = line.indexOf('-->', line.indexOf('<!--') + 4);
      if (close === -1) inComment = true;
      else if (line.slice(close + 3).trim() !== '') kept.push(line.slice(close + 3));
      continue;
    }
    kept.push(line);
  }
  return kept.join('\n');
}
