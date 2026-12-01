import { SetAsideReason, type ReportSetAside } from '@10db/contracts';
import { Collapse, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { useId, useState } from 'react';
import { SET_ASIDE_LABELS } from './run-words';

const REASON_ORDER = Object.values(SetAsideReason);

/** "Set aside: 4 · 2 already decided · 1 not in your stack". */
function summary(setAside: readonly ReportSetAside[]): string {
  const parts = REASON_ORDER.flatMap((reason) => {
    const n = setAside.filter((entry) => entry.reason === reason).length;
    return n === 0 ? [] : [`${String(n)} ${SET_ASIDE_LABELS[reason].toLowerCase()}`];
  });
  return [`Set aside: ${String(setAside.length)}`, ...parts].join(' · ');
}

/** What the run read and left out, folded: each title with its reason in words and its note. No actions. */
export function SetAside({ setAside }: { readonly setAside: readonly ReportSetAside[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (setAside.length === 0) return null;
  return (
    <section aria-label="Set aside">
      <UnstyledButton
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen((now) => !now);
        }}
      >
        <Group gap={6} wrap="nowrap">
          <IconChevronRight
            size={14}
            stroke={1.5}
            color="var(--mantine-color-dimmed)"
            aria-hidden
            style={{
              transition: 'transform 150ms ease',
              transform: open ? 'rotate(90deg)' : 'none',
            }}
          />
          <Text fz={13} c="dimmed">
            {summary(setAside)}
          </Text>
        </Group>
      </UnstyledButton>
      <Collapse expanded={open} id={id} keepMounted={false} transitionDuration={150}>
        <Stack gap="sm" pt="sm" pl={20} component="ul" m={0} style={{ listStyle: 'none' }}>
          {setAside.map((entry) => (
            <li key={`${entry.reason}:${entry.title}`}>
              <Text fz={13}>{entry.title}</Text>
              <Text fz={12} c="dimmed">
                {[SET_ASIDE_LABELS[entry.reason], entry.note]
                  .filter((part) => part !== '')
                  .join(' · ')}
              </Text>
            </li>
          ))}
        </Stack>
      </Collapse>
    </section>
  );
}
