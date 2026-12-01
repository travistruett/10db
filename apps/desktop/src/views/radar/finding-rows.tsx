import {
  FindingState,
  type ProjectViewDto,
  type ResearchFindingDto,
  type ResearchRunDto,
  type TaskId,
} from '@10db/contracts';
import { Collapse, Stack, Text } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { useId, useState } from 'react';
import type { RecordRef } from '../../daemon/knowledge-queries';
import { DiscussingLine } from './discussing-line';
import { FindingActions } from './finding-actions';
import { FindingBody } from './finding-body';
import { forProject, touchesLabel } from './finding-card';
import { OutcomeLine, outcomeWords } from './finding-outcome';
import classes from './finding-rows.module.css';
import { RaisedPanel } from '../../shell/raised-panel';
import { SIZE_LABELS, VERDICT_LABELS, findingMeta, isFolded } from './run-words';

function FindingRow({
  finding,
  run,
  projects,
  startOpen,
  onOpenTask,
  onOpenRecord,
}: {
  readonly finding: ResearchFindingDto;
  readonly run: ResearchRunDto;
  readonly projects: readonly ProjectViewDto[];
  readonly startOpen: boolean;
  readonly onOpenTask: (taskId: TaskId) => void;
  readonly onOpenRecord: (record: RecordRef, label: string) => void;
}) {
  const [open, setOpen] = useState(startOpen);
  const panelId = useId();
  const folded = isFolded(finding.state);
  return (
    <div className={classes['item']} id={`finding-${finding.id}`} style={{ scrollMarginTop: 16 }}>
      <button
        type="button"
        className={classes['row']}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen((now) => !now);
        }}
      >
        <span className={classes['chevron']}>
          <IconChevronRight size={16} stroke={1.5} aria-hidden />
        </span>
        <span className={classes['verdict']}>{VERDICT_LABELS[finding.verdict]}</span>
        <span className={classes['title']}>{finding.title}</span>
        <span className={classes['end']}>
          {folded ? outcomeWords(finding.state) : SIZE_LABELS[finding.size]}
        </span>
      </button>
      <Collapse expanded={open} id={panelId} keepMounted={false} transitionDuration={150}>
        <div className={`${classes['body'] ?? ''} ${classes['open'] ?? ''}`}>
          <Stack gap="md">
            <Text fz={12} c="dimmed">
              {findingMeta(finding, forProject(finding, run, projects))}
            </Text>
            <FindingBody
              finding={finding}
              touchesLabel={touchesLabel(run, projects)}
              onOpenRecord={onOpenRecord}
            />
            {folded ? (
              <OutcomeLine
                finding={finding}
                run={run}
                projects={projects}
                showTitle={false}
                onOpenTask={onOpenTask}
                onOpenRecord={onOpenRecord}
              />
            ) : (
              <>
                {finding.state === FindingState.Discussing && finding.chatId !== null ? (
                  <DiscussingLine chatId={finding.chatId} />
                ) : null}
                <FindingActions finding={finding} run={run} projects={projects} />
              </>
            )}
          </Stack>
        </div>
      </Collapse>
    </div>
  );
}

/** Try, then Watch, as one raised list of compact rows that open in place; several can be open at once. */
export function FindingRows({
  findings,
  run,
  projects,
  hashed,
  onOpenTask,
  onOpenRecord,
}: {
  readonly findings: readonly ResearchFindingDto[];
  readonly run: ResearchRunDto;
  readonly projects: readonly ProjectViewDto[];
  /** The finding a link's hash names; its row starts open. */
  readonly hashed: string | null;
  readonly onOpenTask: (taskId: TaskId) => void;
  readonly onOpenRecord: (record: RecordRef, label: string) => void;
}) {
  return (
    <RaisedPanel>
      {findings.map((finding) => (
        <FindingRow
          key={finding.id}
          finding={finding}
          run={run}
          projects={projects}
          startOpen={hashed === `finding-${finding.id}`}
          onOpenTask={onOpenTask}
          onOpenRecord={onOpenRecord}
        />
      ))}
    </RaisedPanel>
  );
}
