import {
  ImageFormat,
  type ChatDto,
  type ChatId,
  type Effort,
  type NestedKnows,
  type ProjectId,
  type ProjectViewDto,
  type ShapeFileDto,
} from '@10db/contracts';
import { Alert, Box, Button, Container, Group, Select, Text, Title } from '@mantine/core';
import { useElementSize } from '@mantine/hooks';
import { useEffect, useRef, useState } from 'react';
import { Composer } from '../../conversation/composer';
import { addFiles } from '../../conversation/dropped-files';
import { focusAtEnd } from '../../conversation/focus-at-end';
import { ContentWidth } from '../../shell/content-width';
import { useFrameSlots } from '../../shell/frame-slots';
import { composerPhase } from '../../conversation/composer-phase';
import {
  afterFailedSend,
  afterSend,
  applyDraftChange,
  type Draft,
  EMPTY_DRAFT,
  hasContent,
  type DraftChange,
} from '../../conversation/drafts';
import { ModelMenu } from '../../conversation/model-menu';
import { useDictationTidy } from '../../daemon/dictation-queries';
import { useChat, useChatModels, useCreateChat, useShowPlan } from '../../daemon/chat-queries';
import { useUploadChatFile } from '../../daemon/shape-queries';
import { dropNotes } from './plan/drop-notes';
import { PlanSide } from './plan/plan-side';
import { planChoice, usePlanOpen } from './plan/plan-choice';
import type { FreshTab as FreshTabState } from './fresh-tabs';
import { NestedStart } from './nested-start';
import { DROP_AREA, PLANNING_PLACEHOLDER } from './plan/plan-words';
import { AttachedChips } from './attached-chips';
import { attachedFiles, heldFiles, useWaitingFiles } from './attached-files';
import { PlanChip } from './session-strip';
import { PickUpPlan, PlanFromLinear, Starter, StarterRow } from './fresh-starters';
import { draftKey, sessionDrafts, useSessionDraft, type SendRequest } from './session-drafts';
import classes from './fresh-tab.module.css';

// Sessions UI spec §6.2: a tab that is not yet a chat. The chat is made at the first `@` or
// the first send, whichever comes first, and the tab is then replaced by it. A send that fails after the
// chat exists goes again from the chat's tab, so it never makes a second one.

/** A query's `@` is open when it ends the text and starts a word. */
const OPEN_MENTION = /(^|\s)@\S*$/u;

/** Under 640 px the composer's hint goes (sessions UI spec §7.11). */
const NARROW_PX = 640;

/** What a session that does not exist yet can promise to take as a picture: the daemon checks the bytes. */
const PICTURE_FORMATS = Object.values(ImageFormat);

/** The first message Plan from a Document sends with the picked files. */
const READ_THESE = 'Read these and help me turn them into work.';

export interface FreshTabProps {
  readonly tab: FreshTabState;
  /** Where the chat made from this tab goes among the open ones: the top of its project. */
  readonly tabPosition: number;
  readonly projects: readonly ProjectViewDto[];
  /** The open sessions, for Pick Up a Plan. */
  readonly chats: readonly ChatDto[];
  readonly onPickUp: (chatId: ChatId) => void;
  readonly onProject: (projectId: ProjectId) => void;
  /** Before the first message, whether the session starts with a Plan. */
  readonly onPlan: (on: boolean) => void;
  readonly onModel: (model: string | null, effort: Effort | null) => void;
  /** On a tab that is to be nested, what the session starts with of its parent's conversation. */
  readonly onKnows: (knows: NestedKnows) => void;
  /** The chat exists: the screen replaces this tab with it and, when `send` is set, sends the draft there. */
  readonly onChatMade: (chat: ChatDto, send: SendRequest | null) => void;
}

export function FreshTab({
  tab,
  tabPosition,
  projects,
  chats,
  onPickUp,
  onProject,
  onModel,
  onKnows,
  onPlan,
  onChatMade,
}: FreshTabProps) {
  const project = projects.find((p) => p.id === tab.projectId);
  const name = project?.name ?? 'this project';
  // The tab's own width, not the window's; an unmeasured tab reads 0 and is not narrow.
  const { ref: sizeRef, width } = useElementSize();
  const narrow = width > 0 && width < NARROW_PX;
  const [draft, setDraft] = useSessionDraft(draftKey.fresh(tab.id));
  const models = useChatModels(tab.projectId);
  const tidy = useDictationTidy(tab.projectId);
  const parent = useChat(tab.parent?.chatId ?? null).data;
  // A nested tab opens on its parent's model, which the account may no longer offer.
  const offered = models.data?.offered.some((m) => m.model === tab.model) === true;
  const picked = tab.parent === null || offered ? tab.model : null;
  const create = useCreateChat();
  const upload = useUploadChatFile();
  const showPlan = useShowPlan();
  const { listFirst } = useFrameSlots();
  const picker = useRef<HTMLInputElement>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  // Files dropped before the session exists: kept until it does, after a failed create and across a tab switch.
  const held = useWaitingFiles(heldFiles, tab.id);
  const planOpen = usePlanOpen(tab.id, tab.plan);
  // A tab that opens with the panel on (⌘⇧N, the switch) shows it until the builder closes it.
  useEffect(() => {
    if (tab.plan && planChoice.get(tab.id) === null) planChoice.set(tab.id, true);
  }, [tab.id, tab.plan]);
  // `typed` is the sent draft as the input held it, before its mentions were read.
  const retry = useRef<{ send: SendRequest | null; typed?: Draft; plan: boolean } | null>(null);
  const input = useRef<HTMLTextAreaElement | HTMLInputElement>(null);
  // The chat being made, shared by an `@` and a send that come together, so there is only ever one.
  const making = useRef<{
    promise: Promise<ChatDto>;
    want: { send: SendRequest | null; plan: boolean };
  } | null>(null);

  // On the phone that would open the keyboard over the project and the ways in.
  useEffect(() => {
    if (!listFirst) focusAtEnd(input.current);
  }, [tab.id, listFirst]);

  // A second send, pick or `@` while the session is being made joins it, so there is only ever one session.
  // Files not yet in a session stay held, so a create that failed still has them when the next send or `@`
  // starts one, and none is held twice. Nothing is sent by a drop: the files go up when the session is made and
  // travel with the message, or wait in the session for the next one.
  const hold = (files: readonly File[]): void => {
    heldFiles.change(tab.id, (now) => [...now, ...files.filter((file) => !now.includes(file))]);
  };
  const ensureChat = (
    send: SendRequest | null,
    files: readonly File[] = [],
    plan = false,
    typed: Draft | undefined = send?.draft,
  ): Promise<ChatDto> => {
    hold(files);
    // What a failed create asks for again: Try Again repeats the send and the explicit plan.
    if (send !== null || plan)
      retry.current = { send, plan, ...(typed === undefined ? {} : { typed }) };
    if (making.current !== null) {
      making.current.want.send ??= send;
      making.current.want.plan ||= plan;
      return making.current.promise;
    }
    const want = { send, plan };
    const promise = create
      .mutateAsync({
        projectId: tab.projectId,
        // A nested session left without a model takes its parent's, so the default is named.
        model: picked ?? (tab.parent === null ? null : (models.data?.default ?? null)),
        effort: tab.effort,
        tabPosition,
        ...(tab.parent === null ? {} : { parent: tab.parent }),
        ...(tab.plan || want.plan ? { plan: true } : {}),
      })
      .then(async (made) => {
        const reasons: string[] = [];
        let chat = made;
        // A session whose plan was asked for after it was made (an `@` made it first) gets the plan now; the
        // session stands even when that fails.
        if (want.plan && made.planId === null) {
          try {
            chat = await showPlan.mutateAsync(made.id);
          } catch (error) {
            reasons.push(
              `Couldn't show the Plan: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
        const kept: ShapeFileDto[] = [];
        // Files held until now, including any dropped while the session was being made, and any dropped meanwhile.
        const sent = new Set<File>();
        for (let next = heldFiles.get(tab.id); next.length > 0;) {
          for (const file of next) sent.add(file);
          reasons.push(
            ...(await addFiles(next, sent.size - next.length, {
              upload: async (file) => {
                const stored = await upload.mutateAsync({ chatId: chat.id, file });
                kept.push(stored);
                return stored;
              },
            })),
          );
          next = heldFiles.get(tab.id).filter((f) => !sent.has(f));
        }
        dropNotes.leave(chat.id, reasons);
        // A tab that opened with the panel on keeps it as the builder left it; an explicit plan opens it.
        if (tab.plan || want.plan) planChoice.set(chat.id, planChoice.get(tab.id) ?? true);
        retry.current = null;
        // The chat's tab takes the files and sends them with its next message.
        attachedFiles.change(chat.id, (now) => [...now, ...kept]);
        heldFiles.change(tab.id, () => []);
        onChatMade(chat, want.send === null ? null : { draft: want.send.draft });
        return chat;
      })
      .finally(() => {
        making.current = null;
      });
    making.current = { promise, want };
    return promise;
  };

  const failed = (error: unknown): void => {
    setCreateError(error instanceof Error ? error.message : String(error));
  };

  const changeDraft = (change: DraftChange): void => {
    const next = applyDraftChange(sessionDrafts.get(draftKey.fresh(tab.id)), change);
    setDraft(next);
    setCreateError(null);
    if (!OPEN_MENTION.test(next.text)) return;
    ensureChat(null).catch(failed);
  };

  const tryAgain = (): void => {
    setCreateError(null);
    const again = retry.current;
    // A send that was asked for goes again as it was; a plain make leaves the draft for the builder to send.
    const sent = again?.typed;
    // The failed send put its words back in the input, so they leave it again, as they do on Send.
    const key = draftKey.fresh(tab.id);
    if (sent !== undefined) sessionDrafts.set(key, afterSend(sessionDrafts.get(key), sent));
    ensureChat(again?.send ?? null, [], again?.plan ?? false, sent).catch((error: unknown) => {
      if (sent !== undefined) sessionDrafts.set(key, afterFailedSend(sessionDrafts.get(key), sent));
      failed(error);
    });
  };

  const bring = (files: File[]): void => {
    setCreateError(null);
    hold(files);
  };

  const switchPlan = (): void => {
    if (!tab.plan) planChoice.set(tab.id, true);
    onPlan(!tab.plan);
  };

  const own = composerPhase({
    state: 'idle_cold',
    hasText: hasContent(draft),
    steer: 'inject',
    project: name,
    fresh: true,
    narrow: narrow,
  });
  const phase = tab.parent === null ? own : { ...own, placeholder: 'What should this session do?' };
  const chosen = create.isPending;

  const composer = (
    <Composer
      tidy={tidy}
      draft={draft}
      onDraft={changeDraft}
      capabilities={{ images: PICTURE_FORMATS }}
      phase={tab.plan ? { ...phase, placeholder: PLANNING_PLACEHOLDER } : phase}
      disabledReason={null}
      error={null}
      // The alert under the composer says why, once, and offers Try Again.
      onFailure={setCreateError}
      inputRef={input}
      {...(tab.parent === null ? { onShiftTab: switchPlan } : {})}
      uploads={{
        onFiles: bring,
        refused: [],
        onDismiss: () => undefined,
        pictures: tab.plan ? 'plan' : 'message',
        area: DROP_AREA,
      }}
      modelControl={
        models.data === undefined ? null : (
          <ModelMenu
            offered={models.data.offered}
            default={models.data.default}
            picked={picked}
            effort={tab.effort}
            busy={false}
            pending={chosen}
            onPick={onModel}
          />
        )
      }
      onSend={async (sent) => {
        await ensureChat({ draft: sent }, [], false, draft);
      }}
      onStop={() => undefined}
      onRedo={() => undefined}
    />
  );
  const starters = (
    <StarterRow>
      <Starter
        title="Plan from a Document"
        line="Feedback, a spec or mock-ups. Ends as a goal and tasks."
        disabled={chosen}
        onClick={() => picker.current?.click()}
      />
      {project === undefined ? null : <PlanFromLinear project={project} />}
      <PickUpPlan chats={chats} projects={projects} onPick={onPickUp} />
    </StarterRow>
  );
  const documentPicker = (
    <input
      ref={picker}
      type="file"
      multiple
      hidden
      aria-label="Choose documents"
      onChange={(event) => {
        const files = [...(event.currentTarget.files ?? [])];
        event.currentTarget.value = '';
        if (files.length === 0) return;
        setCreateError(null);
        planChoice.set(tab.id, true);
        onPlan(true);
        ensureChat({ draft: { ...EMPTY_DRAFT, text: READ_THESE } }, files, true).catch(failed);
      }}
    />
  );
  const chips = (
    <AttachedChips
      files={held.map((file, index) => ({
        id: `${String(index)}-${file.name}`,
        name: file.name,
      }))}
      onDetach={(chip) => {
        const at = held.findIndex((file, index) => `${String(index)}-${file.name}` === chip.id);
        if (at < 0) return;
        heldFiles.change(tab.id, (now) => now.filter((_, index) => index !== at));
      }}
    />
  );
  const failure =
    createError === null ? null : (
      <Alert color="red" mt="sm" py={6} role="alert">
        <Group justify="space-between" wrap="nowrap">
          <Text size="sm">{createError}</Text>
          <Button size="compact-xs" variant="default" loading={chosen} onClick={tryAgain}>
            Try Again
          </Button>
        </Group>
      </Alert>
    );
  const nestedStart =
    tab.parent === null ? null : (
      <NestedStart parent={parent} knows={tab.parent.knows} disabled={chosen} onKnows={onKnows} />
    );

  // The phone keeps the composer at the thumb and the keyboard, with the project and the ways in above it.
  if (listFirst)
    return (
      <div ref={sizeRef} className={classes['phone']}>
        <div className={classes['start']}>
          {tab.parent === null ? (
            <>
              <Title order={2} size={22} fw={600}>
                What are we working on?
              </Title>
              <Select
                label="Project"
                size="md"
                allowDeselect={false}
                disabled={chosen}
                data={projects.map((p) => ({ value: p.id, label: p.name }))}
                value={tab.projectId}
                onChange={(value) => {
                  const next = projects.find((p) => p.id === value);
                  if (next !== undefined) onProject(next.id);
                }}
              />
              {starters}
            </>
          ) : (
            nestedStart
          )}
        </div>
        <div className={classes['foot']}>
          {failure}
          {chips}
          {composer}
          {tab.parent !== null ? null : (
            <div className={classes['plan']}>
              <PlanChip open={tab.plan} onToggle={switchPlan} pending={chosen} />
            </div>
          )}
        </div>
        {documentPicker}
      </div>
    );

  const conversation = (
    <Box style={{ flex: 1, minWidth: 0, minHeight: 0, overflowY: 'auto' }}>
      <Container size={ContentWidth.Reading} px="md" pt="12vh" pb="xl">
        {tab.parent === null ? (
          <>
            <Group gap="sm" mb="sm" wrap="wrap">
              <Select
                aria-label="Project"
                placeholder="Find a project"
                size="xs"
                w={220}
                searchable
                allowDeselect={false}
                disabled={chosen}
                data={projects.map((p) => ({ value: p.id, label: p.name }))}
                value={tab.projectId}
                onChange={(value) => {
                  const next = projects.find((p) => p.id === value);
                  if (next !== undefined) onProject(next.id);
                }}
              />
            </Group>
            <Title order={2} size={20} fw={600} mb={4}>
              What are we working on?
            </Title>
            <Text size="sm" c="dimmed" mb="md">
              Talk it through, or bring something in. When it turns into work, the tasks show up
              beside the conversation.
            </Text>
          </>
        ) : (
          nestedStart
        )}
        <Box mx="calc(var(--mantine-spacing-md) * -1)">{composer}</Box>
        {tab.parent !== null ? null : starters}
        {documentPicker}
        {chips}
        {tab.parent !== null ? null : (
          // The chip's overhang (`.toggle`) is given back, so its fill ends at the starters' edge while it is on.
          <Group justify="flex-end" mt="md" pr={6}>
            <PlanChip open={tab.plan} onToggle={switchPlan} pending={chosen} />
          </Group>
        )}
        {failure}
      </Container>
    </Box>
  );

  return (
    <Box ref={sizeRef} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'row' }}>
      {tab.plan ? (
        <PlanSide
          open={planOpen}
          width={width}
          shapeId={null}
          onClose={() => {
            planChoice.set(tab.id, false);
            onPlan(false);
          }}
          onWhy={() => undefined}
          onAskForChanges={() => undefined}
          onFiles={bring}
        >
          {conversation}
        </PlanSide>
      ) : (
        conversation
      )}
    </Box>
  );
}
