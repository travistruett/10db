#!/usr/bin/env node
// A stand-in for ssh, for the e2e's daemon (`GIT_SSH_COMMAND`). A project whose origin is
// git@github.com:acme/widgets.git fetches and pushes through it: it runs git's upload-pack or receive-pack
// on the bare repository named by `bare` in the state file `E2E_FAKE_GH_STATE`, the repository fake-gh.mjs
// merges into. Only the daemon's network git calls carry GIT_SSH_COMMAND, so its local reads of origin's URL
// still see github.com, as a url.insteadOf rewrite would not allow.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const REMOTE_COMMAND = /^git-(upload-pack|receive-pack) '.*'$/;
const command = process.argv.at(-1) ?? '';
const match = REMOTE_COMMAND.exec(command);
if (match === null || process.env.E2E_FAKE_GH_STATE === undefined) {
  process.stderr.write(`fake ssh: not a git command: ${command}\n`);
  process.exit(255);
}
const { bare } = JSON.parse(readFileSync(process.env.E2E_FAKE_GH_STATE, 'utf8'));
const child = spawn('git', [match[1], bare], { stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 1));
