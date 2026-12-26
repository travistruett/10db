import { DEFAULT_JUDGE_CONFIG, JudgeStatusDto } from '@10db/contracts';

export function judgeStatusDto(overrides: Partial<JudgeStatusDto> = {}): JudgeStatusDto {
  return JudgeStatusDto.parse({
    config: DEFAULT_JUDGE_CONFIG,
    account: null,
    off: false,
    ...overrides,
  });
}
