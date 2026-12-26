import { IconDots } from '@tabler/icons-react';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { usePrefetchBoard } from '../daemon/board-prefetch';
import { CountBadge, CountTone } from '../shell/count-badge';
import { RAIL_ICONS } from '../shell/rail-icons';
import { RailSection } from '../shell/rail-items';
import { useSelectedProject } from '../shell/selected-project';
import { useOpenInboxCount } from '../views/inbox/inbox-count';
import { useSessionsNeedingYou } from '../views/sessions/needing-you-count';
import classes from './served-frame.module.css';

function PlaceIcon({
  section,
  count = 0,
  phrase = '',
}: {
  readonly section: RailSection;
  readonly count?: number;
  readonly phrase?: string;
}): ReactNode {
  const Glyph = RAIL_ICONS[section];
  return (
    <span className={classes['placeIcon']}>
      <Glyph size={22} stroke={1.6} aria-hidden="true" />
      {count > 0 ? (
        <span className={classes['placeCount']}>
          <CountBadge count={count} tone={CountTone.Attention} cap={99} phrase={phrase} />
        </span>
      ) : null}
    </span>
  );
}

/** The bottom bar: the four places the phone goes to most, and More for every other section. */
export function Places({
  current,
  moreOpen,
  onMore,
}: {
  readonly current: RailSection | null;
  readonly moreOpen: boolean;
  readonly onMore: () => void;
}) {
  const cards = useOpenInboxCount();
  const needing = useSessionsNeedingYou().length;
  const { project } = useSelectedProject();
  const prefetchBoard = usePrefetchBoard();
  const place = (section: RailSection) => {
    const active = !moreOpen && current === section;
    return {
      className: classes['place'] ?? '',
      'data-active': active ? '' : undefined,
      'aria-current': active ? ('page' as const) : undefined,
    };
  };
  const main: readonly (RailSection | null)[] = [
    RailSection.Sessions,
    RailSection.Inbox,
    RailSection.Board,
    RailSection.Factory,
  ];
  const inMore = moreOpen || (current !== null && !main.includes(current));
  return (
    <nav className={classes['nav']} aria-label="Places">
      <Link to="/sessions" {...place(RailSection.Sessions)}>
        <PlaceIcon section={RailSection.Sessions} count={needing} phrase="need you" />
        Sessions
      </Link>
      <Link to="/inbox" {...place(RailSection.Inbox)}>
        <PlaceIcon section={RailSection.Inbox} count={cards} phrase="need you" />
        Inbox
      </Link>
      <Link
        to="/board"
        {...place(RailSection.Board)}
        onPointerDown={() => {
          if (project !== null) prefetchBoard(project.id);
        }}
      >
        <PlaceIcon section={RailSection.Board} />
        Board
      </Link>
      <Link to="/factory" {...place(RailSection.Factory)}>
        <PlaceIcon section={RailSection.Factory} />
        Factory
      </Link>
      <button
        type="button"
        className={classes['place']}
        data-active={inMore ? '' : undefined}
        aria-expanded={moreOpen}
        onClick={onMore}
      >
        <span className={classes['placeIcon']}>
          <IconDots size={22} stroke={1.6} aria-hidden="true" />
        </span>
        More
      </button>
    </nav>
  );
}
