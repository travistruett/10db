import { Box, Text } from '@mantine/core';

/** A section's name in a form or a drawer: small, dim and uppercase, with a hairline running on to the right. */
export function SectionLabel({ children }: { readonly children: string }) {
  return (
    <Box style={{ display: 'flex', alignItems: 'center', gap: 'var(--mantine-spacing-sm)' }}>
      <Text size="xs" fw={600} c="dimmed" tt="uppercase">
        {children}
      </Text>
      <Box
        aria-hidden
        style={{
          flex: 1,
          height: 1,
          background: 'var(--mantine-color-default-border)',
        }}
      />
    </Box>
  );
}
