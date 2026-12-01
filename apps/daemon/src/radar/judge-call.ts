import { JudgeKind, RadarToolName, ResearchSearchMode } from '@10db/contracts';
import { judgeShapeCall, type ShapeAccess } from '../shape';

type Call = Parameters<typeof judgeShapeCall>[0];
type Verdict = ReturnType<typeof judgeShapeCall>;

const FILE_REPORT = `mcp__10db__${RadarToolName.FileReport}`;
const WEB_TOOLS: ReadonlySet<string> = new Set(['WebSearch', 'WebFetch']);
const READ_TOOLS: ReadonlySet<string> = new Set(['Read', 'Grep', 'Glob', 'Bash']);
const SEARCH_TOOLS: ReadonlySet<string> = new Set(['ToolSearch', 'tool_search']);

const deny = (reason: string): Verdict => ({ decision: 'deny', reason });

/**
 * The PreToolUse answer for a call from a Radar run: the report tool, a tool search, reads of the project
 * and, where the run has web, the web tools, each as a Plan session's are judged (a page must be public
 * https, a query bounded). Nothing waits on the builder: what would ask is refused, and so is anything else.
 */
export function judgeRadarCall(call: Call, access: ShapeAccess, mode: ResearchSearchMode): Verdict {
  if (call.toolName === FILE_REPORT) return { decision: 'allow' };
  if (SEARCH_TOOLS.has(call.toolName)) return { decision: 'allow' };
  if (WEB_TOOLS.has(call.toolName)) {
    const has =
      mode === ResearchSearchMode.Web ||
      (mode === ResearchSearchMode.FetchOnly && call.toolName === 'WebFetch');
    return has
      ? judgeShapeCall(call, { ...access, judge: JudgeKind.Native })
      : deny(`${call.toolName} is not available to this run on this account.`);
  }
  if (READ_TOOLS.has(call.toolName)) {
    const verdict = judgeShapeCall(call, access);
    return verdict.decision === 'ask'
      ? deny(`${call.toolName} would wait on the builder, and a Radar run asks nothing.`)
      : verdict;
  }
  return deny(
    `${call.toolName} is not available to a Radar run: it reads, searches and files one report.`,
  );
}
