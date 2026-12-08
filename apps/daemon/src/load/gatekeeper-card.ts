import { BuilderOwns, CARD_OPENS, Urgency, type ProjectId } from '@10db/contracts';
import { BY_ANSWER, CardTier, decidedByBuilder, type FlagInput } from '../inbox';

export const GATEKEEPER_FOLD_KEY = 'machine-gatekeeper-scan';

/** The card's one answer; a card answered is not raised again. */
export const GATEKEEPER_DISMISS = 'Don’t suggest this again';

/**
 * The card the builder gets, once, when macOS's per-program security scan is among the busy
 * processes: it offers letting the builder's own work skip the scan by adding the app that starts it
 * to Developer Tools. 10db can't read that list, so the card never says whether it is on.
 */
export function gatekeeperFlag(projectId: ProjectId, scanCpu: number): FlagInput {
  return {
    projectId,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Low,
    detail: {
      [CARD_OPENS]: {
        to: 'macos_settings',
        pane: 'developer-tools',
        label: 'Open Developer Tools settings',
      },
    },
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.YourHands),
    title: 'Let 10db’s work skip Gatekeeper’s per-program scan',
    body: `macOS checks every program the first time it runs (Gatekeeper, with Xprotect and code signing), and installs and test runs start thousands. When 10db looked, the scan was using about ${String(Math.round(scanCpu))}% of a core.\n\nOpen Developer Tools settings lists the apps whose programs skip the scan; add the app that starts 10db’s work (Terminal, or 10db itself) and switch it on. The cost: programs that app and the agents it runs start, downloads included, skip notarization and malware checks. The task’s kernel sandbox still contains them.\n\nDon’t suggest this again stops the card coming back.`,
    brief: {
      happened: 'macOS’s per-program security scan was among what kept your Mac busy.',
      yours:
        'Only you can switch it on: Developer Tools is a macOS privacy setting, and 10db can’t read it, so it can’t tell whether it is already on.',
      did: ['Named the scan among the busy processes when the Mac was overloaded.'],
      ifLeft: 'Nothing changes; the scan keeps costing some of the Mac’s CPU.',
    },
    foldKey: GATEKEEPER_FOLD_KEY,
    options: [
      {
        label: GATEKEEPER_DISMISS,
        description: 'Close this card and don’t raise it again, however busy the scan is',
      },
    ],
  };
}
