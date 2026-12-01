import { FileReportInput } from './research';

/** The tools on 10db's own server that a Radar run's session calls. */
export const RadarToolName = { FileReport: 'file_report' } as const;
export type RadarToolName = (typeof RadarToolName)[keyof typeof RadarToolName];

export const RadarToolInputs = { [RadarToolName.FileReport]: FileReportInput } as const;

/** What a Radar run's agent reads about each tool. */
export const RADAR_TOOL_DESCRIPTIONS: Readonly<Record<RadarToolName, string>> = {
  [RadarToolName.FileReport]:
    'File the run\'s one report and end the run: a brief (at most 1,200 characters, written for the builder), the findings, the claims you relied on and what you set aside. An act finding needs at least one source of kind "primary" that you fetched. When nothing applies to the builder\'s projects, file an empty findings list and say so in the brief. A refusal names what to fix; fix it and file again. Call it once.',
};
