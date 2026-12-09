import { SecondOpinionState, type SecondOpinionBody, ShapeFindingSeverity } from '@10db/contracts';
import { Badge, Button, Group, Loader, Modal, ScrollArea, Text, Textarea } from '@mantine/core';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Markdown } from '../../../conversation';
import {
  useAskSecondOpinionAgain,
  useCancelSecondOpinion,
} from '../../../daemon/second-opinion-queries';
import { formatTokens, formatUsd } from '../../settings/accounts/usage-text';
import classes from './second-opinion-card.module.css';
import { LENS_LABEL, leftOutLine, opinionTitle } from './second-opinion-words';

const SEVERITY_COLOR: Readonly<Record<ShapeFindingSeverity, string>> = {
  [ShapeFindingSeverity.High]: 'red',
  [ShapeFindingSeverity.Medium]: 'yellow',
  [ShapeFindingSeverity.Low]: 'gray',
};

export interface SecondOpinionCardProps {
  readonly opinion: SecondOpinionBody;
  /** The account's name as Settings gives it. */
  readonly accountLabel: string;
  /** The title of a plan row, for "added to <row>"; null when the row is gone. */
  readonly rowTitle: (key: string) => string | null;
  /** Reopens the Draft's dialog. */
  readonly onOpen: () => void;
}

/** Minutes and seconds since the run started, ticking while it runs. */
function Elapsed({ since }: { readonly since: string | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  if (since === null) return null;
  const seconds = Math.max(0, Math.floor((now - dayjs(since).valueOf()) / 1000));
  return (
    <Text size="xs" c="dimmed" component="span">
      {String(Math.floor(seconds / 60))}:{String(seconds % 60).padStart(2, '0')}
    </Text>
  );
}

/** The opinion's own line of facts: account, time and lens. */
function Facts({
  opinion,
  accountLabel,
}: {
  readonly opinion: SecondOpinionBody;
  readonly accountLabel: string;
}) {
  const at = opinion.finishedAt ?? opinion.startedAt;
  return (
    <Text size="xs" c="dimmed" component="span">
      {[accountLabel, at === null ? null : dayjs(at).format('HH:mm'), LENS_LABEL[opinion.lens]]
        .filter((part) => part !== null)
        .join(' · ')}
    </Text>
  );
}

/** What the answer used; a plan bills no dollars, and the line says so rather than showing a cost of nothing. */
function Usage({ usage }: { readonly usage: NonNullable<SecondOpinionBody['usage']> }) {
  return (
    <Text size="xs" c="dimmed" mt="xs">
      {formatTokens(usage.tokens)} tokens ·{' '}
      {usage.costUsd === null ? 'the provider reports no cost' : formatUsd(usage.costUsd)}
    </Text>
  );
}

function AskAgain({ opinion }: { readonly opinion: SecondOpinionBody }) {
  const again = useAskSecondOpinionAgain();
  const [asking, setAsking] = useState(false);
  const [question, setQuestion] = useState('');
  if (!asking)
    return (
      <Button
        size="compact-xs"
        variant="default"
        onClick={() => {
          setAsking(true);
        }}
      >
        Ask Again
      </Button>
    );
  return (
    <Group gap="xs" align="flex-start" wrap="nowrap" style={{ flex: 1 }}>
      <Textarea
        size="xs"
        autosize
        minRows={1}
        maxRows={4}
        style={{ flex: 1 }}
        aria-label="Follow-up question"
        placeholder="A follow-up question (optional)"
        value={question}
        onChange={(event) => {
          setQuestion(event.currentTarget.value);
        }}
      />
      <Button
        size="xs"
        loading={again.isPending}
        onClick={() => {
          const text = question.trim();
          again.mutate(
            { id: opinion.id, ...(text === '' ? {} : { question: text }) },
            {
              onSuccess: () => {
                setAsking(false);
                setQuestion('');
              },
            },
          );
        }}
      >
        Ask
      </Button>
      {again.error === null ? null : (
        <Text size="xs" c="red" role="alert">
          {again.error.message}
        </Text>
      )}
    </Group>
  );
}

function FullReply({ reply }: { readonly reply: string }) {
  const [opened, setOpened] = useState(false);
  return (
    <>
      <Button
        size="compact-xs"
        variant="default"
        onClick={() => {
          setOpened(true);
        }}
      >
        Read Full Reply
      </Button>
      <Modal
        opened={opened}
        onClose={() => {
          setOpened(false);
        }}
        title="Second Opinion"
        size="lg"
        centered
        scrollAreaComponent={ScrollArea.Autosize}
      >
        <Markdown text={reply} />
      </Modal>
    </>
  );
}

/** A second opinion in the transcript, in the shape its state has. */
export function SecondOpinionCard({
  opinion,
  accountLabel,
  rowTitle,
  onOpen,
}: SecondOpinionCardProps) {
  const cancel = useCancelSecondOpinion();
  switch (opinion.state) {
    case SecondOpinionState.Draft:
      return (
        <Group className={classes['card']} gap="xs" data-testid="second-opinion-card">
          <Text size="sm">Second opinion ready to ask</Text>
          <Text size="sm" c="dimmed">
            ·
          </Text>
          <Button size="compact-sm" variant="subtle" onClick={onOpen}>
            Open
          </Button>
        </Group>
      );
    case SecondOpinionState.Running:
      return (
        <Group className={classes['card']} gap="sm" data-testid="second-opinion-card">
          <Loader size="xs" color="violet" />
          <Text size="sm">
            Asking {opinionTitle(opinion) === '' ? 'another model' : opinionTitle(opinion)}
          </Text>
          <Facts opinion={opinion} accountLabel={accountLabel} />
          <Elapsed since={opinion.startedAt} />
          <span style={{ flex: 1 }} />
          <Button
            size="compact-xs"
            variant="default"
            loading={cancel.isPending}
            onClick={() => {
              cancel.mutate(opinion.id);
            }}
          >
            Cancel
          </Button>
        </Group>
      );
    case SecondOpinionState.Done: {
      const left = leftOutLine(opinion.omitted);
      return (
        <div className={classes['card']} data-testid="second-opinion-card">
          <Group gap="xs">
            <Text size="sm" fw={600}>
              Second Opinion · {opinionTitle(opinion)}
            </Text>
            <Facts opinion={opinion} accountLabel={accountLabel} />
          </Group>
          {opinion.verdict === null ? null : (
            <Text size="sm" my="xs">
              {opinion.verdict}
            </Text>
          )}
          {opinion.findings.length === 0 ? null : (
            <ul className={classes['findings']}>
              {opinion.findings.map((finding, index) => {
                const landed = opinion.landed.find((l) => l.index === index);
                const title = landed === undefined ? null : rowTitle(landed.rowKey);
                return (
                  // Findings have no id: their position in the opinion is the identity.
                  <li key={index}>
                    <Badge
                      size="xs"
                      variant="light"
                      color={SEVERITY_COLOR[finding.severity]}
                      mr={6}
                    >
                      {finding.severity}
                    </Badge>
                    <Text size="sm" component="span">
                      {finding.text}
                    </Text>
                    {title === null ? null : (
                      <Text size="xs" c="dimmed" component="span">
                        {' '}
                        → added to {title}
                      </Text>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {left === null ? null : (
            <Text size="xs" c="dimmed" mt="xs">
              {left}
            </Text>
          )}
          {opinion.usage === null ? null : <Usage usage={opinion.usage} />}
          <Group gap="xs" mt="sm" align="flex-start" wrap="nowrap">
            {opinion.reply === null ? null : <FullReply reply={opinion.reply} />}
            <AskAgain opinion={opinion} />
          </Group>
        </div>
      );
    }
    case SecondOpinionState.Failed:
      return (
        <div className={classes['card']} data-testid="second-opinion-card">
          <Group gap="xs">
            <Text size="sm" fw={600}>
              Second Opinion
            </Text>
            <Facts opinion={opinion} accountLabel={accountLabel} />
          </Group>
          <Text size="sm" c="red" my="xs" role="alert">
            {opinion.error ?? 'The second opinion failed.'}
          </Text>
          <AskAgain opinion={opinion} />
        </div>
      );
    case SecondOpinionState.Cancelled:
      return (
        <Text size="xs" c="dimmed" className={classes['quiet']} data-testid="second-opinion-card">
          Second opinion cancelled
        </Text>
      );
  }
}
