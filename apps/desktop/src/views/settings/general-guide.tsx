import { Badge, Divider, Group, Stack, Table, Text } from '@mantine/core';
import { Fragment } from 'react';
import { PageGuide, STILL_SURFACE, type PageGuideHandle } from '../../shell/page-guide';

export const GENERAL_GUIDE = 'How Your Folder and Separate Copies Work';

// Stills of tasks in a folder and in copies, drawn in the Board's words. Nothing in them is live.

interface Place {
  readonly task: string;
  readonly where: string;
  readonly state: string;
  readonly waits: boolean;
}

function PlacesPicture({ places }: { readonly places: readonly Place[] }) {
  return (
    <Stack gap={0} style={STILL_SURFACE}>
      {places.map((place, index) => (
        <Fragment key={place.task}>
          {index === 0 ? null : <Divider />}
          <Group gap={8} wrap="nowrap" px={10} py={6}>
            <Text size="xs" fw={500} truncate style={{ flex: 1, minWidth: 0 }}>
              {place.task}
            </Text>
            <Badge
              size="sm"
              tt="none"
              fw={500}
              variant="light"
              color="gray"
              style={{ flex: 'none' }}
            >
              {place.where}
            </Badge>
            <Text
              fz={11}
              w={104}
              ta="right"
              c={place.waits ? 'yellow' : 'teal'}
              style={{ flex: 'none' }}
            >
              {place.state}
            </Text>
          </Group>
        </Fragment>
      ))}
    </Stack>
  );
}

const ROWS: readonly (readonly [string, string, string])[] = [
  [
    'Where commits go',
    'Your checkout, on the branch you have out.',
    "A copy's own branch. Commit Directly moves your branch to it after review and the gate pass; Pull Requests opens a pull request.",
  ],
  [
    'What you see, and when',
    'Each change as it is made, in your editor.',
    'Nothing in your folder until it lands.',
  ],
  [
    'What runs at once',
    'One task. The others wait for the folder.',
    'Up to Most Tasks at Once, held back when memory is short. Landings go one at a time.',
  ],
  [
    'What it needs',
    'Nothing.',
    'Commit Directly needs a gate command. A database per copy if tasks need one (the copy set-up command).',
  ],
  [
    "What it can't do",
    'Run two tasks together. A waiting task is moved aside when another needs the folder, and comes back at its next start.',
    'Take a task with no review step or one that changes dependencies: those run in Your Folder and say why. Show pictures before landing, unless the project has a copy app command.',
  ],
  ['Disk and memory', 'None extra.', "About 1 GB a copy, plus its containers' memory."],
];

function ModesTable() {
  return (
    <Table verticalSpacing={6} fz="xs">
      <Table.Thead>
        <Table.Tr>
          <Table.Th />
          <Table.Th>Your Folder</Table.Th>
          <Table.Th>Separate Copies</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {ROWS.map(([what, folder, copies]) => (
          <Table.Tr key={what}>
            <Table.Td fw={600}>{what}</Table.Td>
            <Table.Td>{folder}</Table.Td>
            <Table.Td>{copies}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

/** How Where Tasks Work plays out: a task in your folder, tasks in copies, and a copy landing. */
export function GeneralGuide({
  guide,
  project,
}: {
  readonly guide: PageGuideHandle;
  readonly project: string;
}) {
  return (
    <PageGuide
      guide={guide}
      lead="Where Tasks Work picks whether tasks change your folder or each work in a copy of it. Pick by what you want to see and what you can spare."
      steps={[
        {
          title: 'One task in your folder',
          caption:
            'Your Folder runs one task. Others wait, and you watch each change in your editor.',
          picture: (
            <PlacesPicture
              places={[
                { task: 'Promo codes', where: 'Your Folder', state: 'Running', waits: false },
                {
                  task: 'Dark mode',
                  where: 'Your Folder',
                  state: 'Waits for the folder',
                  waits: true,
                },
              ]}
            />
          ),
        },
        {
          title: 'Several copies at once',
          caption: 'Separate Copies run up to Most Tasks at Once, each with its own branch.',
          picture: (
            <PlacesPicture
              places={[
                { task: 'Promo codes', where: 'Copy 1', state: 'Running', waits: false },
                { task: 'Dark mode', where: 'Copy 2', state: 'Running', waits: false },
                { task: 'Faster totals', where: 'Copy 3', state: 'Running', waits: false },
              ]}
            />
          ),
        },
        {
          title: 'A copy lands',
          caption: 'A copy lands after review and the gate pass. Landings go one at a time.',
          picture: (
            <PlacesPicture
              places={[
                { task: 'Promo codes', where: 'Copy 1', state: 'Landing', waits: false },
                { task: 'Dark mode', where: 'Copy 2', state: 'Waits its turn', waits: true },
              ]}
            />
          ),
        },
      ]}
      example={<ModesTable />}
      scope={`These apply in ${project} only.`}
    />
  );
}
