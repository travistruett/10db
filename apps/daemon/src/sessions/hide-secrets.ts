/** `text` with each of `secrets` replaced by `[hidden]`, for an agent that quotes a config value it refuses. */
export function hideSecrets(text: string, secrets: readonly string[]): string {
  let hidden = text;
  // An empty secret would match between every two characters.
  for (const secret of secrets) if (secret !== '') hidden = hidden.replaceAll(secret, '[hidden]');
  return hidden;
}
