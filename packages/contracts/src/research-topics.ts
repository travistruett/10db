import { z } from 'zod';
import {
  AccountId,
  ChatId,
  ProjectId,
  ResearchFindingId,
  ResearchRunId,
  ResearchTopicId,
} from './ids';
import { HttpsUrl, ResearchProjects, ResearchRunDto, ResearchSearchMode } from './research';
import { Effort } from './states';

// Radar topics (docs/superpowers/specs/2026-11-30-10db-radar-design.md, "M2"): standing questions that run on a
// rhythm, the settings that govern every topic, and the tools New Topic's conversation fills a draft with.

const Text = (max: number) => z.string().trim().min(1).max(max);

/** How often a topic runs: on a time of day, or when a new release appears. */
export const TopicEvery = {
  Daily: 'daily',
  Weekly: 'weekly',
  TwoWeeks: 'two_weeks',
  Monthly: 'monthly',
  OnRelease: 'on_release',
} as const;
export type TopicEvery = (typeof TopicEvery)[keyof typeof TopicEvery];

/** A rhythm's time of day, `HH:MM` on the builder's clock. */
const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'A time is HH:MM, 24 hours');

/** Where a release topic watches: a GitHub repository's latest release or an npm package's latest version. */
export const ReleaseSource = { Github: 'github', Npm: 'npm' } as const;
export type ReleaseSource = (typeof ReleaseSource)[keyof typeof ReleaseSource];

const GITHUB_REPOSITORY = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const NPM_PACKAGE = /^(?:@[a-z0-9][a-z0-9._~-]{0,213}\/)?[a-z0-9][a-z0-9._~-]{0,213}$/;

/** The smallest version step that counts as a new release. */
export const ReleaseLevel = { Any: 'any', Minor: 'minor', Major: 'major' } as const;
export type ReleaseLevel = (typeof ReleaseLevel)[keyof typeof ReleaseLevel];

/** How often an on-release topic reads its feed. */
export const ReleaseCheck = { Daily: 'daily', Weekly: 'weekly' } as const;
export type ReleaseCheck = (typeof ReleaseCheck)[keyof typeof ReleaseCheck];

/** What a release topic watches. `name` is `owner/repo` for GitHub and a package name (scoped allowed) for npm. */
export const TopicRelease = z
  .strictObject({
    source: z.enum(ReleaseSource),
    name: z.string().trim().min(1).max(214),
    level: z.enum(ReleaseLevel).default(ReleaseLevel.Any),
  })
  .superRefine((release, ctx) => {
    const ok =
      release.source === ReleaseSource.Github
        ? GITHUB_REPOSITORY.test(release.name) && !release.name.includes('..')
        : NPM_PACKAGE.test(release.name);
    if (!ok)
      ctx.addIssue({
        code: 'custom',
        message:
          release.source === ReleaseSource.Github
            ? 'A GitHub repository is owner/repo'
            : 'An npm package is its name, such as lodash or @scope/name',
        path: ['name'],
      });
  });
export type TopicRelease = z.infer<typeof TopicRelease>;

const TimedEvery = z.enum([
  TopicEvery.Daily,
  TopicEvery.Weekly,
  TopicEvery.TwoWeeks,
  TopicEvery.Monthly,
]);

/**
 * When a topic runs, in the Mac's local time. `weekday` is 0 (Sunday) to 6 and belongs to the weekly and
 * two-weekly rhythms; `dayOfMonth` belongs to the monthly one, and a day past the month's end runs on its last
 * day. An on-release rhythm names what it watches and checks it daily or weekly (on `weekday`) at `time`.
 */
export const TopicRhythm = z.union([
  z
    .strictObject({
      every: TimedEvery,
      weekday: z.int().min(0).max(6).optional(),
      dayOfMonth: z.int().min(1).max(31).optional(),
      time: TimeOfDay,
    })
    .superRefine((rhythm, ctx) => {
      const weekly = rhythm.every === TopicEvery.Weekly || rhythm.every === TopicEvery.TwoWeeks;
      if (weekly && rhythm.weekday === undefined)
        ctx.addIssue({
          code: 'custom',
          message: 'A weekly rhythm names its weekday',
          path: ['weekday'],
        });
      if (rhythm.every === TopicEvery.Monthly && rhythm.dayOfMonth === undefined)
        ctx.addIssue({
          code: 'custom',
          message: 'A monthly rhythm names its day of the month',
          path: ['dayOfMonth'],
        });
    }),
  z
    .strictObject({
      every: z.literal(TopicEvery.OnRelease),
      release: TopicRelease,
      check: z.enum(ReleaseCheck),
      weekday: z.int().min(0).max(6).optional(),
      time: TimeOfDay,
    })
    .superRefine((rhythm, ctx) => {
      if (rhythm.check === ReleaseCheck.Weekly && rhythm.weekday === undefined)
        ctx.addIssue({
          code: 'custom',
          message: 'A weekly check names its weekday',
          path: ['weekday'],
        });
    }),
]);
export type TopicRhythm = z.infer<typeof TopicRhythm>;

/** A topic's state: a draft is being written in New Topic and never runs on its own. */
export const TopicState = { Draft: 'draft', Active: 'active', Paused: 'paused' } as const;
export type TopicState = (typeof TopicState)[keyof typeof TopicState];

/** When a scheduled report reaches the Inbox. */
export const TellMe = { Actionable: 'actionable', Every: 'every' } as const;
export type TellMe = (typeof TellMe)[keyof typeof TellMe];

export const TopicSourceKind = { Primary: 'primary', Lead: 'lead' } as const;
export type TopicSourceKind = (typeof TopicSourceKind)[keyof typeof TopicSourceKind];

export const TopicSource = z.strictObject({
  url: HttpsUrl,
  kind: z.enum(TopicSourceKind),
});
export type TopicSource = z.infer<typeof TopicSource>;

/** Every field the builder, or New Topic's agent, may set on a topic's brief. */
export const TopicBriefFields = z.strictObject({
  name: Text(80),
  objective: Text(2000),
  projects: ResearchProjects,
  measures: z.array(Text(300)).max(20),
  reads: z.array(Text(500)).max(30),
  exclusions: z.array(Text(300)).max(20),
  sources: z.array(TopicSource).max(30),
  rhythm: TopicRhythm,
});
export type TopicBriefFields = z.infer<typeof TopicBriefFields>;

/** `PATCH /radar/topics/:id`: the builder's direct edit of any field. */
export const ResearchTopicPatch = TopicBriefFields.partial().extend({
  /** null returns the topic to the account its projects use (or Settings' for several). */
  accountId: AccountId.nullable().optional(),
  capTokens: z.int().min(1000).max(5_000_000).nullable().optional(),
  tellMe: z.enum(TellMe).nullable().optional(),
  /** null returns the topic's runs to the account's default model and effort. */
  model: z.string().min(1).max(200).nullable().optional(),
  effort: z.enum(Effort).nullable().optional(),
});
export type ResearchTopicPatch = z.infer<typeof ResearchTopicPatch>;

/** The starter topics New Topic offers, in the order its menu lists them. */
export const TopicStarterId = {
  ClaudeCodeReleases: 'claude_code_releases',
  CodexReleases: 'codex_releases',
  AgenticPractices: 'agentic_practices',
  DependencyWatch: 'dependency_watch',
  StackPractices: 'stack_practices',
  ModelNews: 'model_news',
} as const;
export type TopicStarterId = (typeof TopicStarterId)[keyof typeof TopicStarterId];

/** What a starter is called in New Topic's menu and on its cards. */
export const TOPIC_STARTER_NAMES: Readonly<Record<TopicStarterId, string>> = {
  [TopicStarterId.ClaudeCodeReleases]: 'Claude Code releases',
  [TopicStarterId.CodexReleases]: 'Codex releases',
  [TopicStarterId.AgenticPractices]: 'Agentic coding practices',
  [TopicStarterId.DependencyWatch]: 'Dependency watch',
  [TopicStarterId.StackPractices]: 'Stack best practices',
  [TopicStarterId.ModelNews]: 'Model news',
};

/** One release watch New Topic recommends for a project, read from what the project's own manifests depend on. */
export const TopicRecommendation = z.strictObject({
  release: TopicRelease,
  /** What the framework or tool is called, such as `Django`. */
  displayName: z.string().min(1).max(80),
  /** The evidence, in the builder's words: what the project uses, and in which manifest. */
  why: z.string().min(1).max(300),
  /** The version the project pins, only when its manifest names one exactly. */
  version: z.string().nullable(),
});
export type TopicRecommendation = z.infer<typeof TopicRecommendation>;

/** `GET /radar/recommendations?project=<id>`: at most five, best first. */
export const TopicRecommendationsDto = z.strictObject({
  recommendations: z.array(TopicRecommendation),
});
export type TopicRecommendationsDto = z.infer<typeof TopicRecommendationsDto>;

/** `POST /radar/topics/draft`: a draft the builder fills in; it starts no conversation. */
export const StartTopicDraftBody = z
  .strictObject({
    projects: ResearchProjects,
    /** Track This passes the one-off run's input; the draft's objective starts as its first 2,000 characters. */
    seedText: z.string().trim().min(1).max(100_000).optional(),
    /** A starter fills the draft's brief. */
    starter: z.enum(TopicStarterId).optional(),
    /** A recommended release watch fills the draft's brief for a dependency, in the body's project. */
    recommendation: TopicRecommendation.pick({ release: true, displayName: true }).optional(),
  })
  .refine((body) => body.starter === undefined || body.recommendation === undefined, {
    message: 'A draft starts from a template or a recommendation, not both',
    path: ['recommendation'],
  });
export type StartTopicDraftBody = z.infer<typeof StartTopicDraftBody>;

export const TopicActedOn = z.strictObject({
  acted: z.int().nonnegative(),
  shown: z.int().nonnegative(),
});
export type TopicActedOn = z.infer<typeof TopicActedOn>;

export const ResearchTopicDto = z.strictObject({
  id: ResearchTopicId,
  state: z.enum(TopicState),
  name: z.string(),
  objective: z.string(),
  projects: ResearchProjects,
  measures: z.array(z.string()),
  reads: z.array(z.string()),
  exclusions: z.array(z.string()),
  sources: z.array(TopicSource),
  /** Null while a draft has none. */
  rhythm: TopicRhythm.nullable(),
  accountId: AccountId.nullable(),
  capTokens: z.int().nullable(),
  tellMe: z.enum(TellMe).nullable(),
  model: z.string().nullable(),
  effort: z.enum(Effort).nullable(),
  lastRunAt: z.iso.datetime().nullable(),
  /** When the rhythm next runs it; null for a draft or a paused topic. */
  nextDueAt: z.iso.datetime().nullable(),
  /** An on-release topic's last version seen (run on, or recorded as the starting point); null until checked. */
  releaseSeen: z.string().nullable(),
  /** Why the last check could not read the feed; null when it could. */
  releaseError: z.string().nullable(),
  /** When an on-release topic's feed was last checked, read or not; null until then. */
  releaseCheckedAt: z.iso.datetime().nullable(),
  /** Findings acted on over findings shown, across the topic's reports. */
  actedOn: TopicActedOn,
  /** The conversation that fills a draft. */
  chatId: ChatId.nullable(),
  createdAt: z.iso.datetime(),
});
export type ResearchTopicDto = z.infer<typeof ResearchTopicDto>;

/** `GET /radar/topics`. */
export const ResearchTopicListDto = z.strictObject({ topics: z.array(ResearchTopicDto) });
export type ResearchTopicListDto = z.infer<typeof ResearchTopicListDto>;

/** `GET /radar/topics/:id`: the topic and its runs, newest first. */
export const ResearchTopicDetailDto = z.strictObject({
  topic: ResearchTopicDto,
  runs: z.array(ResearchRunDto),
});
export type ResearchTopicDetailDto = z.infer<typeof ResearchTopicDetailDto>;

/** What a refused save names: the fields a topic still needs before it can run. */
export const TOPIC_SAVE_NEEDS = ['objective', 'projects', 'rhythm'] as const;

/** `research.topic_changed`. */
export const ResearchTopicChangedData = z.strictObject({ topicId: ResearchTopicId });
export type ResearchTopicChangedData = z.infer<typeof ResearchTopicChangedData>;

/** The most tokens a run may use by default. */
export const RADAR_DEFAULT_CAP_TOKENS = 300_000;

/** Settings › Radar: `GET` and `PUT /settings/radar`. */
export const RadarSettingsDto = z.strictObject({
  /** Stops every scheduled topic; Research It and Run Now still run. */
  paused: z.boolean(),
  /** The account a topic that reads several projects runs on; null runs it on its first project's account. */
  everywhereAccountId: AccountId.nullable(),
  capTokens: z.int().min(1000).max(5_000_000),
  tellMe: z.enum(TellMe),
});
export type RadarSettingsDto = z.infer<typeof RadarSettingsDto>;

export const DEFAULT_RADAR_SETTINGS: RadarSettingsDto = {
  paused: false,
  everywhereAccountId: null,
  capTokens: RADAR_DEFAULT_CAP_TOKENS,
  tellMe: TellMe.Actionable,
};

/**
 * `GET /radar/run-target` query: what a run would read (`all`, or project ids joined by commas) and the account
 * a topic itself chose, when it did.
 */
export const RunTargetQuery = z.strictObject({
  projects: z.union([
    z.literal('all'),
    z
      .string()
      .transform((ids) => ids.split(','))
      .pipe(z.array(ProjectId).min(1)),
  ]),
  account: AccountId.optional(),
});
export type RunTargetQuery = z.infer<typeof RunTargetQuery>;

/**
 * `GET /radar/run-target`: the project a run's conversation goes to and the account it is billed to, resolved as
 * the launch resolves them. Null while there is no project to check.
 */
export const RunTargetDto = z.strictObject({
  projectId: ProjectId.nullable(),
  accountId: AccountId.nullable(),
});
export type RunTargetDto = z.infer<typeof RunTargetDto>;

/** `GET /radar/search-status`: the web each account's research runs have. */
export const RadarSearchStatusDto = z.strictObject({
  accounts: z.array(
    z.strictObject({
      accountId: AccountId,
      label: z.string(),
      mode: z.enum(ResearchSearchMode),
    }),
  ),
});
export type RadarSearchStatusDto = z.infer<typeof RadarSearchStatusDto>;

/** `GET /radar/search?q=`: where Radar's panel search matched. */
export const RadarSearchHit = z.strictObject({
  runId: ResearchRunId,
  findingId: ResearchFindingId.nullable(),
  /** What matched: the run's input, its report's brief or a finding's title. */
  kind: z.enum(['input', 'brief', 'finding']),
  text: z.string(),
});
export type RadarSearchHit = z.infer<typeof RadarSearchHit>;
export const RadarSearchDto = z.strictObject({ hits: z.array(RadarSearchHit) });
export type RadarSearchDto = z.infer<typeof RadarSearchDto>;

/** The chat tools New Topic's conversation fills the draft with; served to that draft's chat only. */
export const TopicDraftToolName = {
  GetTopicDraft: 'get_topic_draft',
  UpdateTopicDraft: 'update_topic_draft',
} as const;
export type TopicDraftToolName = (typeof TopicDraftToolName)[keyof typeof TopicDraftToolName];

export const TopicDraftToolInputs = {
  [TopicDraftToolName.GetTopicDraft]: z.strictObject({ draftId: ResearchTopicId.optional() }),
  [TopicDraftToolName.UpdateTopicDraft]: z.strictObject({
    draftId: ResearchTopicId.optional(),
    fields: TopicBriefFields.partial(),
  }),
} as const;

export const TOPIC_DRAFT_TOOL_DESCRIPTIONS: Readonly<Record<TopicDraftToolName, string>> = {
  [TopicDraftToolName.GetTopicDraft]:
    'Read the New Topic brief of this conversation as it stands (draftId is optional: it is the one linked to this chat), including every field the builder set by hand. Read it before you ask about a field, and never ask again about one that is filled.',
  [TopicDraftToolName.UpdateTopicDraft]:
    "Write fields of this conversation's New Topic brief (draftId is optional) that the builder has agreed to: name, objective, projects, measures, reads, exclusions, sources (each an https url, primary or lead) and rhythm (a time of day, or every: on_release with a release naming a GitHub repository or an npm package, the smallest step that counts, any, minor or major, how often it is checked, daily or weekly with a weekday, and the time of day). Send only the fields that changed, and only after the builder has agreed to them in this conversation; a suggestion is made in your reply, not written to the form.",
};
