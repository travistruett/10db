import { JudgeKind, RadarToolName, ResearchSearchMode } from '@10db/contracts';
import { stringField } from '../guard';
import { judgeShapeCall, type ShapeAccess } from '../shape';
import { grepGlobRefused, linkRefusal, targetRefused } from './read-paths';
import { refusedShell } from './shell-reads';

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
      mode === ResearchSearchMode.CodexLive ||
      (mode === ResearchSearchMode.FetchOnly && call.toolName === 'WebFetch');
    return has
      ? judgeShapeCall(call, { ...access, judge: JudgeKind.Native })
      : deny(`${call.toolName} is not available to this run on this account.`);
  }
  if (READ_TOOLS.has(call.toolName)) {
    // Read, Grep and Glob are refused a target that names a key or credential file, whether a path or a glob.
    // A broad Grep over the project is allowed: its output is what the baseline already trusts the run with.
    // A Grep `glob` stands for several globs (`globPieces`), each judged alone. Grep's `type` names a file
    // kind, not a path, and ripgrep's type filter still skips what .gitignore hides, so it is not judged.
    const glob = stringField(call.toolInput, 'glob');
    const target =
      [
        stringField(call.toolInput, 'file_path'),
        stringField(call.toolInput, 'path'),
        call.toolName === 'Glob' ? stringField(call.toolInput, 'pattern') : null,
      ].find((value) => value !== null && targetRefused(value)) ??
      (glob !== null && grepGlobRefused(glob) ? glob : undefined);
    // A tracked link with an innocent name may lead to a secret or out of the checkout.
    const link = [stringField(call.toolInput, 'file_path'), stringField(call.toolInput, 'path')]
      .map((value) => (value === null ? null : linkRefusal(value, access.checkout)))
      .find((value) => value !== null);
    if (link != null) return deny(`${call.toolName}: ${link}.`);
    if (call.toolName === 'Bash') {
      const refused = refusedShell(stringField(call.toolInput, 'command') ?? '', access.checkout);
      if (refused !== null) return deny(`A Radar run reads files only plainly: ${refused}.`);
    }
    if (target != null)
      return deny(
        `${call.toolName} may not read ${target}: a Radar run does not read keys, credentials or secrets.`,
      );
    const verdict = judgeShapeCall(call, access);
    return verdict.decision === 'ask'
      ? deny(`${call.toolName} would wait on the builder, and a Radar run asks nothing.`)
      : verdict;
  }
  return deny(
    `${call.toolName} is not available to a Radar run: it reads, searches and files one report.`,
  );
}
