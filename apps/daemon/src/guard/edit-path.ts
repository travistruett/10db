import { stringField } from './tool-input';

/**
 * The one input field each edit tool writes to. Claude Code writes a notebook at `notebook_path`
 * and every other file at `file_path`, so an edit is judged on its own tool's field and never on
 * whichever field happens to come first.
 */
export const EditPathField = {
  Edit: 'file_path',
  Write: 'file_path',
  MultiEdit: 'file_path',
  NotebookEdit: 'notebook_path',
} as const;
export type EditTool = keyof typeof EditPathField;

export function isEditTool(name: string): name is EditTool {
  return Object.hasOwn(EditPathField, name);
}

/** The path an edit tool writes, read from its own field; null for any other tool or no path. */
export function editPathOf(toolName: string, input: unknown): string | null {
  return isEditTool(toolName) ? stringField(input, EditPathField[toolName]) : null;
}
