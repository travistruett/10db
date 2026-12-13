# A print-only `sed -n` runs as a read in a lane and a read-only step

- **Date:** 2026-12-11
- **Amends:** `2026-11-03-a-lane-runs-read-only-commands-without-a-card.md` (which commands count)

## Decision

`readOnlyJudgement` (`apps/daemon/src/guard/read-only.ts`) counts a `sed` call as a read-only command when
`sedOnlyPrints` (`guard/sed-print.ts`) accepts its arguments. Both users of that judgement get it: a read-only
step (`readOnlyShellRefusal`, so Plan and review steps) and a lane's settled allow (`laneReadOnlyWords`).

The accepted grammar, and nothing else:

- The words are exactly `-n SCRIPT [FILE...]`. The first is `-n` itself: `--quiet`, `--silent`, a bundle
  (`-nE`), `-e`, `-f`, `-i`, `-s`, `-z` and every other option are refused. No later word may start with `-`,
  and `--` is refused with them. No file means stdin, which is fine in a pipe.
- The script is commands split by `;`, with blanks around them. Each is an optional address or `ADDR,ADDR`,
  then `p` or `=`, then only blanks up to the next `;` or the end. At least one command is required.
- An address is digits, `$` or `/REGEX/`. In a regex a `\` escapes the next character and the first unescaped
  `/` closes it; `//` is allowed.
- A newline anywhere in the script is refused, and outside a regex no character but digits, `$`, `,`, `;`,
  blanks, `p`, `=` and an opening `/` may appear. So `!`, `{}`, a regex flag (`I`, `M`), `first~step`, `+N`,
  `\c` delimiters and the commands `s`, `y`, `w`, `W`, `e`, `r`, `R`, `a`, `i`, `c`, `q` and `l` are all refused.
- The plain-word grammar still runs first, so an unquoted `$` (`sed -n 10,$p`) and a lone `=` stay refused;
  `'10,$p'` in quotes is accepted.

A refused sed call gives a read-only step its own message saying which form runs; a lane's refused line is
simply not settled and keeps today's judgement.

`sed` does **not** join `READ_COMMANDS`. Each entry there becomes a `Bash(<command>:*)` allow rule for read-only
steps (`permissions/rules.ts`), and `Bash(sed:*)` would let `sed -i` through.

For the lane's path check (`onlyReads` and `readsEndlessFile` in `guard/pre-tool-use.ts`), only a sed call's
file words (the words after its script, `fileWordsOf` in `guard/sed-print.ts`) are judged as paths. Every other
command is judged word by word as before.

The 10db judge's no-model fast path (`trust/read-allowlist.ts`) is unchanged: there a sed call still goes to
the model judge, with no card.

## Why

A Plan step or a reviewer reading a range of a file with `sed -n 10,40p file` was refused, and in a lane the
same call carded or went to the classifier. It only prints, and agents reach for it often.

- **Not in `READ_COMMANDS`.** The read-only steps' allow rules are built from it, and a prefix rule cannot tell
  `sed -n` from `sed -i`. `ps` stays out for the same reason.
- **The first word is `-n` and no later word starts with `-`.** GNU sed parses options with getopt, which
  permutes: `sed -n 1p a -i` edits `a` in place. BSD sed stops at the first operand, but the guard does not
  know which sed runs.
- **No bracket parsing.** A sed that reads bracket expressions (`[/]`) can only read a regex as longer than
  this scan does, and then ends it at one of this scan's closing slashes: outside the regexes the accepted
  script holds no `[` or `]`, so the bracket that carries it past a slash has to close inside a later regex,
  whose closing slash ends both readings. Such a sed therefore sees no command letter this scan does not.
- **The script is not a path.** `/^export/p` would otherwise be judged as an absolute path, and a refusal there
  would leave a pattern-address sed unsettled in a lane.

Turned down: adding `sed` to `READ_COMMANDS` (the `Bash(sed:*)` leak above); allowing it for lanes only, as
`ps` is (Plan and review steps are where the friction was); parsing bracket expressions (more code for no
command letter it could reveal); wider forms (`-E`, `-e`, `!`, `{}`, `first~step`, `I`/`M`), which a later task
can add to the grammar with their own rows.
