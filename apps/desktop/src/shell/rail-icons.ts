import {
  IconBulb,
  IconFlask,
  IconBuildingFactory2,
  IconClick,
  IconInbox,
  IconLayoutKanban,
  IconMessages,
  IconRadar2,
  IconSettings,
  IconTarget,
  type Icon,
} from '@tabler/icons-react';
import type { RailSection } from './rail-items';

/** Each section's icon, in the window's rail and in the phone's places. */
export const RAIL_ICONS: Readonly<Record<RailSection, Icon>> = {
  inbox: IconInbox,
  factory: IconBuildingFactory2,
  sessions: IconMessages,
  radar: IconRadar2,
  goals: IconTarget,
  board: IconLayoutKanban,
  workbench: IconClick,
  knowledge: IconBulb,
  evals: IconFlask,
  settings: IconSettings,
};
