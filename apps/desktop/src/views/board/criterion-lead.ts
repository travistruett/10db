/** Where a criterion's claim can end and its detail start. */
const BREAK = /[,;:](?= )| (?=\()/g;
/** Fewer words than this are a fragment, not a claim, so the next break is taken. */
const FEWEST_WORDS = 4;
/** A sentence that opens on its condition ("With the tunnel down, ...") makes its claim last, so it is left whole. */
const CONDITION_FIRST = /^(?:with|on|if|when|after|before|while|once|in|for|from|by)\b/i;
/** The break is a list's first comma ("a Claude plan, Bedrock, and ..."), and half a list says something else. */
const LIST_GOES_ON = /^, [^,]+, (?:and|or) /;

/**
 * A criterion as its claim and the detail after it, so a list of them can be read by its claims. The two joined are
 * the criterion, word for word; one with no break to take is all claim.
 */
export function criterionLead(line: string): { readonly claim: string; readonly detail: string } {
  if (CONDITION_FIRST.test(line)) return { claim: line, detail: '' };
  for (const { index } of line.matchAll(BREAK)) {
    const claim = line.slice(0, index);
    const detail = line.slice(index);
    if (LIST_GOES_ON.test(detail)) break;
    const quoted = (claim.match(/["“”`]/g)?.length ?? 0) % 2 === 1;
    if (!quoted && claim.split(' ').length >= FEWEST_WORDS) return { claim, detail };
  }
  return { claim: line, detail: '' };
}
