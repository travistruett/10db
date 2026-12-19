import { Anchor, Stack, Table, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { SettingsSectionKey } from './sections';

/** The two ways a project reaches Linear, by the names the whole page uses for them. */
export const LinearWay = { Key: 'API key', SignIn: 'MCP sign-in' } as const;

/** What each way takes, does and depends on: the choice a builder makes before pasting a key. */
const ROWS: readonly { readonly about: string; readonly key: string; readonly signIn: string }[] = [
  {
    about: 'Set up',
    key: 'Paste it once, here',
    signIn: 'In a terminal for Claude, your browser for Codex',
  },
  {
    about: 'Does',
    key: 'Reads issues, comments, adds screenshots, moves status, imports from a list on the Board',
    signIn: 'The same, and imports issues through a chat',
  },
  {
    about: 'Stops if',
    key: 'You revoke the key in Linear',
    signIn: 'Your Claude or Codex account is signed out',
  },
];

/** The two ways side by side, and where the other one is set up. */
export function LinearWays() {
  return (
    <Stack gap="xs">
      <Table aria-label="Ways to Connect Linear" verticalSpacing={6} fz="xs" layout="fixed">
        <Table.Thead>
          <Table.Tr>
            <Table.Th w={72} />
            <Table.Th>{LinearWay.Key}</Table.Th>
            <Table.Th>{LinearWay.SignIn}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {ROWS.map((row) => (
            <Table.Tr key={row.about}>
              <Table.Td c="dimmed">{row.about}</Table.Td>
              <Table.Td>{row.key}</Table.Td>
              <Table.Td>{row.signIn}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      <Text size="xs" c="dimmed">
        MCP signs in your Claude or Codex account. Set it up in{' '}
        <Anchor
          inherit
          underline="always"
          renderRoot={(props) => (
            <Link
              {...props}
              to="/settings/$section"
              params={{ section: SettingsSectionKey.Integrations }}
              search={{ focus: 'linear' }}
            />
          )}
        >
          Integrations
        </Anchor>
        .
      </Text>
    </Stack>
  );
}
