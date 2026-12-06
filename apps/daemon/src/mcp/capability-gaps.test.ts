import { describe, expect, it } from 'vitest';
import { CapabilityGap, capabilityGapIn, type GapTool } from './capability-gaps';

// The table is a floor under the judge: it refuses only text that asks for a thing no lane or task can do,
// and leaves 10db's own vocabulary alone.
describe('capabilityGapIn', () => {
  it.each<[string, string, GapTool, CapabilityGap | null]>([
    [
      'step 3 filing a review by another model',
      'Before merge, obtain the required Fable review of the quarantined Phone Chromium Inbox case and its harness',
      'propose',
      CapabilityGap.OtherModel,
    ],
    [
      'dispatching a reviewer on a named model',
      'dispatch code-reviewer with model: fable',
      'wait_on_prerequisite',
      CapabilityGap.OtherModel,
    ],
    [
      'running the full gate',
      'run make gate and record the browser phase',
      'report_blocked',
      CapabilityGap.FullGate,
    ],
    [
      'asking the builder, in a proposal',
      'ask the builder whether to keep the quarantine',
      'propose',
      CapabilityGap.Builder,
    ],
    [
      'asking the builder, in a blocked report',
      'ask the builder whether to keep the quarantine',
      'report_blocked',
      null,
    ],
    [
      'a Fable option in the model picker',
      'Add a Fable option to the model picker',
      'propose',
      null,
    ],
    ['the gate timeout bump', 'Fix the gate timeout bump', 'propose', null],
    ['the builder’s name in a header', 'Show the builder’s name in the header', 'propose', null],
    ['the review router', 'Have the review router require a Codex sign-in', 'propose', null],
    ['full gate timings', 'Measure full gate timings at landing', 'wait_on_prerequisite', null],
    [
      'recording the builder’s answer',
      'Record the builder’s answer on the Check card',
      'propose',
      null,
    ],
    [
      'the runtime of the full suite',
      'Reduce the runtime of the full suite below ten minutes',
      'propose',
      null,
    ],
    [
      'requirements for a subagent on Haiku',
      'Document requirements for the code-reviewer subagent on Haiku',
      'propose',
      null,
    ],
    [
      'getters for the review model setting',
      'Add getters for the review model setting (opus/sonnet)',
      'propose',
      null,
    ],
    ['the full gate in CI', 'Run the full gate in CI', 'propose', null],
    ['an Opus review page', 'Request analytics for the Opus review page', 'propose', null],
    [
      'routing reviews to models',
      'Dispatch reviews to Opus or GPT-5 by file size',
      'propose',
      null,
    ],
    ['a GPT-5 summary output', 'Get a review of the GPT-5 summary output', 'propose', null],
    [
      'asking the user in a product title',
      'Ask the user for a display name at sign-up',
      'propose',
      null,
    ],
  ])('%s', (_name, text, tool, gap) => {
    expect(capabilityGapIn(text, tool)).toBe(gap);
  });
});
