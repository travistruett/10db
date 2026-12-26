import {
  deleteKind,
  getProject,
  insertKind,
  listKinds,
  moveKind,
  patchKind,
  setPlaybook,
} from '@10db/db';
import type { ApiServices } from '../api';
import type { StateStore } from '../events';
import { playbookView } from '../routing';
import { playbookInputs } from '../team';
import { keepingApprovals } from './kept-approvals';

/** The playbook, and the kinds as the HTTP API reads and writes them. */
export type PlaybookApiServices = Pick<
  ApiServices,
  | 'getPlaybook'
  | 'setPlaybook'
  | 'listKinds'
  | 'createKind'
  | 'patchKind'
  | 'deleteKind'
  | 'moveKind'
>;

export function createPlaybookServices(state: StateStore): PlaybookApiServices {
  return {
    getPlaybook(projectId) {
      // A missing project is a 404, not the global playbook.
      if (projectId !== null) getProject(state.db, projectId);
      return playbookView(playbookInputs(state.db, projectId).playbook);
    },
    setPlaybook: (projectId, input, by) =>
      state.write((ctx) => {
        keepingApprovals(ctx, projectId, by, () => {
          setPlaybook(ctx, projectId, input);
        });
        return playbookView(playbookInputs(ctx.tx, projectId).playbook);
      }),
    listKinds: () => listKinds(state.db),
    createKind: (input, by) =>
      state.write((ctx) => keepingApprovals(ctx, null, by, () => insertKind(ctx, input))),
    patchKind: (id, patch, by) =>
      state.write((ctx) => keepingApprovals(ctx, null, by, () => patchKind(ctx, id, patch))),
    deleteKind(id, by) {
      state.write((ctx) => {
        keepingApprovals(ctx, null, by, () => {
          deleteKind(ctx, id);
        });
      });
    },
    moveKind: (input) => state.write((ctx) => moveKind(ctx, input.kindId, input.position)),
  };
}
