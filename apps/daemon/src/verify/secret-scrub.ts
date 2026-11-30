/**
 * Replaces a secret in a stream of output with its name, `[NAME]`, before the output reaches a log or a tail. A
 * chunk's end that could begin the secret is held back until the next chunk says whether it does.
 */
export interface SecretScrubber {
  /** What of the output so far can be let out. */
  push(chunk: string): string;
  /** What was held back, once the stream has ended. */
  end(): string;
}

export function createSecretScrubber(secret: {
  readonly name: string;
  readonly value: string;
}): SecretScrubber {
  const { value } = secret;
  const mark = `[${secret.name}]`;
  let held = '';
  return {
    push(chunk) {
      const text = (held + chunk).split(value).join(mark);
      // The longest end of the text that is a start of the secret, shorter than the secret itself.
      let keep = Math.min(value.length - 1, text.length);
      while (keep > 0 && !value.startsWith(text.slice(text.length - keep))) keep -= 1;
      held = text.slice(text.length - keep);
      return text.slice(0, text.length - keep);
    },
    end() {
      const rest = held;
      held = '';
      return rest;
    },
  };
}
