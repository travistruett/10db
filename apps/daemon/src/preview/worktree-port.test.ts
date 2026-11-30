import { describe, expect, it } from 'vitest';
import { addressOnPort, commandOnPort } from './worktree-port';

describe('a worktree preview on a port of its own', () => {
  it.each([
    ['pnpm dev', 'http://localhost:5173', 'export PORT=4100\npnpm dev'],
    ['vite --port 5173', 'http://localhost:5173', 'export PORT=4100\nvite --port 4100'],
    [
      'next dev -p 3000 && echo localhost:3000',
      'http://localhost:3000',
      'export PORT=4100\nnext dev -p 4100 && echo localhost:4100',
    ],
    // Only the whole number moves: a longer number that holds it stays as it is.
    [
      'serve -l 30000 --port 3000',
      'http://127.0.0.1:3000',
      'export PORT=4100\nserve -l 30000 --port 4100',
    ],
    // An address with no port of its own names nothing in the command to move.
    ['rails s -p 80', 'http://localhost', 'export PORT=4100\nrails s -p 80'],
  ])('runs %j for %s on port 4100', (command, appUrl, moved) => {
    expect(commandOnPort(command, appUrl, 4100)).toBe(moved);
  });

  it.each([
    ['http://localhost:5173', 'http://localhost:4100'],
    ['https://app.localhost:8443', 'https://app.localhost:4100'],
    ['http://[::1]:3000', 'http://[::1]:4100'],
  ])('moves %s to %s', (appUrl, moved) => {
    expect(addressOnPort(appUrl, 4100)).toBe(moved);
  });
});
