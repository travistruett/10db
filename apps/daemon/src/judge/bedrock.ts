import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { fromIni } from '@aws-sdk/credential-providers';
import { z } from 'zod';
import { isOutboundTransportError } from '../outbound';
import {
  ERROR_DETAIL_CHARS,
  messagesBody,
  messagesNoulsBody,
  parseMessagesNouls,
  parseMessagesResponse,
  scrubbed,
  type MessagesNouls,
  type MessagesQuestion,
} from './anthropic';
import { isTransientStatus, JudgeTransientError } from './transient';
import { JudgeCallError } from './credential';
import type { NoulAnswers } from './noul-questions';
import type { ModelAnswer } from './openrouter';

const BEDROCK_VERSION = 'bedrock-2023-05-31';

export type BedrockClientConfig = NonNullable<
  ConstructorParameters<typeof BedrockRuntimeClient>[0]
>;
export type BedrockClientFactory = (config: BedrockClientConfig) => BedrockRuntimeClient;
const sdkClient: BedrockClientFactory = (config) => new BedrockRuntimeClient(config);

/**
 * A profile's client is kept per profile and region, so the SDK's own credential cache (an SSO token, a
 * `credential_process` result) is shared across decisions instead of redone inside every call's timeout.
 */
const profileClients = new Map<string, BedrockRuntimeClient>();

/** The SDK's error carries the HTTP status here; it is read at the boundary, not cast. */
const SdkErrorMetadata = z.object({ $metadata: z.object({ httpStatusCode: z.number() }) });

/** What a Bedrock call carries, whatever it asks. */
export interface BedrockCall {
  readonly model: string;
  readonly region: string;
  /** Null: sign with `bearerToken`. */
  readonly awsProfile: string | null;
  readonly bearerToken: string | null;
  /** Builds the runtime client; production builds the SDK's own. */
  readonly client?: BedrockClientFactory;
  /** The most requests the SDK makes for this call; its own retry default when absent. */
  readonly maxAttempts?: number;
  readonly signal: AbortSignal;
}

export type BedrockQuestion = MessagesQuestion & BedrockCall;
export type BedrockNouls = MessagesNouls & BedrockCall;

/** One InvokeModel call with Anthropic's choice body (see `invokeBedrock`). */
export async function askBedrock(q: BedrockQuestion): Promise<ModelAnswer> {
  return parseMessagesResponse('Bedrock', q, await invokeBedrock(q, messagesBody(q)));
}

/** Yes/no questions in one InvokeModel call (see `invokeBedrock`). */
export async function askBedrockNouls(q: BedrockNouls): Promise<NoulAnswers> {
  return parseMessagesNouls('Bedrock', q, await invokeBedrock(q, messagesNoulsBody(q)));
}

/**
 * One InvokeModel call on Bedrock's runtime with Anthropic's body. A profile signs with SigV4 through the shared AWS
 * config; a bearer token (a Bedrock API key) goes to the client's `token` option with the bearer scheme preferred,
 * the same path `AWS_BEARER_TOKEN_BEDROCK` takes. Throws JudgeCallError, or what the SDK throws.
 */
async function invokeBedrock(q: BedrockCall, body: Record<string, unknown>): Promise<unknown> {
  const auth =
    q.awsProfile !== null
      ? { credentials: fromIni({ profile: q.awsProfile }) }
      : q.bearerToken !== null
        ? { token: { token: q.bearerToken }, authSchemePreference: ['httpBearerAuth'] }
        : null;
  if (auth === null) throw new JudgeCallError('Bedrock has neither an AWS profile nor a token');
  // Only the SDK's own client for a profile is kept; a bearer token can change, and an injected client is the caller's.
  const keep = q.client === undefined && q.awsProfile !== null;
  const key = `${q.awsProfile ?? ''}|${q.region}|${String(q.maxAttempts ?? '')}`;
  const client =
    (keep ? profileClients.get(key) : undefined) ??
    (q.client ?? sdkClient)({
      region: q.region,
      ...auth,
      ...(q.maxAttempts === undefined ? {} : { maxAttempts: q.maxAttempts }),
    });
  if (keep) profileClients.set(key, client);
  try {
    const result = await client.send(
      new InvokeModelCommand({
        modelId: q.model,
        contentType: 'application/json',
        accept: 'application/json',
        body: JSON.stringify({ anthropic_version: BEDROCK_VERSION, ...body }),
      }),
      { abortSignal: q.signal },
    );
    try {
      return JSON.parse(new TextDecoder().decode(result.body));
    } catch {
      throw new JudgeCallError('Bedrock did not answer with JSON');
    }
  } catch (error) {
    if (error instanceof JudgeCallError || q.signal.aborted) throw error;
    const status = SdkErrorMetadata.safeParse(error).data?.$metadata.httpStatusCode;
    const name = error instanceof Error ? error.name : 'error';
    const message =
      error instanceof Error
        ? `: ${scrubbed(error.message, q.bearerToken).slice(0, ERROR_DETAIL_CHARS)}`
        : '';
    const failed = scrubbed(
      `Bedrock answered ${status === undefined ? '' : `HTTP ${String(status)} `}${name}${message}`,
      q.bearerToken,
    );
    // Throttling, server errors and a connection that dropped with no answer, or mid-answer, may clear. The SDK
    // reports a destroyed HTTP/2 session as a TimeoutError with no code.
    const transient =
      status === undefined || status < 300
        ? isOutboundTransportError(error) || name === 'TimeoutError'
        : isTransientStatus(status);
    throw transient ? new JudgeTransientError(failed, null) : new JudgeCallError(failed);
  } finally {
    if (!keep) client.destroy();
  }
}
