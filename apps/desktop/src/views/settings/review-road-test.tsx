import { ReviewRoadFailure, ReviewRoadTestDto, ReviewRoadWarning } from '@10db/contracts';
import { Anchor, Stack, Text } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { readJson } from '../../daemon/client';
import { useDaemon } from '../../daemon/provider';
import { reviewRouterKeys } from '../../daemon/review-link-queries';
import { openSignInPage } from '../../desktop/tauri';
import { useMacName } from '../../hosts/remote-host';
import { showPageNotOpened } from '../../shell/page-not-opened';

/** The written steps for the link service, on GitHub. */
export const STEPS_GUIDE =
  'https://github.com/travistruett/10db/blob/main/docs/review-router-setup.md';
const DEPLOY_STEP = `${STEPS_GUIDE}#when-10db-says-reviewers-still-see-an-older-page`;
const TOKEN_STEP = `${STEPS_GUIDE}#4-the-narrow-token-for-the-router-make-it-before-the-deploy`;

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

function failureWords(failure: ReviewRoadFailure, mac: string): string {
  switch (failure) {
    case ReviewRoadFailure.RouterUnreachable:
      return "Your link service didn't answer. Check that it is still in your Cloudflare account, then test again.";
    case ReviewRoadFailure.Unauthorized:
      return `Your link service doesn't know ${mac} any more. Disconnect, then set up again.`;
    case ReviewRoadFailure.TunnelDown:
      return `The test link got no answer from ${mac} in 20 seconds. Test again.`;
    case ReviewRoadFailure.TunnelNotReached:
      return `Cloudflare hasn't reached ${mac} yet. Right after setup that can take a few minutes. Test again soon.`;
    case ReviewRoadFailure.DoorRefused:
      return `The test link was refused: the key on ${mac} isn't the one your link service has. Disconnect, then set up again.`;
    case ReviewRoadFailure.CpuLimit:
      return "The password check ran over the free plan's CPU limit. A password sign-in can fail until the account moves to the paid plan.";
  }
}

function warningWords(warning: ReviewRoadWarning, result: ReviewRoadTestDto, mac: string): string {
  switch (warning) {
    case ReviewRoadWarning.ClockSkew:
      return `Your link service's clock and ${mac}'s are ${String(Math.abs(result.clockSkewSeconds ?? 0))} seconds apart; a signature is good for 60.`;
    case ReviewRoadWarning.WideToken:
      return 'One thing to tighten: the Cloudflare token your link service uses can do more than links need. It could also change the other programs in that account.';
    case ReviewRoadWarning.TokenPolicy:
      return `Your link service's Cloudflare token lacks ${result.missingPolicy ?? 'a policy'}.`;
  }
}

/** Opens a step of the setup guide. */
function GuideLink({ url, children }: { readonly url: string; readonly children: string }) {
  return (
    <Anchor
      size="xs"
      component="button"
      type="button"
      onClick={() => {
        openSignInPage(url).catch(() => {
          showPageNotOpened(url);
        });
      }}
    >
      {children}
    </Anchor>
  );
}

/** Shown while the deployed link service is older than this 10db. Links work all the same. */
export function OlderRouterLine() {
  return (
    <Text size="xs" c="yellow.8">
      Reviewers still see an older page than this 10db has. Deploying your link service again
      updates it. <GuideLink url={DEPLOY_STEP}>Show How to Deploy It</GuideLink>
    </Text>
  );
}

export function TestResult({ result }: { readonly result: ReviewRoadTestDto }) {
  const mac = useMacName();
  return (
    <Stack gap={2}>
      {result.failure === null ? (
        <Text size="xs" c="teal">
          {`A test link reached ${mac}.`}
        </Text>
      ) : (
        <Text size="xs" c="red">
          {failureWords(result.failure, mac)}
        </Text>
      )}
      {result.warnings.map((warning) => (
        <Text key={warning} size="xs" c="yellow.8">
          {warningWords(warning, result, mac)}
          {warning === ReviewRoadWarning.ClockSkew ? null : (
            <>
              {' '}
              <GuideLink url={TOKEN_STEP}>Show How to Fix It</GuideLink>
            </>
          )}
        </Text>
      ))}
    </Stack>
  );
}
