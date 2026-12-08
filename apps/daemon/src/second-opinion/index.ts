// A second opinion: another model, on an account the builder picks, reviews a session's work. `service.ts` is the
// opinion's state machine over its transcript item (`store.ts`); `runs.ts` is what runs the reviewer.

export { createSecondOpinions, type SecondOpinions, type SecondOpinionsDeps } from './service';
export { type SecondOpinionRuns } from './runs';
