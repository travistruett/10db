import { Delivery } from '@10db/contracts';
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

type Row = readonly [what: string, folder: string, copies: string];

const COPY_DISK =
  "Each copy is a full checkout and takes that much disk, plus its containers' memory.";

/** The table's rows for one delivery; every cell is a fact of that delivery. */
function rowsFor(delivery: Delivery): readonly Row[] {
  const pullRequests = delivery === Delivery.PullRequest;
  return [
    [
      'Where commits go',
      pullRequests
        ? 'A new branch cut from the base branch, in your checkout. 10db switches your checkout to it, and back when the work ships, closes or is abandoned, unless you moved it or left changes in it.'
        : 'Your checkout, on the branch you have out.',
      pullRequests
        ? "A copy's own branch. 10db opens a pull request, one at a time."
        : "A copy's own branch. After review and the gate pass, the base branch moves to it.",
    ],
    [
      'What you see, and when',
      'Each change as it is made, in your editor.',
      pullRequests
        ? 'Nothing in your folder. You see the work in its pull request.'
        : 'Nothing in your folder until it lands.',
    ],
    [
      'What runs at once',
      'One task. The others wait for the folder.',
      pullRequests
        ? 'As many as the Most Tasks at Once setting allows, held back when memory is short.'
        : 'As many as the Most Tasks at Once setting allows, held back when memory is short. Landings go one at a time.',
    ],
    [
      'What it needs',
      pullRequests ? 'A clean checkout to start.' : 'Nothing.',
      pullRequests ? 'Nothing extra.' : 'A gate command.',
    ],
    [
      "What it can't do",
      pullRequests
        ? 'Run two tasks together. A waiting task with uncommitted changes keeps the folder until it finishes.'
        : 'Run two tasks together. With a gate command, a waiting task is moved aside when another needs the folder, and comes back at its next start. Without one, a waiting task with uncommitted changes keeps the folder until it finishes.',
      pullRequests
        ? 'Run more tasks than memory allows.'
        : 'Take a task with no review step or one that changes dependencies: those run in Your Folder and say why. Show pictures before landing, unless the project has a Copy App Command.',
    ],
    ['Disk and memory', 'None extra.', COPY_DISK],
  ];
}

function ModesTable({ delivery }: { readonly delivery: Delivery }) {
  return (
    <Table verticalSpacing={6} fz="xs">
      <Table.Thead>
        <Table.Tr>
          <Table.Th w={160} />
          <Table.Th>Your Folder</Table.Th>
          <Table.Th>Separate Copies</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rowsFor(delivery).map(([what, folder, copies]) => (
          <Table.Tr key={what}>
            <Table.Td fw={600} miw={150} style={{ verticalAlign: 'top' }}>
              {what}
            </Table.Td>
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
  delivery,
}: {
  readonly guide: PageGuideHandle;
  readonly project: string;
  readonly delivery: Delivery;
}) {
  return (
    <PageGuide
      guide={guide}
      lead="Where Tasks Work picks whether tasks change your folder or each work in a separate copy (a git worktree) of it. Pick by what you want to see and what you can spare."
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
          caption:
            'Separate Copies run as many as the Most Tasks at Once setting allows, each with its own branch.',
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
          caption:
            delivery === Delivery.PullRequest
              ? "The copy's pull request is opened after review and the gate pass, and merges when its checks pass or you merge it."
              : 'A copy lands after review and the gate pass. Landings go one at a time.',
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
      example={<ModesTable delivery={delivery} />}
      scope={`These apply in ${project} only. A new default applies to tasks made from now on; tasks that already exist keep their own.`}
    />
  );
}
