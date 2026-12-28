import { Box, Stack, Text, Tooltip } from '@mantine/core';
import { IconDownload } from '@tabler/icons-react';
import { useSystemCheck } from '../daemon/queries';
import { fetchingAgents } from '../views/inbox/system-cards';
import classes from './rail.module.css';

const LIST = new Intl.ListFormat('en');

/**
 * The pinned copies of Claude Code and Codex being downloaded, quietly at the rail's foot: one icon however many
 * there are, each named in its tooltip. It clears by itself and there is nothing for the builder to do. Sessions
 * that need a copy wait for it.
 */
export function AgentDownloadStatus() {
  const names = fetchingAgents(useSystemCheck().data).map(
    (agent) => `${agent.label} ${agent.running}`,
  );
  if (names.length === 0) return null;
  return (
    <Tooltip
      multiline
      w={260}
      position="right"
      label={
        <Stack gap={4}>
          <Text size="xs" fw={500}>
            Downloading
          </Text>
          {names.map((name) => (
            <Text key={name} size="xs">
              {name}
            </Text>
          ))}
          <Text size="xs" c="dimmed">
            10db uses its own {names.length === 1 ? 'copy' : 'copies'}. Sessions that need{' '}
            {names.length === 1 ? 'it' : 'one'} start when it&apos;s ready.
          </Text>
        </Stack>
      }
    >
      <Box
        role="status"
        aria-label={`Downloading ${LIST.format(names)}`}
        className={classes['status']}
      >
        <IconDownload size={18} stroke={1.6} color="var(--mantine-color-dimmed)" aria-hidden />
      </Box>
    </Tooltip>
  );
}
