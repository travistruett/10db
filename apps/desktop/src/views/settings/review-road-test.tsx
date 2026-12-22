import { ReviewRoadFailure, ReviewRoadTestDto, ReviewRoadWarning } from '@10db/contracts';
import { Stack, Text } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { DaemonRequestError, readJson } from '../../daemon/client';
import { useDaemon } from '../../daemon/provider';
import { reviewRouterKeys } from '../../daemon/review-link-queries';

/** The daemon's words for a refusal; a 403 is a window that isn't this Mac's. */
export function refusalWords(error: Error): string {
  return error instanceof DaemonRequestError && error.status === 403
    ? 'Set this up from the 10db window on the Mac that runs 10db.'
    : error.message;
}

/** Sends one signed request from the router through the tunnel to this Mac. */
export function useRoadTest() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async () => readJson(await client['review-router'].test.$post(), ReviewRoadTestDto),
    onSettled: () => queryClient.invalidateQueries({ queryKey: reviewRouterKeys.all }),
  });
}

function failureWords(failure: ReviewRoadFailure): string {
  switch (failure) {
    case ReviewRoadFailure.RouterUnreachable:
      return "Your link service didn't answer. Check that it is still in your Cloudflare account, then test again.";
    case ReviewRoadFailure.Unauthorized:
      return "Your link service doesn't know this Mac any more. Disconnect, then set up again.";
    case ReviewRoadFailure.TunnelDown:
      return 'The test link got no answer from this Mac in 20 seconds. Test again.';
    case ReviewRoadFailure.TunnelNotReached:
      return "Cloudflare hasn't reached this Mac yet. Right after setup that can take a few minutes. Test again soon.";
    case ReviewRoadFailure.DoorRefused:
      return "This Mac refused the test link: its key isn't the one your link service has. Disconnect, then set up again.";
    case ReviewRoadFailure.CpuLimit:
      return "The password check ran over the free plan's CPU limit. A password sign-in can fail until the account moves to the paid plan.";
  }
}

function warningWords(warning: ReviewRoadWarning, result: ReviewRoadTestDto): string {
  switch (warning) {
    case ReviewRoadWarning.ClockSkew:
      return `Your link service's clock and this Mac's are ${String(Math.abs(result.clockSkewSeconds ?? 0))} seconds apart; a signature is good for 60.`;
    case ReviewRoadWarning.WideToken:
      return "Your link service's Cloudflare token can do more than tunnels and DNS. Give it a narrower one.";
    case ReviewRoadWarning.TokenPolicy:
      return `Your link service's Cloudflare token lacks ${result.missingPolicy ?? 'a policy'}.`;
  }
}

/** What the last test found, with what to do about it. */
export function TestResult({ result }: { readonly result: ReviewRoadTestDto }) {
  return (
    <Stack gap={2}>
      {result.failure === null ? (
        <Text size="xs" c="teal">
          A test link reached this Mac.
        </Text>
      ) : (
        <Text size="xs" c="red">
          {failureWords(result.failure)}
        </Text>
      )}
      {result.warnings.map((warning) => (
        <Text key={warning} size="xs" c="yellow.8">
          {warningWords(warning, result)}
        </Text>
      ))}
    </Stack>
  );
}
