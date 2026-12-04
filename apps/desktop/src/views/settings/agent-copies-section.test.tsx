import { AGENT_UPDATE_SWITCH, AgentCopyState, SystemCheckDto, ToolName } from '@10db/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { baseHandlers, daemonUrl, renderApp, server } from '../../test/daemon';

const check = SystemCheckDto.parse({
  loginEnv: { source: 'login_shell', warning: null },
  claudeCode: { verifiedOn: '2.1.302', warning: null },
  codex: { verifiedOn: '0.167.0', warning: null },
  tools: [],
  agents: [
    {
      tool: ToolName.Claude,
      label: 'Claude Code',
      pinned: '2.1.302',
      running: '2.1.319',
      state: AgentCopyState.Ready,
      problem: null,
      newerRelease: null,
      newerMajor: '3.0.0',
      lastUpdatedAt: new Date().toISOString(),
      setAside: null,
    },
    {
      tool: ToolName.Codex,
      label: 'Codex',
      pinned: '0.167.0',
      running: '0.167.0',
      state: AgentCopyState.Ready,
      problem: null,
      // The daemon names no newer release while npm's newest is the one set aside.
      newerRelease: null,
      newerMajor: null,
      lastUpdatedAt: null,
      setAside: { version: '0.170.0', reason: 'it kept crashing sessions' },
    },
  ],
  agentUpdates: { enabled: true, isDefault: true },
});

describe('Settings › Updates agents', () => {
  it('shows the running release, a new major for a reviewed update, and a set-aside one as set aside with Fetch It Again', async () => {
    const fetched: string[] = [];
    server.use(
      http.get(daemonUrl('/system'), () => HttpResponse.json(check)),
      http.post(daemonUrl('/system/agents/:tool/fetch-again'), ({ params }) => {
        fetched.push(String(params['tool']));
        return HttpResponse.json(check);
      }),
      ...baseHandlers(),
    );
    renderApp('/settings/updates');
    const section = await screen.findByRole('region', { name: 'Harnesses' });
    expect(within(section).getByRole('switch', { name: AGENT_UPDATE_SWITCH })).toBeTruthy();
    expect(within(section).getByText('2.1.319')).toBeTruthy();
    expect(within(section).getByText(/Updated .* from 2\.1\.302/)).toBeTruthy();
    expect(
      within(section).getByText(/3\.0\.0 is out; it comes with a reviewed 10db update/),
    ).toBeTruthy();
    expect(
      within(section).getByText(/0\.170\.0 was set aside: it kept crashing sessions/),
    ).toBeTruthy();
    expect(within(section).getByText('Set Aside: 0.170.0')).toBeTruthy();
    expect(within(section).queryByText('Up to Date')).toBeNull();
    fireEvent.click(within(section).getByRole('button', { name: 'Fetch It Again' }));
    await waitFor(() => {
      expect(fetched).toEqual([ToolName.Codex]);
    });
  });
});
