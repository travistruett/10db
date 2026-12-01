# Task 2: the acceptance read

Read the index's Brief and Global Constraints first. Size: Core (the rule table that decides what is sent back,
what is set aside and what reaches the builder). Depends on task 1.

**Files:**

- `apps/daemon/src/acceptance/ask.ts`: two questions per criterion in the second call.
- `apps/daemon/src/acceptance/read.ts`: `readAcceptance` sets `standing`, and `unprovenResults`, `acceptanceMove`
  and `productCalls` change as below.
- `apps/daemon/src/acceptance/index.ts`: export `productCalls`.
- `apps/daemon/src/acceptance/read.test.ts`: extend only.
- `apps/daemon/src/acceptance/AGENTS.md`: "The questions" and "Unproven criteria" sections.

**Implements**, exactly (index, Interfaces): `readAcceptance`, `unprovenResults`, `AcceptanceMove`,
`acceptanceMove`, `productCalls`. **Calls:** `deferredProof`, `CriterionStanding`, and `checkAcceptance` (BUILT
signature).

**The two questions.** They are asked only in the second call (`AcceptanceSecond`), beside `judgeable_<n>`, for
the criteria that call is asked about.

- `desk_<n>`, asked only when `deferredProof(criterion)` is null. Instructions: "Could the builder, at their desk
  with the app and this change, judge this criterion better than an agent working in a sandboxed copy of the
  repository? A criterion about what many runs, a load or a later measurement show can't be judged better at a
  desk." True: "The builder could judge it better." False: "The builder could not judge it better."
- `product_<n>`: "Does settling this criterion need a product or taste call that only the builder can make, rather
  than more work or more proof?" True: "It needs the builder's product call." False: "It needs work or proof, not a
  product call."
- Both are keyed through `questionsFor` (`withJudgeable` grows into a set of extra question kinds) and read back
  with `byCriterion`, as `judgeable` is.

**The rule (`readAcceptance`), first match wins for each criterion:**

1. Accepted, not asked, or met: as BUILT, with no standing.
2. `deferredProof(c) === DeferredProof.Unprovable`: the BUILT verdict, plus `standing: unprovable` (C6).
3. Unclear because it "can't be judged from the change" (`judgeable < f2`), and `desk <= 1 - f2`: `standing:
   unprovable` (C7).
4. Unclear, and `product >= f2`: `standing: product_call` (C8).
5. Otherwise as BUILT. A missing `desk` or `product` answer sets nothing (C11).

**`unprovenResults`** leaves out, besides the BUILT `deferredProof` kinds, any result with a `standing` and any
`proofNeedsHands` criterion (C9). Hands-only criteria now go to the checklist at landing (task 4), never to a card.
The BUILT `reviewFollows` clause for an unclear criterion stays.

**`acceptanceMove`:** GoOn when nothing is unproven. Otherwise SendBack when not `atLimit`, else GoOnUnproven.
Every result left is one a session can prove, so the BUILT `sessionCanProve` branch goes.

**`productCalls`:** the results whose `standing` is `product_call`.

**State-table rows:** C1-C11 as the read decides them (task 3 acts on them).

**Tests.** Extend `read.test.ts`; this is a pure rule table, so it is core, and it adds no new file.

- The `readAcceptance` describe gets one `it` with five rows. A pattern criterion gets `unprovable`. Unclear,
  can't be judged, with desk no, gets `unprovable`. The same with desk yes gets no standing. Unclear with product
  yes gets `product_call`. Not met with product yes gets no standing, since a product call needs an unclear read.
- `acceptanceMove`'s two existing tests change from "raises a card" to GoOnUnproven. The your-hands test becomes:
  a hands-only criterion alone is GoOn.
- Commit value card: `protects=what is sent back, set aside or asked; fails_when=a criterion a lane can fix is set
  aside, or a product call is sent back; why_new=pure rule table; no_claim=the judge's answers themselves`.

**Spec sections:** "3.1 Every project: acceptance and Try it", the bullets "Unprovable by anyone at the desk" and
"Unclear"; "1. Words", the definition of "Verified".
