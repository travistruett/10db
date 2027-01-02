# apps/daemon/src/interviews

- Four questions to a model, a file each, holding its prompt and the reader of its reply: `find-question.ts` (subjects),
  `look-question.ts` (what to read and count), `ask-question.ts` (questions) and `draft-question.ts` (the builder's own
  words as records). `reading.ts` gathers what each is shown and asks it, at the tier and effort in `STEP_MODELS`;
  `service.ts` holds the interviews and what is under way
  (`docs/architecture/decisions/2027-01-01-an-interview-asks-the-builder-what-the-code-cannot-say.md`).
- A reader drops what it can't trust and never repairs it: evidence, parts and records are named by number, and a number
  that isn't on the list is gone.
- After changing a prompt, a reader or `STEP_MODELS`, run `make eval-interviews STEP=find|ask|draft` for that step. It
  takes one to two minutes on the signed-in Claude plan. The cases are in `apps/daemon/evals/interviews/`, all of them
  invented: never add a real project's words. A bug the builder meets in a question becomes a case there first.
- The eval's fingerprint is of its cases and grader, not the prompts, so results before and after a prompt change compare.
