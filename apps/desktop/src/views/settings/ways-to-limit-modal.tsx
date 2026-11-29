import { Accordion, Button, Code, CopyButton, Group, Modal, Stack, Text } from '@mantine/core';
import { IconCheck, IconCopy } from '@tabler/icons-react';
import { RECIPES } from './review-limit-recipes';

/** The full guide has no address of its own yet, so the modal names the file the way the setup guides do. */
const GUIDE = 'docs/review-guest-mode.md';

function BlockCopy({ code }: { readonly code: string }) {
  return (
    <CopyButton value={code}>
      {({ copied, copy }) => (
        <Button
          variant="subtle"
          size="compact-xs"
          leftSection={copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
          onClick={copy}
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
      )}
    </CopyButton>
  );
}

/**
 * Ways to limit what a reviewer can reach: recipes the builder copies into Review Builds, each command its
 * own block with its own Copy and a line saying where it goes.
 */
export function WaysToLimitModal({
  opened,
  reviewer,
  onClose,
}: {
  readonly opened: boolean;
  /** The reviewer's name in the Share dialog; null in Settings, which says "the reviewer". */
  readonly reviewer: string | null;
  readonly onClose: () => void;
}) {
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={`Ways to limit what ${reviewer ?? 'the reviewer'} can reach`}
      size={640}
      centered
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {`${reviewer ?? 'The reviewer'}'s copy runs your own commands, so you choose what data it uses. Pick what fits your app; each goes in Settings › App Preview › Review Builds.`}
        </Text>
        <Accordion variant="separated" defaultValue={RECIPES[0]?.key ?? null}>
          {RECIPES.map((recipe) => (
            <Accordion.Item key={recipe.key} value={recipe.key}>
              <Accordion.Control>
                <Text size="sm" fw={500}>
                  {recipe.title}
                </Text>
              </Accordion.Control>
              <Accordion.Panel>
                <Stack gap="sm">
                  <Text size="sm">{recipe.line}</Text>
                  {recipe.blocks.map((block) => (
                    <Stack key={block.where} gap={4}>
                      <Group justify="space-between">
                        <Text size="xs" c="dimmed">
                          {block.where}
                        </Text>
                        <BlockCopy code={block.code} />
                      </Group>
                      <Code
                        block
                        fz={12}
                        style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                      >
                        {block.code}
                      </Code>
                    </Stack>
                  ))}
                  {recipe.catch === undefined ? null : (
                    <Text size="xs" c="yellow.5">
                      {recipe.catch}
                    </Text>
                  )}
                </Stack>
              </Accordion.Panel>
            </Accordion.Item>
          ))}
        </Accordion>
        <Text size="xs" c="dimmed">
          Turning on Docker in Review Builds lifts the sandbox's network limit: containers can reach
          any host.
        </Text>
        <Group justify="space-between" align="center">
          <Text size="sm">
            Read the full guide: <Code>{GUIDE}</Code> in the 10db repository.
          </Text>
          <Button onClick={onClose}>Done</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
