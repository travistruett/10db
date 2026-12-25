import { AccountKind } from '@10db/contracts';
import { z } from 'zod';
import { systemClock } from '../src/clock';
import type { StateStore } from '../src/events';
import { createJudge, type Judge, type JudgeCredential } from '../src/judge';
import { silentLogger } from '../src/log';

const Env = z.object({
  OPENROUTER_API_KEY: z.string().min(1).optional(),
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  AWS_PROFILE: z.string().min(1).optional(),
  AWS_REGION: z.string().min(1).optional(),
});

/** The credential a replay asks the judge with: the first the environment names, or null for none. */
export function judgeCredentialFromEnv(source: NodeJS.ProcessEnv): JudgeCredential | null {
  const env = Env.parse(source);
  if (env.OPENROUTER_API_KEY !== undefined)
    return { kind: AccountKind.OpenRouter, key: env.OPENROUTER_API_KEY };
  if (env.ANTHROPIC_API_KEY !== undefined)
    return { kind: AccountKind.AnthropicApiKey, key: env.ANTHROPIC_API_KEY };
  if (env.AWS_PROFILE !== undefined && env.AWS_REGION !== undefined)
    return {
      kind: AccountKind.Bedrock,
      region: env.AWS_REGION,
      awsProfile: env.AWS_PROFILE,
      bearerToken: null,
    };
  return null;
}

/** A live judge on that credential, for a replay's calls only. */
export function replayJudge(state: StateStore, credential: JudgeCredential): Judge {
  return createJudge({
    state,
    clock: systemClock,
    fetch,
    readCredential: () => Promise.resolve(credential),
    decisionModelIds: () => null,
    off: false,
    logger: silentLogger,
  });
}
