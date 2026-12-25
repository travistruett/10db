import { DecisionModelDto, DEFAULT_JUDGE_CONFIG, JudgeStatusDto } from '@10db/contracts';
import { http, HttpResponse } from 'msw';
import { baseHandlers, daemonUrl, server } from './daemon';

export function judgeStatusDto(overrides: Partial<JudgeStatusDto> = {}): JudgeStatusDto {
  return JudgeStatusDto.parse({
    config: DEFAULT_JUDGE_CONFIG,
    account: null,
    off: false,
    ...overrides,
  });
}

export function decisionModelDto(overrides: Partial<DecisionModelDto> = {}): DecisionModelDto {
  return DecisionModelDto.parse({
    id: 'typesafe/jev-1.13',
    name: 'Jev 1.13',
    maker: 'TypeSafe',
    latest: false,
    inputUsdPerMillion: 0.042,
    outputUsdPerMillion: 0,
    cantCall: null,
    ...overrides,
  });
}

/** A judge with no calls, replays or measured decisions. */
export function serveJudge(status: JudgeStatusDto = judgeStatusDto()): void {
  server.use(
    http.get(daemonUrl('/judge'), () => HttpResponse.json(status)),
    http.get(daemonUrl('/judge/replays'), () => HttpResponse.json({ results: [], running: null })),
    http.get(daemonUrl('/judge/replay'), ({ request }) =>
      HttpResponse.json({
        decision: new URL(request.url).searchParams.get('decision'),
        logged: 0,
        keptDays: 7,
        known: 0,
        calls: 0,
        account: null,
        unavailable: null,
        models: [],
      }),
    ),
    http.get(daemonUrl('/judge/calls/page'), () => HttpResponse.json({ calls: [], total: 0 })),
    http.get(daemonUrl('/judge/decisions'), () =>
      HttpResponse.json({ since: '2026-10-14T12:00:00.000Z', decisions: [] }),
    ),
    http.get(daemonUrl('/judge/models'), () =>
      HttpResponse.json({
        models: [decisionModelDto()],
        fetchedAt: '2026-11-13T12:00:00.000Z',
      }),
    ),
    ...baseHandlers(),
  );
}
