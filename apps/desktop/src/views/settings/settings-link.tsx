import { Anchor, type AnchorProps } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { CSSProperties } from 'react';

/** A link to a Settings section, at its element named `focus` when given. */
export function SettingsLink({
  section,
  focus,
  inherit,
  size = inherit === true ? undefined : 'sm',
  underline,
  style,
  onClick,
  children,
}: {
  readonly section: string;
  readonly focus?: string | undefined;
  readonly inherit?: boolean;
  readonly size?: AnchorProps['size'];
  readonly underline?: AnchorProps['underline'];
  readonly style?: CSSProperties;
  readonly onClick?: () => void;
  readonly children: string;
}) {
  return (
    <Anchor
      {...(size === undefined ? {} : { size })}
      {...(inherit === undefined ? {} : { inherit })}
      {...(underline === undefined ? {} : { underline })}
      {...(style === undefined ? {} : { style })}
      {...(onClick === undefined ? {} : { onClick })}
      renderRoot={(props) => (
        <Link
          {...props}
          to="/settings/$section"
          params={{ section }}
          search={focus === undefined ? undefined : { focus }}
        />
      )}
    >
      {children}
    </Anchor>
  );
}
