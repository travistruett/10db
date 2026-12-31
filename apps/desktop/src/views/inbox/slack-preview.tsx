import {
  contactIn,
  type InboxItemDto,
  type OutboundHit,
  type PersonDto,
  type StakeholderSendDto,
  andList,
} from '@10db/contracts';
import { Alert, Button, Group, Paper, Stack, Text } from '@mantine/core';
import { DictatedTextarea } from '../../conversation/dictated-field';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState, type ReactNode } from 'react';
import { useSendInbox } from '../../daemon/people';
import { SettingsSectionKey } from '../settings/sections';
import { CardActions, CardLinkButton, KeyHint } from './card-actions';
import { CardSurface } from './card-surface';
import classes from './inbox-card.module.css';
import { AskSomeone } from './ask-someone';
import { routeLine } from './route-line';
import { sendFailureWords } from './send-failure';
import { useViewTaskButton } from './view-task';

/** What a held pattern is, in words a builder knows. */
/** The name a fresh install gives the builder. */
const SEEDED_BUILDER_NAME = 'You';

const PATTERN_WORDS: Readonly<Record<string, string>> = {
  private_key: 'a private key',
  aws_access_key: 'an AWS access key',
  github_token: 'a GitHub token',
  slack_token: 'a Slack token',
  openai_key: 'an API key',
  anthropic_key: 'an API key',
  service_key: 'an API key',
  jwt: 'a login token',
  credential_assignment: 'a password or token',
  credential_flag: 'a password or token',
  url: 'a link',
  code_block: 'a code block',
  file_path: 'a file path',
};

function patternWords(hit: OutboundHit): string {
  return PATTERN_WORDS[hit.pattern] ?? hit.pattern;
}

/** A message's words as Slack shows them: the daemon stores `&`, `<` and `>` as entities. */
const unescaped = (part: string): string =>
  part.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

/** `*bold*` and `_italic_` as the preview draws them; everything else is plain text. */
export function SlackText({ text }: { readonly text: string }) {
  // Underscores mark italics only at a word's edges, so a snake_case name keeps them. The odd parts are the marked ones.
  const parts = text.split(/(\*[^*\n]+\*|(?<=^|[\s(])_[^_\n]+_(?=$|[\s).,]))/m);
  return (
    <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      {parts.map((part, i) => {
        if (i % 2 === 0) return unescaped(part);
        const words = unescaped(part.slice(1, -1));
        return part.startsWith('*') ? <b key={i}>{words}</b> : <i key={i}>{words}</i>;
      })}
    </Text>
  );
}

function sentTo(send: StakeholderSendDto, people: readonly PersonDto[]): PersonDto[] {
  return send.people.flatMap((p) => {
    const person = people.find((candidate) => candidate.id === p.personId);
    return p.recipient && person !== undefined ? [person] : [];
  });
}

function recipientNames(send: StakeholderSendDto): string[] {
  return send.people.filter((p) => p.recipient).map((p) => p.name);
}

/** Whether a keystroke is in a field, which keeps its own keys. */
function inField(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('input, textarea, select') !== null;
}

/**
 * A drafted (or failed) question as its recipients will read it. Sending takes ⌘↵, never a bare Enter:
 * a builder keying through the Inbox must not send a message unread.
 */
export function SlackPreview({
  item,
  send,
  people,
  header,
  onAnswerMyself,
  framed = true,
}: {
  readonly item: InboxItemDto;
  readonly send: StakeholderSendDto;
  readonly people: readonly PersonDto[];
  readonly header: ReactNode;
  readonly onAnswerMyself: () => void;
  /** Whether the card draws its own border; false where the Inbox's content area already frames it. */
  readonly framed?: boolean;
}) {
  const sendInbox = useSendInbox();
  const navigate = useNavigate();
  const viewTask = useViewTaskButton(item, !framed);
  // Until the builder is bound to their Slack member their name is the seeded one, and the message would say it.
  const unbound = people.find((p) => p.isBuilder)?.name === SEEDED_BUILDER_NAME;
  const [edited, setEdited] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const names = andList(recipientNames(send));
  const recipientCount = recipientNames(send).length;
  const text = edited ?? send.text;
  const hold = send.hits.find((h) => h.severity === 'hold');
  const warnings = send.hits.filter((h) => h.severity === 'warn');
  const limitHeld = send.heldBy === 'limit';
  // A held message cannot go as it is: opening Edit changes nothing, and only different text is scanned again.
  const blocked = send.heldBy === 'scan' && (edited === null || edited === send.text);
  const recipient = people.find((p) => p.id === send.people[0]?.personId);
  const limit =
    (recipient === undefined ? null : contactIn(recipient, send.teamId))?.dailyLimit ?? null;
  // A failed card falls back to the builder; the line names who the message was for.
  const sentPeople = sentTo(send, people);
  const line = routeLine(item, people, sentPeople.length > 0 ? sentPeople : undefined);

  const submit = (overrideLimit: boolean): void => {
    if (sendInbox.isPending) return;
    sendInbox.mutate({
      id: item.id,
      input: {
        ...(edited !== null && edited !== send.text ? { text: edited } : {}),
        ...(overrideLimit ? { overrideLimit: true } : {}),
      },
    });
  };
  const sendNow = (): void => {
    if (!blocked && !limitHeld) submit(false);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || inField(event.target))
        return;
      event.preventDefault();
      sendNow();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  });

  const content = { gap: framed ? 'sm' : 'md', className: framed ? undefined : classes['content'] };
  const answerMyself = { label: 'Answer Myself', onClick: onAnswerMyself };

  if (unbound)
    return (
      <CardSurface framed={framed} selected>
        <Stack {...content}>
          {header}
          <Alert color="yellow" variant="light" title="Finish setting up Slack">
            Pick which Slack member you are, so the message can say whose build is asking. Until
            then it can't be sent.
          </Alert>
        </Stack>
        <CardActions
          framed={framed}
          start={[
            viewTask,
            <CardLinkButton
              label="Open Integrations"
              onClick={() => {
                void navigate({
                  to: '/settings/$section',
                  params: { section: SettingsSectionKey.Integrations },
                });
              }}
            />,
          ]}
          secondary={[answerMyself]}
        />
      </CardSurface>
    );

  return (
    <CardSurface framed={framed} selected>
      <Stack {...content}>
        {header}
        {/* Who gets it and why, with the card's one way to send it to someone else. */}
        <Group gap="xs">
          <Text size="sm" c="dimmed">
            {line.text}
          </Text>
          <AskSomeone item={item} people={people} label="Change" variant="subtle" />
        </Group>
        <Group justify="space-between">
          <Text fw={600} size="sm">
            {`${names} will get`}
          </Text>
          <Button
            size="xs"
            variant="subtle"
            onClick={() => {
              setEditing((e) => !e);
              if (!editing && edited === null) setEdited(send.text);
            }}
          >
            {editing ? 'Done' : 'Edit'}
          </Button>
        </Group>
        {editing ? (
          <DictatedTextarea
            aria-label="Message"
            autosize
            minRows={4}
            value={text}
            onChange={(event) => {
              setEdited(event.currentTarget.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                setEditing(false);
                sendNow();
              }
            }}
          />
        ) : (
          <Paper bg="var(--mantine-color-default-hover)" p="sm" radius="md">
            <SlackText text={text} />
          </Paper>
        )}
        {warnings.map((hit) => (
          <Text key={`${hit.pattern}:${String(hit.line)}`} size="xs" c="dimmed">
            {`Looks like ${patternWords(hit)} (line ${String(hit.line)}).`}
          </Text>
        ))}
        {send.state === 'failed' ? (
          <Alert color="red" variant="light">
            {sendFailureWords(send.error, names)}
          </Alert>
        ) : null}
        {send.heldBy === 'scan' && hold !== undefined ? (
          <Alert color="yellow" variant="light">
            {`This looks like ${patternWords(hold)} (line ${String(hold.line)}). Edit it before it goes to ${names}.`}
          </Alert>
        ) : null}
        {send.heldBy === 'slack_off' ? (
          <Alert color="yellow" variant="light">
            Slack is off for this project, so this question stays in your Inbox. Turn it on under
            Settings › Integrations.
          </Alert>
        ) : null}
        {limitHeld ? (
          <Alert color="yellow" variant="light">
            {`${names} ${recipientCount > 1 ? 'have' : 'has'} had ${limit === null ? 'their limit of' : String(limit)} new questions today.`}
          </Alert>
        ) : null}
        <Text size="xs" c="dimmed">
          The task is parked until someone answers. Other work keeps running.
        </Text>
      </Stack>
      <CardActions
        framed={framed}
        start={[viewTask]}
        error={sendInbox.isError ? sendInbox.error.message : null}
        secondary={[answerMyself]}
        primary={
          limitHeld
            ? {
                label: 'Send Anyway',
                loading: sendInbox.isPending,
                onClick: () => {
                  submit(true);
                },
              }
            : {
                label: `Send to ${names}`,
                disabled: blocked,
                loading: sendInbox.isPending,
                onClick: sendNow,
                hint: KeyHint.CommandEnter,
              }
        }
      />
    </CardSurface>
  );
}
