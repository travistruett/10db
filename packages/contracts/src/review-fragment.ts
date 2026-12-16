/** The canonical named fragment a review link carries. */
export function reviewFragment(value: string): string {
  return `#s=${encodeURIComponent(value)}`;
}

/** A canonical named fragment, or the raw fragment already-issued links carried. */
export function readReviewFragment(hash: string): string {
  const fragment = hash.startsWith('#') ? hash.slice(1) : hash;
  if (fragment === '') return '';
  const named = new URLSearchParams(fragment).get('s');
  if (named !== null) return named;
  try {
    return decodeURIComponent(fragment);
  } catch {
    return '';
  }
}
