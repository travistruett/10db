/** What a lane's call asks for that no lane or 10db can do. */
export const CapabilityGap = {
  OtherModel: 'other_model',
  FullGate: 'full_gate',
  Builder: 'builder',
} as const;
export type CapabilityGap = (typeof CapabilityGap)[keyof typeof CapabilityGap];

/** The tools whose text is checked. `report_blocked` is never refused for the builder: a step may be blocked on them. */
export type GapTool = 'propose' | 'wait_on_prerequisite' | 'report_blocked';

/** Verbs of getting or doing, with only their real endings: "runtime", "requirements" and "getters" are nouns. */
const GETTING = String.raw`(?:obtain(?:s|ed|ing)?|get(?:s|ting)?|request(?:s|ed|ing)?|run(?:s|ning)?|dispatch(?:es|ed|ing)?|need(?:s|ed|ing)?|require(?:s|d|ing)?)`;
/** "review" or "reviewer" (one, not "reviews" in general), or "second opinion". */
const REVIEW = /(?<![a-z])review(?:er)?\b|second opinion/i;
const MODEL_NAMES = String.raw`fable|opus|sonnet|haiku|gpt-?\d[\w.]*|(?:another|a different|different|cross)[- ](?:model|llm)s?`;
/** A model by name, or "another, a different or a cross model". */
const MODEL = new RegExp(String.raw`\b(?:${MODEL_NAMES})\b`, 'i');
/** A product noun a review or a model name can sit beside: "the Opus review page" is a screen, not a request. */
const PRODUCT =
  'page|screen|picker|option|setting|badge|column|field|label|summary|output|dropdown|menu|view|list';
const PRODUCT_USE = new RegExp(
  String.raw`\b(?:review(?:er)?s?|${MODEL_NAMES})\s+(?:${PRODUCT})s?\b`,
  'gi',
);
/** How far past the verb its review may stand, and the model with it. */
const REVIEW_REACH = 60;
const MODEL_REACH = 100;

function asksOtherModel(raw: string): boolean {
  const text = raw.replace(PRODUCT_USE, ' ');
  for (const verb of text.matchAll(new RegExp(String.raw`\b${GETTING}\b`, 'gi'))) {
    const at = verb.index;
    const review = REVIEW.exec(text.slice(at + verb[0].length, at + verb[0].length + REVIEW_REACH));
    if (review !== null && MODEL.test(text.slice(at, at + MODEL_REACH))) return true;
  }
  return false;
}

/** The gate named as something to run or wait for here; "in CI" is CI's work, and "full gate timings" is 10db's. */
const FULL_GATE = new RegExp(
  String.raw`\b(?:run(?:s|ning)?|execut(?:e|es|ed|ing)|wait(?:s|ing)? for|await(?:s|ing)?)\b[^.\n]{0,40}\b(?:make gate|full gate|full suite)\b(?!\s+(?:in|on) CI\b)`,
  'i',
);

/** The builder as the one to ask or wait on. No person's name is here. */
const BUILDER = [
  /\bask the builder\b/i,
  /\bask the user (?:whether|to approve|to decide)\b/i,
  new RegExp(
    String.raw`\b(?:wait(?:ing)? for|await|need|require|get|obtain|request)\w*\b[^.\n]{0,30}\bthe builder['’]s (?:approval|sign-?off|answer)\b`,
    'i',
  ),
];

/**
 * The gap the lane's own text asks for, or null. Each row needs a verb of getting or doing near its object, so
 * 10db's own vocabulary (a model picker, the landing gate, the builder's name in a header) matches nothing.
 */
export function capabilityGapIn(text: string, tool: GapTool): CapabilityGap | null {
  if (asksOtherModel(text)) return CapabilityGap.OtherModel;
  if (FULL_GATE.test(text)) return CapabilityGap.FullGate;
  if (tool !== 'report_blocked' && BUILDER.some((row) => row.test(text)))
    return CapabilityGap.Builder;
  return null;
}

/** What already covers the request in this run. */
export interface GapCovers {
  /** The run's planned steps include a Review step. */
  readonly reviewStep: boolean;
  /** The model that step resolves to, when it differs from this session's: null when it is the same model. */
  readonly otherReviewModel: string | null;
  /** This session can dispatch its own subagents (`capabilitiesOf(...).subagents`). */
  readonly subagents: boolean;
}

/**
 * The refusal's words: the reason, and the obligation that covers it. It claims only what is true of this
 * run. The tool adds the closing "Nothing was filed." or "Nothing was recorded.".
 */
export function capabilityRefusal(gap: CapabilityGap, covers: GapCovers): string {
  switch (gap) {
    case CapabilityGap.OtherModel: {
      const lead = 'A review by another model is not work a lane or a task can do.';
      const review = !covers.reviewStep
        ? `This task's rigor runs no Review step; say so in your handoff, since only the builder can raise it.`
        : covers.otherReviewModel === null
          ? `10db's Review step runs on this lane's model. A review by another model is the builder's routing choice in the playbook: say so in your handoff.`
          : `10db reviews this change in its Review step, on ${covers.otherReviewModel}, after your turn.`;
      return covers.subagents
        ? `${lead} ${review} You may still dispatch your own subagent inside this session.`
        : `${lead} ${review}`;
    }
    case CapabilityGap.FullGate:
      return 'Running the full gate is 10db’s job: it runs the landing gate after your turn. Run only the checks for what you changed.';
    case CapabilityGap.Builder:
      return 'A task can’t ask the builder anything. Use ask_human, or list it in a plan step’s builderCalls.';
    default:
      return gap satisfies never;
  }
}
