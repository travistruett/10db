import { Text, Tooltip, type MantineColor } from '@mantine/core';
import { useState, type MouseEvent } from 'react';

/**
 * One line of a task line, cut with an ellipsis when its column is too narrow. Only a cut line has a
 * tooltip, measured as the pointer enters, so the whole text is one hover away and an uncut one stays quiet.
 */
export function ClippedText({
  text,
  className,
  c,
  size = 'xs',
  wide = false,
}: {
  readonly text: string;
  readonly className: string | undefined;
  readonly c?: MantineColor;
  readonly size?: 'xs' | 'sm';
  /** Marks a state that takes the bar's column too. */
  readonly wide?: boolean;
}) {
  const [cut, setCut] = useState(false);
  return (
    <Tooltip
      label={text}
      disabled={!cut}
      openDelay={300}
      multiline
      maw={420}
      onMouseEnter={(event: MouseEvent<HTMLElement>) => {
        const el = event.currentTarget;
        setCut(el.scrollWidth > el.clientWidth);
      }}
    >
      <Text
        component="span"
        size={size}
        {...(c === undefined ? {} : { c })}
        truncate
        className={className}
        data-wide={wide || undefined}
      >
        {text}
      </Text>
    </Tooltip>
  );
}
