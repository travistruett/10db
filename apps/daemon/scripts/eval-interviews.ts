import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import {
  askPrompt,
  draftPrompt,
  findPrompt,
  readDrafts,
  readOffers,
  readQuestions,
  STEP_MODELS,
} from '../src/interviews';
import { askModel, NoAnswer, Via } from './eval-interviews/ask-model';
import {
  answeredQuestions,
  askCases,
  askMaterial,
  draftCases,
  EVALS_DIR,
  evidenceOf,
  findCases,
  findMaterial,
  Step,
} from './eval-interviews/cases';
import { GATES, gradeAsk, gradeDraft, gradeFind, type Trial } from './eval-interviews/grade';

/**
 * Grades one step of Knowledge's interviews on invented projects with planted gaps and traps: `find` picks subjects,
 * `ask` writes the questions, `draft` words the builder's answers. Each uses the prompt and the reader 10db uses. The
 * result goes where 10db's Evals page reads it, `evals/reports/interviews-<step>/<UTC time>.json`.
 *
 *   make eval-interviews STEP=find|ask|draft
 *
 * It asks through OpenRouter when `OPENROUTER_API_KEY` is set, which is how the Evals page runs it, and otherwise on
 * the plan Claude Code is signed in to; `--via codex` uses Codex's. `EVAL_MODELS` names the models to grade, separated
 * by commas; with none, each step uses the Claude model of its tier. Real calls: it never runs in CI.
 */

const Env = z.object({
  OPENROUTER_API_KEY: z.string().min(1).optional(),
  EVAL_MODELS: z.string().default(''),
});
const Args = z.object({
  step: z.enum(Step),
  via: z.enum(Via).optional(),
  repeat: z.coerce.number().int().min(1).max(10).default(3),
  /** Only the case of this id. */
  case: z.string().optional(),
});

const AT_ONCE = 4;

/** What one case puts to the model, and what its reply comes to; null when the reply can't be read. */
interface Asked {
  readonly id: string;
  /** The trials one reply is graded as, which are all missed when it can't be read or never comes. */
  readonly trials: readonly string[];
  readonly prompt: string;
  readonly grade: (reply: string) => readonly Trial[] | null;
}

function asked(step: Step): Asked[] {
  switch (step) {
    case Step.Find:
      return findCases().map((c) => {
        const evidence = evidenceOf(c.evidence);
        const material = findMaterial(c, evidence);
        return {
          id: c.id,
          trials: [c.id],
          prompt: findPrompt(material),
          grade: (reply) => {
            const offers = readOffers(reply, material);
            return offers === null ? null : [gradeFind(c, evidence, offers)];
          },
        };
      });
    case Step.Ask:
      return askCases().map((c) => {
        const evidence = evidenceOf(c.evidence);
        const material = askMaterial(c, evidence);
        return {
          id: c.id,
          trials: [c.id],
          prompt: askPrompt(material),
          grade: (reply) => {
            const questions = readQuestions(reply, material);
            return questions === null ? null : [gradeAsk(c, evidence, questions)];
          },
        };
      });
    case Step.Draft:
      return draftCases().map((c) => {
        const evidence = evidenceOf(c.evidence);
        const questions = answeredQuestions(c, evidence);
        return {
          id: c.id,
          trials: c.answers.map((a) => `${c.id}/${a.id}`),
          prompt: draftPrompt(questions),
          grade: (reply) => {
            const drafts = readDrafts(reply, questions);
            return drafts === null ? null : gradeDraft(c, evidence, drafts);
          },
        };
      });
  }
}

/** Changes with what the step is graded on, and not with the prompt being graded. */
const fingerprintOf = (step: Step): string =>
  createHash('sha256')
    .update(readFileSync(join(EVALS_DIR, 'interviews', `${step}.json`)))
    .update(readFileSync(join(import.meta.dirname, 'eval-interviews/cases.ts')))
    .update(readFileSync(join(import.meta.dirname, 'eval-interviews/grade.ts')))
    .digest('hex')
    .slice(0, 16);

const median = (of: readonly number[]): number | null =>
  of.length === 0 ? null : (of.toSorted((a, b) => a - b)[Math.floor(of.length / 2)] ?? null);

const env = Env.parse(process.env);
const { step, repeat, ...args } = Args.parse(
  parseArgs({
    options: {
      step: { type: 'string' },
      via: { type: 'string' },
      repeat: { type: 'string' },
      case: { type: 'string' },
    },
  }).values,
);
if (process.env['CI'] !== undefined)
  throw new Error('This eval makes real calls and never runs in CI.');
const via = args.via ?? (env.OPENROUTER_API_KEY === undefined ? Via.Claude : Via.OpenRouter);
const named = env.EVAL_MODELS.split(',')
  .map((m) => m.trim())
  .filter((m) => m !== '');
const cases = asked(step).filter((c) => args.case === undefined || c.id === args.case);

/** Every case `repeat` times on one model, as a slot of the report. */
async function gradeModel(picked: string | null) {
  const queue = cases.flatMap((c) => Array.from({ length: repeat }, () => c));
  const trials: Trial[] = [];
  const replies: { readonly case: string; readonly text: string }[] = [];
  let unanswered = 0;
  const outcomes: Record<string, number> = {};
  const took: number[] = [];
  const costs: (number | null)[] = [];
  let served: string | null = null;
  const count = (outcome: string, { trials: graded }: Asked): void => {
    outcomes[outcome] = (outcomes[outcome] ?? 0) + graded.length;
  };
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      const began = Date.now();
      try {
        const answer = await askModel(
          via,
          next.prompt,
          STEP_MODELS[step],
          picked,
          env.OPENROUTER_API_KEY,
        );
        served = answer.model;
        took.push(Date.now() - began);
        costs.push(answer.costUsd);
        replies.push({ case: next.id, text: answer.text });
        const graded = next.grade(answer.text);
        count(graded === null ? 'validation_failed' : 'ok', next);
        trials.push(
          ...(graded ??
            next.trials.map((name) => ({
              name,
              held: Object.fromEntries(Object.keys(GATES[step]).map((gate) => [gate, false])),
              problems: [`not the JSON asked for: ${answer.text.slice(0, 200)}`],
            }))),
        );
      } catch (error) {
        if (!(error instanceof NoAnswer)) throw error;
        unanswered += next.trials.length;
        count('provider_error', next);
        console.error(`  ${next.id}: ${error.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  // A call that got no answer stays in every rate: a run that mostly failed proves nothing.
  const all = trials.length + unanswered;
  const gates = Object.fromEntries(
    Object.entries(GATES[step]).map(([gate, minimum]) => {
      const held = trials.filter((t) => t.held[gate] === true).length;
      const rate = all === 0 ? 0 : held / all;
      return [gate, { rate, minimum, passed: rate >= minimum }];
    }),
  );
  return {
    slug: picked ?? served ?? 'none',
    passed: Object.values(gates).every((gate) => gate.passed),
    trials: all,
    gates,
    cost: {
      total:
        costs.length === 0 || costs.includes(null)
          ? null
          : costs.reduce<number>((a, c) => a + (c ?? 0), 0),
    },
    latency_ms: { p50: median(took) },
    outcomes,
    cases: trials.map((t) => ({
      name: t.name,
      source_case: t.name,
      failed: t.problems.length > 0,
      assertions: t.held,
      problems: t.problems,
    })),
    // What was graded, so a miss can be read without asking again.
    replies,
  };
}

const slots = [];
for (const model of named.length === 0 ? [null] : named) {
  const slot = await gradeModel(model);
  slots.push(slot);
  console.log(
    `\n${slot.slug}: ${slot.passed ? 'passed' : 'failed'}, ${String(slot.trials)} trials`,
  );
  for (const [gate, { rate, minimum, passed }] of Object.entries(slot.gates))
    console.log(
      `  ${passed ? 'ok  ' : 'FAIL'} ${gate}: ${(rate * 100).toFixed(0)}% (needs ${(minimum * 100).toFixed(0)}%)`,
    );
  for (const { name, problems } of slot.cases)
    for (const problem of problems) console.log(`    ${name}: ${problem}`);
}

const report = {
  task: `interviews-${step}`,
  fingerprint: fingerprintOf(step),
  repeat,
  passed: slots.every((slot) => slot.passed),
  slots,
};
const folder = join(EVALS_DIR, 'reports', report.task);
mkdirSync(folder, { recursive: true });
const file = join(folder, `${new Date().toISOString().replace(/[-:.]/g, '')}.json`);
writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
console.log(`\n${relative(process.cwd(), file)}`);
process.exitCode = report.passed ? 0 : 1;
