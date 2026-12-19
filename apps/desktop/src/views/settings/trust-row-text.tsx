import { Group } from '@mantine/core';
import { HelpHint, HelpText } from './help-hint';

/** A row's one-line description, with the note on each agent behind an info button. */
export function TrustRowText({
  description,
  providers,
  whileOn,
  label,
}: {
  readonly description: string;
  readonly providers: string;
  /** Shown while the switch is on: what a provider still lacks. */
  readonly whileOn: string | null;
  /** The row's name, which names the info button. */
  readonly label: string;
}) {
  return (
    <Group gap={4} wrap="nowrap" component="span">
      <span>{description}</span>
      <HelpHint label={label}>
        <HelpText>{providers}</HelpText>
        {whileOn === null ? null : <HelpText>{whileOn}</HelpText>}
      </HelpHint>
    </Group>
  );
}
