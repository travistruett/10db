import { describe, expect, it } from 'vitest';
import { refusedRead, targetRefused } from './read-paths';
import { refusedShell } from './shell-reads';

// Value: protects=secrets stay out of a research run's prompt; fails_when=a topic read names .env, a path outside
// the project or git's files and is read; why_new=the reading-secrets limit at a new boundary; no_claim=every
// sensitive file name, which is the sandbox's own list
describe('refusedRead', () => {
  it('refuses secrets, git files and paths outside the project, and allows ordinary files and templates', () => {
    const rows: [string, boolean][] = [
      ['docs/architecture/overview.md', false],
      ['.env.example', false],
      ['.env', true],
      ['apps/api/.ENV.local', true],
      ['.env/anything', true],
      ['../other/README.md', true],
      ['a/../../b', true],
      ['/etc/passwd', true],
      ['C:\\Users\\x', true],
      ['.git/config', true],
      ['sub/.GIT/hooks/pre-commit', true],
      ['.ssh/id_rsa', true],
      ['deploy/server.PEM', true],
      ['config/keys/signing.p12', true],
      ['.npmrc', true],
      ['.aws/credentials', true],
      ['secrets/credentials.json', true],
      ['id_ed25519', true],
      ['docs/keyboard.md', false],
      ['id_rsa.pub', false],
      ['SERVER.PEM', true],
      ['ＳＥＲＶＥＲ.pem', true],
    ];
    for (const [path, refused] of rows) expect.soft(refusedRead(path) !== null, path).toBe(refused);
  });

  it('refuses a Read, Grep or Glob target, or a shell command, that can reach a sensitive file', () => {
    const targets: [string, boolean][] = [
      ['**/*.p?m', true],
      ['**/id_*', true],
      ['.s*/*', true],
      ['**/@(id_rsa)', true],
      ['**/!(a).ts', true],
      ['**/.env*', true],
      ['**/*.ts', false],
      ['**', false],
      ['**/*', false],
      ['src/**', false],
      ['{src,docs}/**/*.md', false],
    ];
    for (const [target, refused] of targets)
      expect.soft(targetRefused(target), target).toBe(refused);
    const commands: [string, boolean][] = [
      ['cat a.ts', false],
      ['cat src/a.ts', false],
      ['head -n 20 a.ts', false],
      ['tail -n20 src/a.ts', false],
      ['ls -la src', false],
      ['wc -l a.ts', false],
      ['ls -R', true],
      ['grep -r x .', true],
      ['rg x', true],
      ['find . -fprint0 x', true],
      ['less -O x a.ts', true],
      ['sed -n 1,5p a.ts', true],
      ['git show HEAD:.env', true],
      ['git log -5', true],
      ['cat src/*.ts', true],
      ['cat .ssh/id_rsa', true],
      ['cat ~/.aws/credentials', true],
      ['cat /etc/passwd', true],
      ['cat $(echo x)', true],
      ['cat `echo x`', true],
      ['cat a.ts > out', true],
      ['cat a.ts | sh', true],
      ['cat a.ts; cat b.ts', true],
      ['FOO=1 cat a.ts', true],
      ['cat --help', true],
      ['head -n x a.ts', true],
      ['cat src/../../x', true],
    ];
    for (const [command, refused] of commands)
      expect.soft(refusedShell(command) !== null, command).toBe(refused);
  });
});
