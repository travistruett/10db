// A second opinion: another model, on an account the builder picks, reviews a session's work. `service.ts` is the
// opinion's state machine over its transcript item (`store.ts`); `runs.ts` is what runs the reviewer.

export { createSecondOpinions, type SecondOpinions, type SecondOpinionsDeps } from './service';
export {
  contextDirOf,
  createSecondOpinionRuns,
  type SecondOpinionRuns,
  type SecondOpinionRunsDeps,
} from './runs';
export { secondOpinionHooks } from './owner';
export { createSecondOpinionReturn, type SecondOpinionReturn } from './return';
export { opinionsOf } from './store';
