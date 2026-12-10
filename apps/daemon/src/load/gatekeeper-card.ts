import { type NoticeInput, CardTier } from '../inbox';

export const GATEKEEPER_FOLD_KEY = 'machine-gatekeeper-scan';

/**
 * The notice the builder gets, once per install, when macOS's per-program security scan is among the
 * busy processes: it says the builder's own work can skip the scan by adding the app that starts it to
 * Developer Tools. 10db can't read that list, so the notice never says whether it is on.
 */
export function gatekeeperNotice(scanCpu: number): NoticeInput {
  return {
    tier: CardTier.Notice,
    projectId: null,
    taskId: null,
    key: GATEKEEPER_FOLD_KEY,
    tone: 'info',
    line: 'macOS’s per-program scan is slowing 10db’s work; Developer Tools can skip it',
    body: `macOS checks every program the first time it runs (Gatekeeper, with Xprotect and code signing), and installs and test runs start thousands. When 10db looked, the scan was using about ${String(Math.round(scanCpu))}% of a core.\n\nSystem Settings › Privacy & Security › Developer Tools lists the apps whose programs skip the scan; add the app that starts 10db’s work (Terminal, or 10db itself) and switch it on. The cost: programs that app and the agents it runs start, downloads included, skip notarization and malware checks. The task’s kernel sandbox still contains them.\n\n10db can’t read that list, so it can’t tell whether it is already on. It says this once.`,
  };
}
