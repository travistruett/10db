import { endedOnBranch, type NextAction, type WorkstreamState } from '@10db/contracts';
import { Badge } from '@mantine/core';
import { HANDING_OFF_LABEL, STATE_COLORS, STATE_LABELS } from './workstream-state';

/** A run held on its branch waits on the builder's answer, so it reads as waiting on you, not as idle. */
export function StateBadge({
  state,
  nextAction,
  handingOff = false,
}: {
  readonly state: WorkstreamState;
  readonly nextAction?: NextAction;
  readonly handingOff?: boolean;
}) {
  const onBranch = nextAction !== undefined && endedOnBranch({ state, nextAction });
  return (
    <Badge
      color={onBranch ? 'yellow' : STATE_COLORS[state]}
      variant="light"
      size="sm"
      // Mantine's badge root is an inline grid whose label span is `overflow: hidden` with an
      // ellipsis, so its minimum width is 0 and a table can squeeze it to "FAI…". `max-content` keeps
      // the pill as wide as its word; the label override drops the ellipsis as a second guard. A
      // state that can't be read defeats the column.
      style={{ minWidth: 'max-content' }}
      styles={{ label: { overflow: 'visible', textOverflow: 'clip' } }}
    >
      {onBranch ? 'Waits on You' : handingOff ? HANDING_OFF_LABEL : STATE_LABELS[state]}
    </Badge>
  );
}
