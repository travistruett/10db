import { ReportWindowKind, type InboxItemId, type TaskId } from '@10db/contracts';
import { Alert, Box, Button, Container, ScrollArea, SegmentedControl } from '@mantine/core';
import { useEffect, useState } from 'react';
import { useMarkReportRead, useReport } from '../../daemon/report-queries';
import { ContentWidth } from '../../shell/content-width';
import { PageIntro } from '../../shell/page-intro';
import { TitleRow } from '../../shell/title-row';
import { ReportBody } from './report-body';

const WINDOW_LABELS: Readonly<Record<ReportWindowKind, string>> = {
  [ReportWindowKind.SinceRead]: 'Since You Last Looked',
  [ReportWindowKind.Day]: '24 Hours',
  [ReportWindowKind.Week]: '7 Days',
};

const WINDOWS: readonly ReportWindowKind[] = Object.values(ReportWindowKind);

const windowOf = (value: string): ReportWindowKind =>
  WINDOWS.find((w) => w === value) ?? ReportWindowKind.SinceRead;

const NON_TEXT_INPUTS: ReadonlySet<string> = new Set(['radio', 'checkbox', 'button']);

/** Whether the key was typed in a text field, where Esc belongs to the field, not the Report. */
function typesText(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
  return target instanceof HTMLInputElement && !NON_TEXT_INPUTS.has(target.type);
}

/**
 * The Report, full width over the Inbox's list (Esc goes back): what changed since the builder last looked, or in
 * the last 24 hours or 7 days. Leaving it, by Back to Inbox, Esc or a decision's Open Card, marks what it showed as
 * read, so the next "since you last looked" starts there. Nothing in it is a card; a decision's Open Card and a
 * reading's View Task take the builder to the thing itself.
 */
export function ReportView({
  active,
  onBack,
  onOpenCard,
  onOpenTask,
}: {
  /** False while a drawer is over it, so Esc closes the drawer first. */
  readonly active: boolean;
  readonly onBack: () => void;
  readonly onOpenCard: (id: InboxItemId) => void;
  readonly onOpenTask: (id: TaskId) => void;
}) {
  const [window, setWindow] = useState<ReportWindowKind>(ReportWindowKind.SinceRead);
  const report = useReport(window);
  const sinceRead = useReport(ReportWindowKind.SinceRead).data;
  const markRead = useMarkReportRead();
  // Up to the end of the since-read window last read, so what lands while the Report is open stays new.
  const leave = (): void => {
    if (sinceRead !== undefined) markRead.mutate(sinceRead.until);
  };
  const back = (): void => {
    leave();
    onBack();
  };
  // A listener of its own: the window switch's radio keeps focus after a click, and a hotkey hook skips keys from inputs.
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented && !typesText(event.target)) back();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  });
  return (
    <>
      <TitleRow title="Report" />
      <ScrollArea style={{ flex: 1, minHeight: 0 }} aria-label="Report" type="auto">
        <Box px="xl" py="lg">
          <Container size={ContentWidth.Page} px={0} mb="lg">
            <PageIntro
              toolbar={
                <>
                  <SegmentedControl
                    size="xs"
                    aria-label="Report window"
                    value={window}
                    onChange={(value) => {
                      setWindow(windowOf(value));
                    }}
                    data={WINDOWS.map((value) => ({ value, label: WINDOW_LABELS[value] }))}
                  />
                  <Button size="xs" variant="default" onClick={back}>
                    Back to Inbox
                  </Button>
                </>
              }
            />
          </Container>
          {report.error ? (
            <Alert color="red" title="Couldn't load the Report">
              {report.error.message}
            </Alert>
          ) : report.data === undefined ? null : (
            <ReportBody
              report={report.data}
              onOpenCard={(id) => {
                leave();
                onOpenCard(id);
              }}
              onOpenTask={onOpenTask}
            />
          )}
        </Box>
      </ScrollArea>
    </>
  );
}
