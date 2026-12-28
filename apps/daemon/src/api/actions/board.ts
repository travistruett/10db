import {
  BoardColumnDelete,
  BoardColumnInput,
  BoardColumnPatch,
  KindInput,
  KindOrderInput,
  KindPatch,
} from '@10db/contracts';
import { type Actions, Who } from './action';

export const BOARD_ACTIONS = {
  'GET /projects/:projectId/board-columns': {
    name: 'board.list-columns',
    says: "List the columns of a project's board",
    who: Who.Agent,
  },
  'POST /projects/:projectId/board-columns': {
    name: 'board.add-column',
    says: "Add a column to a project's board",
    did: "added a column to a project's board",
    who: Who.Agent,
    body: { kind: 'json', schema: BoardColumnInput },
  },
  'PATCH /board-columns/:columnId': {
    name: 'board.change-column',
    says: 'Rename or move a column of the board',
    did: 'renamed or moved a column of the board',
    who: Who.Agent,
    body: { kind: 'json', schema: BoardColumnPatch },
  },
  'POST /board-columns/:columnId/delete': {
    name: 'board.delete-column',
    says: 'Delete a column of the board and move its tasks elsewhere',
    did: 'deleted a column of the board',
    who: Who.AskFirst,
    body: { kind: 'json', schema: BoardColumnDelete },
  },
  'GET /kinds': {
    name: 'board.list-kinds',
    says: 'List the kinds of task',
    who: Who.Agent,
  },
  'POST /kinds': {
    name: 'board.create-kind',
    says: 'Add a kind of task',
    did: 'added a kind of task',
    who: Who.Partly,
    yours: 'one that ends your approval of plans for work that has it',
    body: { kind: 'json', schema: KindInput },
  },
  'PUT /kinds/order': {
    name: 'board.move-kind',
    says: 'Move a kind of task to another place in the list',
    did: 'moved a kind of task to another place in the list',
    who: Who.Agent,
    body: { kind: 'json', schema: KindOrderInput },
  },
  'PATCH /kinds/:kindId': {
    name: 'board.change-kind',
    says: 'Change a kind of task, such as its name or lowest rigor',
    did: 'changed a kind of task',
    who: Who.Partly,
    yours: 'a change that ends your approval of plans for work that has it',
    body: { kind: 'json', schema: KindPatch },
  },
  'DELETE /kinds/:kindId': {
    name: 'board.delete-kind',
    says: 'Delete a kind of task',
    did: 'deleted a kind of task',
    who: Who.AskFirst,
    yours: 'one whose work has your approval of its plans, by its rigor or its Plan step',
  },
} as const satisfies Actions;
