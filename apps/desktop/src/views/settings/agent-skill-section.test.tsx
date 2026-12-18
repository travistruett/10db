import { AgentSkillStatus } from '@10db/contracts';
import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { baseHandlers, daemonUrl, renderWithDaemon, server } from '../../test/daemon';
import { AgentSkillSection } from './agent-skill-section';

const CLAUDE_LINK = '/Users/me/.claude/skills/10db-task';
const CODEX_LINK = '/Users/me/.agents/skills/10db-task';

describe('AgentSkillSection', () => {
  it('shows an installed, current skill with both link paths', async () => {
    server.use(
      http.get(daemonUrl('/settings/agent-skill'), () =>
        HttpResponse.json(
          AgentSkillStatus.parse({
            enabled: true,
            installable: true,
            version: 'abc123def456',
            installedVersion: 'abc123def456',
            installedPath: '/Users/me/.10db/skills/10db-task',
            links: [
              {
                tool: 'claude_code',
                path: CLAUDE_LINK,
                state: 'linked',
                target: null,
                parentLink: '/Users/me/dotfiles/claude-skills',
              },
              {
                tool: 'codex',
                path: CODEX_LINK,
                state: 'points_elsewhere',
                target: '/Users/me/own-skill',
                parentLink: '/Users/me/dotfiles/agent-skills',
              },
            ],
            error: null,
          }),
        ),
      ),
      ...baseHandlers(),
    );
    renderWithDaemon(<AgentSkillSection />);
    expect(await screen.findByText('Current')).toBeTruthy();
    expect(screen.getByText('Agents in any repo can use 10db')).toBeTruthy();
    expect(screen.getByText(new RegExp(CLAUDE_LINK))).toBeTruthy();
    expect(screen.getByText(new RegExp(CODEX_LINK))).toBeTruthy();
    expect(
      screen.getByText(
        '10db wrote this link through /Users/me/.claude/skills, a link to /Users/me/dotfiles/claude-skills.',
      ),
    ).toBeTruthy();
    // A link 10db left alone is the builder's own, so its note never says 10db wrote it.
    expect(
      screen.getByText(
        'Points at /Users/me/own-skill; left as it is. /Users/me/.agents/skills is a link to /Users/me/dotfiles/agent-skills.',
      ),
    ).toBeTruthy();
  });
});
