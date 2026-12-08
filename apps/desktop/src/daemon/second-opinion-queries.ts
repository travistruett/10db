import {
  SecondOpinionBody,
  type ChatId,
  type SecondOpinionAgainInput,
  type SecondOpinionId,
  type SecondOpinionPatch,
} from '@10db/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { readJson } from './client';
import { conversationKeys } from './conversation-queries';
import { useDaemon } from './provider';

// Second opinions (spec "M3: Second Opinion"): every call answers the opinion's body, which is also the
// conversation item the card draws, so a settled call refetches the conversations.

function useOpinionMutation<Input>(
  call: (input: Input) => Promise<SecondOpinionBody>,
): ReturnType<typeof useMutation<SecondOpinionBody, Error, Input>> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: call,
    onSettled: () => void queryClient.invalidateQueries({ queryKey: conversationKeys.all }),
  });
}

/** Opens (or returns) the chat's Draft at once; the session's agent is asked to write its brief meanwhile. */
export function useOpenSecondOpinion() {
  const { client } = useDaemon();
  return useOpinionMutation(async (chatId: ChatId) =>
    readJson(
      await client.chats[':chatId']['second-opinions'].draft.$post({ param: { chatId } }),
      SecondOpinionBody,
    ),
  );
}

/** Saves what the builder changed in a Draft. */
export function usePatchSecondOpinion() {
  const { client } = useDaemon();
  return useOpinionMutation(
    async ({ id, ...patch }: SecondOpinionPatch & { readonly id: SecondOpinionId }) =>
      readJson(
        await client['second-opinions'][':id'].$patch({ param: { id }, json: patch }),
        SecondOpinionBody,
      ),
  );
}

/** Sends the Draft: the one call that lets anything leave the Mac. */
export function useAskSecondOpinion() {
  const { client } = useDaemon();
  return useOpinionMutation(async (id: SecondOpinionId) =>
    readJson(
      await client['second-opinions'][':id'].ask.$post({ param: { id } }),
      SecondOpinionBody,
    ),
  );
}

/** Cancels a Draft or a running opinion. */
export function useCancelSecondOpinion() {
  const { client } = useDaemon();
  return useOpinionMutation(async (id: SecondOpinionId) =>
    readJson(
      await client['second-opinions'][':id'].cancel.$post({ param: { id } }),
      SecondOpinionBody,
    ),
  );
}

/** Asks the same reviewer again, with a follow-up question when the builder wrote one. */
export function useAskSecondOpinionAgain() {
  const { client } = useDaemon();
  return useOpinionMutation(
    async ({ id, ...json }: SecondOpinionAgainInput & { readonly id: SecondOpinionId }) =>
      readJson(
        await client['second-opinions'][':id'].again.$post({ param: { id }, json }),
        SecondOpinionBody,
      ),
  );
}
