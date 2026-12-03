import {
  RESEARCH_INPUT_MAX,
  type Effort,
  type ProjectViewDto,
  type ResearchRunDto,
} from '@10db/contracts';
import { Anchor, Box, Button, Chip, Group, Text, Tooltip } from '@mantine/core';
import { useState, type ReactNode, type RefObject } from 'react';
import { useStartResearchRun } from '../../daemon/radar-queries';
import { useStartWatch } from '../../daemon/radar-topic-queries';
import { Composer } from '../../conversation/composer';
import { applyDraftChange, type Draft, type DraftChange } from '../../conversation/drafts';
import { ProjectsField } from '../../shell/project-picker';
import { projectsOf, type CheckedAgainst } from './check-against';
import { RadarModelChip } from './radar-model-chip';
import { ideaDraftBody, ideaQuestion, useCustomizeIdea, type TopicIdea } from './topic-idea';
import { useRunAccount } from './run-account';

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
}) {
  const start = useStartResearchRun();
  const startWatch = useStartWatch();
  const customize = useCustomizeIdea();
  const length = text.trim().length;
  const tooLong = length > RESEARCH_INPUT_MAX;
  const body = projectsOf(checked, projects);
  const canStart = length > 0 && !tooLong && body !== null;
  // Models belong to an account, so a pick is kept only for the account it was made under.
  const { projectId: modelProject, accountId } = useRunAccount(body, null);
  const [pick, setPick] = useState<{
    readonly accountId: string;
    readonly model: string | null;
    readonly effort: Effort | null;
  } | null>(null);
  const picked = pick !== null && pick.accountId === accountId ? pick : null;
  const [failure, setFailure] = useState<string | null>(null);
  const draft: Draft = { text, mentions: [], pictures: [] };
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
            })
          : await start.mutateAsync({
              text: sent.text.trim(),
              projects: body,
              ...(picked === null ? {} : { model: picked.model, effort: picked.effort }),
            });
      onStarted(run);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
      keepIdea();
      throw error;
    }
  };
  const reason = tooLong ? TOO_LONG : body === null ? 'Pick a project to check against.' : null;
  return (
    <Box component="section" aria-label="Check">
      <Box px="md" pb={4}>
        <ProjectsField
          projects={projects}
          value={checked}
          onChange={onChecked}
          ariaLabel="Project to check against"
        />
      </Box>
      <Composer
        draft={draft}
        onDraft={(change: DraftChange) => {
          setFailure(null);
          onText(applyDraftChange(draft, change).text);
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
          <RadarModelChip
            projectId={modelProject}
            accountId={accountId}
            model={picked?.model ?? null}
            effort={picked?.effort ?? null}
            onPick={(model, effort) => {
              if (accountId !== null) setPick({ accountId, model, effort });
            }}
          />
        }
        actions={
          <>
            {idea === null ? null : (
              <Group gap="sm" wrap="nowrap">
                <Anchor
                  component="button"
                  type="button"
                  size="sm"
                  c="dimmed"
                  onClick={() => {
                    customize(idea).catch((error: unknown) => {
                      setFailure(error instanceof Error ? error.message : String(error));
                    });
                  }}
                >
                  Customize…
                </Anchor>
                {/* A chip, not a switch: a switch's off track is the composer's own colour and reads as a dot. */}
                <Chip
                  size="sm"
                  variant="outline"
                  checked={idea.watch}
                  onChange={(checked) => {
                    onIdea({ ...idea, watch: checked });
                  }}
                >
                  Watch weekly
                </Chip>
              </Group>
            )}
            {secondary}
            <Tooltip label="⌘↵" openDelay={500}>
              <Button
                disabled={!canStart}
                loading={start.isPending || startWatch.isPending}
                onClick={() => {
                  // As the composer sends: the words leave the input and come back if the run is refused.
                  onText('');
                  submit(draft).catch(() => {
                    onText(draft.text);
                  });
                }}
              >
                Check
              </Button>
            </Tooltip>
          </>
        }
        notes={
          length > COUNT_FROM && !tooLong ? (
            <Text size="xs" c="dimmed" aria-live="polite">
              {`${length.toLocaleString('en-US')} of ${RESEARCH_INPUT_MAX.toLocaleString('en-US')} characters`}
            </Text>
          ) : null
        }
      />
    </Box>
  );
}
