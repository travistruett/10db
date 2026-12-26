import { askWithin, type AreaNamer } from '../folders';

/**
 * `askWithin`, which answers null for any failure, with what the asker threw kept beside it: the reply and the
 * error decide what the builder is told.
 */
export async function askKeepingError(
  asker: AreaNamer,
  prompt: string,
  ms: number,
  signal: AbortSignal | undefined,
  project: Parameters<typeof askWithin>[4],
): Promise<{ readonly reply: string | null; readonly failure: unknown }> {
  let failure: unknown = null;
  const capture: AreaNamer = async (text, question, on) => {
    try {
      return await asker(text, question, on);
    } catch (error) {
      failure = error;
      throw error;
    }
  };
  const reply = await askWithin(capture, prompt, ms, signal, project);
  return { reply, failure };
}
