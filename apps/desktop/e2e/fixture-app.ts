/**
 * The files of a repository that serves a page. `make up` starts a small server after a pause, as a cold
 * stack does, and prints its address; `make copy-teardown` stops it. 10db works this app out in a throwaway
 * copy once a project is added on the repository.
 */
const SPAWN =
  "require('child_process').spawn('node',['server.js'],{detached:true,stdio:'ignore'}).unref()";
const STOP = "try{process.kill(Number(require('fs').readFileSync('.server.pid','utf8')))}catch{}";

export const FIXTURE_APP_FILES: Readonly<Record<string, string>> = {
  Makefile: [
    'up:',
    '\t@sleep 8',
    `\t@node -e "${SPAWN}"`,
    '\t@echo http://127.0.0.1:$${PORT}',
    '',
    'copy-teardown:',
    `\t@node -e "${STOP}"`,
    '',
  ].join('\n'),
  'server.js': [
    "const http = require('http');",
    "require('fs').writeFileSync('.server.pid', String(process.pid));",
    'http',
    '  .createServer((req, res) => {',
    "    res.setHeader('content-type', 'text/html');",
    "    res.end('<h1>Fixture app</h1>');",
    '  })',
    "  .listen(Number(process.env.PORT), '127.0.0.1');",
    '',
  ].join('\n'),
};
