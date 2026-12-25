import { RIGOR_FIGURES_PERIODS, type RigorFiguresPeriod } from '@10db/contracts';
import { SegmentedControl } from '@mantine/core';

function periodOf(value: string): RigorFiguresPeriod | null {
  return RIGOR_FIGURES_PERIODS.find((p) => String(p) === value) ?? null;
}

/** Which period a panel's figures cover; `label` names the control. */
export function PeriodControl({
  label,
  days,
  onChange,
}: {
  readonly label: string;
  readonly days: RigorFiguresPeriod;
  readonly onChange: (days: RigorFiguresPeriod) => void;
}) {
  return (
    <SegmentedControl
      size="xs"
      w="fit-content"
      aria-label={label}
      data={RIGOR_FIGURES_PERIODS.map((p) => ({ value: String(p), label: `${String(p)} days` }))}
      value={String(days)}
      onChange={(value) => {
        const next = periodOf(value);
        if (next !== null) onChange(next);
      }}
    />
  );
}
