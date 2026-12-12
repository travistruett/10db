import {
  JudgeBudget,
  JudgeDecision,
  JudgeOutcome,
  LimitName,
  type ProjectDto,
} from '@10db/contracts';
import type { AssessReading, Judge } from '../judge';
import { LIMIT_QUESTIONS } from '../trust';
import type { UnlistedContext } from './prove';

// A host no public-download family covers is put to 10db's limits judge as the send-data-out question. A
// clear pass lets the setup run reach it for itself; doubt, a judge that is off or has no account, and
// an error all leave it refused. The run never waits on the builder for the judge's doubt.

/** The lowest floor the limits are read at: under one half a call could be both likely and unlikely. */
const FLOOR_MIN = 0.5;

/** Whether the yes-probability of "sends data out" is clear enough to allow, as the limits decision reads it. */
function clearPass(probabilities: Readonly<Record<string, number>>, floor: number): boolean {
  const f = Math.max(floor, FLOOR_MIN);
  const p = probabilities[LimitName.SendsDataOut] ?? 1;
  // Written as 1 - p over f, so a probability of exactly 1 - f stays doubted in floating point.
  return 1 - p > f;
}

function reading(probabilities: Readonly<Record<string, number>>, floor: number): AssessReading {
  const pass = clearPass(probabilities, floor);
  return {
    answer: pass ? 'allow' : 'refuse',
    confidence: probabilities[LimitName.SendsDataOut] ?? 1,
    outcome: pass ? JudgeOutcome.Acted : JudgeOutcome.BelowFloor,
  };
}

/** The hosts the judge clears for a setup run, asked once with every host and the command that was refused. */
export function createUnlistedHostJudge(deps: {
  readonly judge: Pick<Judge, 'assess'>;
}): (hosts: readonly string[], context: UnlistedContext) => Promise<string[]> {
  return async (hosts, context) => {
    const project: ProjectDto = context.project;
    // The judge never throws by its contract; a call that does is no pass.
    const answer = await deps.judge
      .assess({
        decision: JudgeDecision.CrossesLimit,
        state: {
          call: {
            what: 'A command 10db runs to set up the project in a throwaway copy tried to reach hosts that are not on the allowed list. Allowing them lets this one setup run connect to them.',
            command: context.command,
            hosts,
          },
          project: { name: project.name },
        },
        questions: { [LimitName.SendsDataOut]: LIMIT_QUESTIONS[LimitName.SendsDataOut] },
        read: reading,
        budget: JudgeBudget.Unattended,
        projectId: project.id,
      })
      .catch(() => null);
    if (answer === null || answer.kind !== 'answered') return [];
    return clearPass(answer.probabilities, answer.floor) ? [...hosts] : [];
  };
}
