/**
 * A path of this machine: an error 10db passes on can carry one. A space carries it on when the next word
 * holds a slash, as in "Application Support/10db", unless a colon comes first, as in a URL.
 */
const MACHINE_PATH =
  /(?<![\w.-])\/(?:Users|Volumes|home|opt|private|var|tmp)\/[^\s'"`,;)]*(?: [^\s'"`,;)/:]*\/[^\s'"`,;)]*)*/g;

/** The text with each path of this machine left out. */
export const clean = (text: string): string => text.replace(MACHINE_PATH, '<local path>');
