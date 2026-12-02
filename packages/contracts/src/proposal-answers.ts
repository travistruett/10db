import { ProposalKind } from './states';

/**
 * The stored answers of a proposal card that is not a new task's or a principle's: the daemon acts on these
 * values, so they stay as they are, and the builder reads `PROPOSAL_ANSWER_LABELS` on the buttons.
 */
export const ProposalAnswer = { Accept: 'accept', Reject: 'reject' } as const;
export type ProposalAnswer = (typeof ProposalAnswer)[keyof typeof ProposalAnswer];

/** What accepting a proposal does, by the kind it declares, as the label of the Accept button. */
export const PROPOSAL_ACCEPT_LABELS: Readonly<Record<ProposalKind, string>> = {
  [ProposalKind.NewTask]: 'Create Task',
  [ProposalKind.ChangeTask]: 'Change the Task',
  [ProposalKind.Principle]: 'Add Rule',
  [ProposalKind.Note]: 'Save Note',
  [ProposalKind.PlanReview]: 'Add Plan Review',
  [ProposalKind.Watchpoint]: 'Change Watchpoints',
  [ProposalKind.Workspace]: 'Open Settings › Workspace',
};

/** The Reject button's label, the same for every kind. */
export const PROPOSAL_REJECT_LABEL = 'Reject';

/** The line saying what accepting does, by kind: the Accept option's description. */
export const PROPOSAL_ACCEPT_EFFECTS: Readonly<Record<ProposalKind, string>> = {
  [ProposalKind.NewTask]: 'Adds it to the Board as a task',
  [ProposalKind.ChangeTask]: 'Changes the task as the proposal says',
  [ProposalKind.Principle]: 'Adds the rule, at the scope you pick',
  [ProposalKind.Note]: 'Saves the note on record',
  [ProposalKind.PlanReview]:
    'Adds a Plan Review step after the plan, while the plan is still being written',
  [ProposalKind.Watchpoint]: 'Changes your watchpoints as the card shows',
  [ProposalKind.Workspace]:
    'Counted on the project’s shared-folder card; the workspace is a setting',
};
