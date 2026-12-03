import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { grepGlobRefused, linkRefusal, refusedRead, targetRefused } from './read-paths';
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
      ['config/service-account.json', true],
      ['firebase-adminsdk-ab12.json', true],
      ['.config/gcloud/application_default_credentials.json', true],
      ['client_secret_123.json', true],
      ['package.json', false],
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
      ['*.{json,toml,ts,md}', true],
      ['**/service*.json', true],
      ['**/cred*.json', true],
    ];
    for (const [target, refused] of targets)
      expect.soft(targetRefused(target), target).toBe(refused);
    // A Grep glob is several globs to ripgrep; one aimed at a secret refuses the whole call.
    const greps: [string, boolean][] = [
      ['*.ts,.npmrc', true],
      ['*.ts credentials.json', true],
      ['*.ts,id_rsa', true],
      ['*.{ts,tsx}', false],
      ['*.[jt]s', false],
      ['*', true],
      ['**', true],
      ['src/**', true],
      ['config/*.json', true],
      ['config/*.ts', false],
      ['x/.*/credentials', true],
      ['**/{index,main}.ts', false],
      ['{src,docs}/**', true],
      ['**/credentials', true],
      ['credentials', true],
      ['credential?', true],
      ['a,credentials', true],
      ['**/.npmrc', true],
      ['**/README.md', false],
      ['{src/*,docs/{a,b}.md}', true],
      ['[]{]x,{.npm,.npmr}c,[]}]', true],
      ['[{]x,{.npm,.npmr}c,[}]', true],
      ['[{]x,{.npm,.npmr}c,\\}', true],
      ['*.ts,[{]x,{cred,xcred}entials.json,[}]', true],
      ['/cred*.json', true],
      ['./**/*.json', true],
      ['{*.ts,.npmrc', true],
      ['*.ts},.npmrc', true],
      ['\\{x,.npmrc}', true],
      ['{src,docs}/**/*.ts', false],
      ['src/**/*.ts', false],
    ];
    for (const [glob, refused] of greps) expect.soft(grepGlobRefused(glob), glob).toBe(refused);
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
      expect.soft(refusedShell(command, '/nonexistent') !== null, command).toBe(refused);
  });

  it('refuses a link that leads outside the checkout or to a secret, and allows one inside', () => {
    const root = mkdtempSync(join(tmpdir(), 'radar-links-'));
    try {
      const checkout = join(root, 'repo');
      mkdirSync(join(checkout, 'src'), { recursive: true });
      mkdirSync(join(checkout, 'docs'));
      mkdirSync(join(root, 'home'));
      writeFileSync(join(root, 'home', 'id_rsa'), 'key');
      writeFileSync(join(checkout, 'src', 'a.ts'), 'x');
      symlinkSync(join(root, 'home', 'id_rsa'), join(checkout, 'docs', 'notes.txt'));
      symlinkSync(join(checkout, 'src', 'a.ts'), join(checkout, 'docs', 'a.txt'));
      symlinkSync(join(root, 'home'), join(checkout, 'docs', 'dir'));
      expect(linkRefusal('docs/notes.txt', checkout)).not.toBeNull();
      expect(linkRefusal('docs/dir/id_rsa', checkout)).not.toBeNull();
      expect(refusedShell('cat docs/notes.txt', checkout)).not.toBeNull();
      expect(linkRefusal('docs/a.txt', checkout)).toBeNull();
      expect(linkRefusal('src/missing.ts', checkout)).toBeNull();
      expect(refusedShell('cat docs/a.txt', checkout)).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
