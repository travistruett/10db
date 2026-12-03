# Radar: names, model choice, triage proposals and Discuss beside the report

Size: **Feature** (contracts, one migration, routes, views). One implementer end to end, one review per slice
after it runs. Starts after #1304 and the ladder PR merge, because it builds on both.

## Brief

- **What changes for the builder:**
  - **Names:** a report names itself ("Django 6.1.4 security release") in the rail, Home and its title. Rename
    is in ⋯.
  - **Model and effort:** pick them for a Research It check, a topic or a Discuss chat with the Sessions model
    chip. The default is the account's Balanced model: Sonnet on Claude, Terra on Codex. Today it is Capable for
    runs and Balanced (which was Astra) for chats.
  - **Make a Task** is a split button. Its menu offers **Keep as Principle** or **Record a Decision** only when
    the run proposed one for that finding, already written. The standalone Keep as Principle goes.
  - **Discuss** (report or finding) opens docked beside the report, as Help Me Draft does. You never leave Radar.
    The setup message is hidden, and Discuss opens no Plan panel.
  - **Smaller:**
    - A session row's warning icon stays readable on hover, with its tooltip.
    - "Codex doesn't report background tasks." is gone.
- **What it buys:** reports you can tell apart, cost under control, triage without confusing options, and no lost
  place.
- **What could go wrong:**
  - A run on an older prompt files no name or proposal, so it falls back to the link and shows no menu.
  - A Balanced default may be too weak for a security bulletin. That's why the chip exists.
- **Calls you might disagree with:** Balanced as the default (Terra on Codex, which the scores show is Sonnet's
  peer; Sol is Opus's).
- **Needed from the builder:** nothing.

## Parts

1. **Contract and DB** (one migration, generated last, after the final merge of main):
   - **Runs:** `name` (≤ 80) and the builder's rename, plus `model` and `effort`. Null means the default.
   - **Topics:** `model` and `effort`.
   - **Findings:** `proposedPrinciple` (≤ 300) and `proposedDecision` (`question`, `choice`).
   - **`FileReportInput`:**
     - an optional `name`;
     - per finding, an optional `principle` and `decision`.
   - **Endpoints:**
     - `PATCH /radar/runs/:id` takes `{ name }`;
     - Research It's body, and a topic's save, take `model` and `effort`.
   - Every new GET goes in `screens/render-access.ts` and `screens/dev-ui-access.ts`.
2. **Daemon:**
   - The run launches on its own model and effort, else the account's Balanced top model (the same rule a
     chat's default uses).
   - Discuss creates its chat with `plan: false` and a model on the same rule.
   - The prompt (`first-message.ts`):
     - Name the report in at most 8 words, saying what it covers.
     - Propose a principle only when the finding teaches a lasting rule.
     - Propose a decision only when it asks the builder to choose between options.
     - Most findings propose neither.
3. **UI:**
   - **Names:** `runLabel` uses the name, then the input. Rename goes in the rail ⋯ and the report ⋯ (a small
     modal).
   - **The model chip:**
     - It is `ModelMenu` with the picked project's `chat-models` offer, in the Research It box beside Ideas and
       in a topic's Options.
     - It is hidden for All projects. With several projects picked, it takes the first project's account.
   - **Split Make a Task** goes in `finding-actions.tsx`, and the principle dialog opens prefilled with the
     proposal.
   - **Discuss docked:**
     - The report page holds a docked conversation panel. It reuses `topic-assistant.tsx` /
       `topic-conversation.tsx`'s docking, and it hides the setup message.
     - The rail folds as it does for Help Me Draft.
4. **Small:**
   - `views/sessions` session row: the warning icon keeps its place on hover, beside the close button, with its
     tooltip.
   - `conversation/background-tasks.tsx`: draw nothing where the harness can't report tasks.

## Tests

- **The e2e:** extend the Radar flow in `apps/desktop/e2e/sessions.spec.ts`:
  - rename a report;
  - the chip is shown;
  - a finding with a proposal shows the split menu, and its dialog is prefilled;
  - Discuss docks beside the report.

  The fake Claude adapter's Radar book needs a `name` and one proposal.
- No new unit test, unless a migration or a contract parser needs one under `.claude/rules/testing.md`.

## Provider parity

- The chip lists each account's own models: Claude plan, Bedrock, API key, ChatGPT/Codex and OpenRouter.
- **Discuss on Codex** depends on the Codex chat start fix, which is tracked separately. Until then, Discuss on a
  ChatGPT project shows Codex's own error (after #1304).
