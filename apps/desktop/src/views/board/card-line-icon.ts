import {
  IconAlertCircle,
  IconCircleCheck,
  IconClock,
  IconGitPullRequest,
  IconHelpCircle,
  IconPlayerPause,
  IconPlayerPlay,
  type Icon,
} from '@tabler/icons-react';
import { CardLineKind } from './card-line';

/** The mark each kind of line wears, on the card and at the top of its drawer. */
export const CARD_LINE_ICON: Readonly<Record<CardLineKind, Icon>> = {
  [CardLineKind.Asks]: IconHelpCircle,
  [CardLineKind.Problem]: IconAlertCircle,
  [CardLineKind.Running]: IconPlayerPlay,
  [CardLineKind.Paused]: IconPlayerPause,
  [CardLineKind.Waits]: IconClock,
  [CardLineKind.PullRequest]: IconGitPullRequest,
  [CardLineKind.Passed]: IconCircleCheck,
};
