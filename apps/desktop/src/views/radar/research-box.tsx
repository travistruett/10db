import { RESEARCH_INPUT_MAX, type ProjectViewDto, type ResearchRunDto } from '@10db/contracts';
import { Box, Button, Group, Text, Tooltip } from '@mantine/core';
import { useElementSize } from '@mantine/hooks';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useDictationTidy } from '../../daemon/dictation-queries';
import { useStartResearchRun } from '../../daemon/radar-queries';
import { useStartWatch } from '../../daemon/radar-topic-queries';
import { Composer } from '../../conversation/composer';
import {
  afterFailedSend,
  applyDraftChange,
  type Draft,
  type DraftChange,
} from '../../conversation/drafts';
import { ProjectsField } from '../../shell/project-picker';
import { projectsOf, type CheckedAgainst } from './check-against';
import { dropIdeaBox, keepIdeaBox } from './idea-box';
import { CheckModelChip, type CheckPick } from './check-model-chip';
import { ideaDraftBody, ideaQuestion, useCustomizeIdea, type TopicIdea } from './topic-idea';
import { useRunAccount } from './run-account';
import classes from './research-box.module.css';

/** Under this width the bar has no room for an idea's own controls, so they go under the box. */
const NARROW_PX = 560;

/** Past this many characters a count shows under the field. */
const COUNT_FROM = 80_000;

const TOO_LONG = `That's more than ${RESEARCH_INPUT_MAX.toLocaleString('en-US')} characters. Paste the part that matters, or a link to it.`;

/** No Send icon and no Stop: Check, in the bar, is the one way to send. */
const PHASE = {
  stop: null,
  send: 'hidden',
  placeholder: 'Paste a link or a release note, or ask a question about your project',
  hint: null,
} as const;

/**
 * The Check box: the chat's Composer with the project to check against above it, the model chip on its left
 * and Check on its right. Enter and ⌘↵ both send. There is no Attach: a pasted report is text.
 */
export function ResearchBox({
  projects,
  text,
  onText,
  checked,
  onChecked,
  fieldRef,
  onStarted,
  secondary,
  idea,
  onIdea,
  aside,
}: {
  readonly projects: readonly ProjectViewDto[];
  readonly text: string;
  readonly onText: (text: string) => void;
  readonly checked: CheckedAgainst;
  readonly onChecked: (checked: CheckedAgainst) => void;
  readonly fieldRef: RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
  readonly onStarted: (run: ResearchRunDto) => void;
  /** A control beside Check (Ideas). */
  readonly secondary?: ReactNode;
  /** An Ideas pick the box holds: Watch weekly and Customize… show while there is one. */
  readonly idea: TopicIdea | null;
  readonly onIdea: (idea: TopicIdea) => void;
  /** The right end of the row above the box (the guide link). */
  readonly aside?: ReactNode;
}) {
  // The box's own width, not the window's; an unmeasured box reads 0 and is not narrow.
  const { ref: sizeRef, width } = useElementSize();
  const narrow = width > 0 && width < NARROW_PX;
  const start = useStartResearchRun();
  const startWatch = useStartWatch();
  const customize = useCustomizeIdea();
  // Each Customize makes a draft, so a second press waits for the first.
  const customizing = useRef(false);
  const length = text.trim().length;
  const tooLong = length > RESEARCH_INPUT_MAX;
  // Until the project list loads, "All projects" stands for no project at all, so a send then would check every
  // project instead of the one the rail names.
  const body = projects.length === 0 ? null : projectsOf(checked, projects);
  const canStart = length > 0 && !tooLong && body !== null;
  // One check is one run on one account: the chip lists every account's models, and a pick carries its account.
  const { projectId: modelProject, accountId } = useRunAccount(body, null);
  const tidy = useDictationTidy(modelProject);
  const [picked, setPick] = useState<CheckPick | null>(null);
  // Only a model from another account than the resolved one moves the run (and a weekly topic) off it.
  const otherAccount = picked !== null && picked.accountId !== accountId ? picked.accountId : null;
  const [failure, setFailure] = useState<string | null>(null);
  const draft: Draft = { text, mentions: [], pictures: [] };
  // The draft as it stands now, for a send that fails after more was typed.
  const latest = useRef(draft);
  useEffect(() => {
    latest.current = draft;
  });
  /** The question the idea wrote into the box, so an edit to it can be told from the idea's own words. */
  const asked = (picked: TopicIdea): string => {
    const only = picked.project ?? (checked.length === 1 ? checked[0] : undefined);
    return ideaQuestion(picked, projects.find((p) => p.id === only)?.name ?? 'your project');
  };
  // The composer clears the input as it sends and puts the text back when this rejects with the daemon's words.
  const submit = async (sent: Draft): Promise<void> => {
    // A refused send throws, so the composer puts the words back instead of treating the box as sent.
    const keepIdea = (): void => {
      if (idea !== null) onIdea(idea);
    };
    if (!canStart || start.isPending || startWatch.isPending) {
      keepIdea();
      throw new Error('A check is already starting.');
    }
    try {
      const run =
        idea?.watch === true
          ? await startWatch.mutateAsync({
              draft: ideaDraftBody(idea, body),
              objective: sent.text.trim() === asked(idea) ? null : sent.text.trim(),
              model: picked?.model ?? null,
              effort: picked?.effort ?? null,
              accountId: otherAccount,
            })
          : await start.mutateAsync({
              text: sent.text.trim(),
              projects: body,
              ...(picked === null
                ? {}
                : { model: picked.model, effort: picked.effort, accountId: otherAccount }),
            });
      onStarted(run);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
      keepIdea();
      throw error;
    }
  };
  const reason = tooLong ? TOO_LONG : body === null ? 'Pick a project to check against.' : null;
  const ideaControls =
    idea === null ? null : (
      <Group gap={6} wrap="nowrap">
        <Button
          variant="default"
          size="xs"
          onClick={() => {
            // With nothing checked the box already says to pick a project.
            if (body === null || customizing.current) return;
            customizing.current = true;
            keepIdeaBox({ text, idea, checked });
            customize(idea, body)
              .catch((error: unknown) => {
                dropIdeaBox();
                setFailure(error instanceof Error ? error.message : String(error));
              })
              .finally(() => {
                customizing.current = false;
              });
          }}
        >
          Customize…
        </Button>
        {/* A toggle button, not a switch (its off track is the composer's own colour and reads as a dot)
          or a chip (its check icon shifts the text): the accent border and text say it is on. */}
        <Button
          variant="default"
          size="xs"
          aria-pressed={idea.watch}
          style={
            idea.watch
              ? {
                  borderColor: 'var(--mantine-primary-color-filled)',
                  color: 'var(--mantine-primary-color-filled)',
                }
              : {}
          }
          onClick={() => {
            onIdea({ ...idea, watch: !idea.watch });
          }}
        >
          Watch weekly
        </Button>
      </Group>
    );
  return (
    <Box component="section" aria-label="Check" ref={sizeRef}>
      <Group justify="space-between" wrap="nowrap" pb={8}>
        <ProjectsField
          projects={projects}
          value={checked}
          onChange={onChecked}
          ariaLabel="Project to check against"
        />
        {aside}
      </Group>
      {/* The composer insets its own card by the gutter; the box and the reports below share one edge. */}
      <Box mx="calc(var(--mantine-spacing-md) * -1)">
        <Composer
          tidy={tidy}
          draft={draft}
          onDraft={(change: DraftChange) => {
            setFailure(null);
            onText(applyDraftChange(latest.current, change).text);
          }}
          error={failure}
          capabilities={{ images: [] }}
          phase={PHASE}
          disabledReason={reason}
          label="What to research"
          inputRef={fieldRef}
          onSend={submit}
          onStop={() => undefined}
          modelControl={
            <CheckModelChip
              projectId={modelProject}
              accountId={accountId}
              pick={picked}
              onPick={setPick}
            />
          }
          actions={
            <>
              {narrow ? null : ideaControls}
              {/* One pair, closer to each other than to what else is in the bar. */}
              <Group gap={6} wrap="nowrap">
                {secondary}
                <Tooltip label="⌘↵" openDelay={500}>
                  <Button
                    variant="filled"
                    size="xs"
                    className={classes['check']}
                    disabled={!canStart}
                    loading={start.isPending || startWatch.isPending}
                    onClick={() => {
                      // As the composer sends: the words leave the input and come back if the run is refused.
                      onText('');
                      submit(draft).catch(() => {
                        onText(afterFailedSend(latest.current, draft).text);
                      });
                    }}
                  >
                    Check
                  </Button>
                </Tooltip>
              </Group>
            </>
          }
          notes={
            <>
              {length > COUNT_FROM && !tooLong ? (
                <Text size="xs" c="dimmed" aria-live="polite">
                  {`${length.toLocaleString('en-US')} of ${RESEARCH_INPUT_MAX.toLocaleString('en-US')} characters`}
                </Text>
              ) : null}
              {narrow ? ideaControls : null}
            </>
          }
        />
      </Box>
    </Box>
  );
}
