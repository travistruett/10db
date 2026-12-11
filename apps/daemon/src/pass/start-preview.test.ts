import { PassStartDto, type ProjectInput } from '@10db/contracts';
import { acquireClaims, insertWorkstream } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { SetupPhase, timedSetup } from '../../test/setup-timing';
import { passStartPreview, type PassStartDeps } from './start-preview';

// Workbench spec §4.2: what Start Pass shows before a pass opens, read from the project and the rows.

const PROJECT: Partial<ProjectInput> = {
  areas: [
    { name: 'settings', globs: ['src/settings/**'], role: 'page', route: '/settings' },
    { name: 'people', globs: ['src/people/**'], role: 'page', route: '/people' },
    { name: 'billing', globs: ['src/billing/**'], role: 'page' },
    { name: 'src', globs: ['src/**'], role: 'shared' },
  ],
};

let h: DeliveryHarness;
afterEach(() => {
  timedSetup(SetupPhase.Close, () => {
    h.close();
  });
});

function harness(): DeliveryHarness {
  h = timedSetup(SetupPhase.World, () => createDeliveryHarness(PROJECT));
  return h;
}

/** The preview with no gate that calls Docker: the Docker lack is read by the route's own wiring. */
function preview(): Promise<PassStartDto> {
  const deps: PassStartDeps = {
    db: h.store.db,
    git: h.git,
    gateCallsDocker: () => Promise.resolve(false),
  };
  return passStartPreview(deps, h.project.id).then((dto) => PassStartDto.parse(dto));
}

describe('the Start Pass preview', () => {
  it('lists each page with its route, last change and its holder', async () => {
    harness();
    h.commit('src/settings/page.tsx', 'settings\n');
    h.commit('src/shared.ts', 'shared\n');
    const settingsAt = new Date(
      h.git$('log', '-1', '--format=%cI', '--', 'src/settings'),
    ).toISOString();
    const holder = h.addTask('People: tidy', { areas: ['people'] });
    h.state.write((ctx) => {
      const ws = insertWorkstream(ctx, holder.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
      acquireClaims(ctx, {
        projectId: h.project.id,
        workstreamId: ws.id,
        requests: [{ kind: 'area', name: 'people' }],
        leaseExpiresAt: '2099-01-01T00:00:00.000Z',
      });
    });

    const dto = await preview();

    expect(dto.pages).toEqual([
      {
        area: 'settings',
        label: 'Settings',
        route: '/settings',
        lastChangedAt: settingsAt,
        heldBy: null,
      },
      {
        area: 'people',
        label: 'People',
        route: '/people',
        lastChangedAt: null,
        heldBy: { taskId: holder.id, title: 'People: tidy' },
      },
      {
        area: 'billing',
        label: 'Billing',
        route: null,
        noRouteReason:
          '10db found no single address for it; set one in Settings › Areas and Hazards.',
        lastChangedAt: null,
        heldBy: null,
      },
    ]);
    expect(dto.refusal).toBeNull();
  });
});
