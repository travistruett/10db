import { ReportLinearPostInput } from './linear-posts';

/** The tools on 10db's own server that a Linear reporter's session calls. */
export const ReporterToolName = {
  ReportLinearPost: 'report_linear_post',
} as const;
export type ReporterToolName = (typeof ReporterToolName)[keyof typeof ReporterToolName];

export const ReporterToolInputs = {
  [ReporterToolName.ReportLinearPost]: ReportLinearPostInput,
} as const;

export const REPORTER_TOOL_DESCRIPTIONS: Readonly<Record<ReporterToolName, string>> = {
  [ReporterToolName.ReportLinearPost]:
    "Hand 10db the comment for one owed update: its post id and the comment's body, nothing else (no footer; 10db adds it). Or give the post id with nothingToReport true when the update has nothing to say. When the update names a default status move, also give status: current, the issue's status name from get_issue, and statuses, every status of its team from list_issue_statuses (each with its name and type, and its position when Linear shows one); 10db picks the move and refuses the call without them. For a reconcile update, status also carries labels, the names of the labels the issue has (an empty list when it has none). The result's next lists the calls to make, in order, each with its arguments unchanged: save_comment and save_issue, or, when the update shows pictures, Linear's prepare_file_upload for one file and then this tool again with the post id alone, which answers the next file or the comment. Call it once per owed update, and again only when next says so.",
};
