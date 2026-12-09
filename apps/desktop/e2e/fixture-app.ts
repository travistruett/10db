const SPAWN =
  "require('child_process').spawn('node',['server.js'],{detached:true,stdio:'ignore'}).unref()";
const STOP = "try{process.kill(Number(require('fs').readFileSync('.server.pid','utf8')))}catch{}";

/**
 * The files of a repository that serves a page. Its `up` script starts a small server after a pause, as a cold
 * stack does, and prints the copy's address; `copy-teardown` stops it. It needs only npm and Node, which every
 * e2e image has (a Makefile would need `make`, which the Playwright image lacks). 10db works this app out in a
 * throwaway copy once a project is added on the repository.
 */
export const FIXTURE_APP_FILES: Readonly<Record<string, string>> = {
  'package.json': JSON.stringify(
    {
      name: 'fixture-app',
      private: true,
      scripts: {
        up: `sleep 8 && node -e "${SPAWN}" && echo http://127.0.0.1:$PORT`,
        'copy-teardown': `node -e "${STOP}"`,
      },
    },
    null,
    2,
  ),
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
