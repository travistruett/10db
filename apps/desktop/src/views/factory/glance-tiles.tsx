import { SimpleGrid } from '@mantine/core';
import { StatTile } from '../../shell/stat-tile';
import { BarPart } from './factory-summary';
import { BarSwatch } from './stacked-bar';
import { StatusDot } from '../../shell/status-dot';
import classes from './glance-tiles.module.css';

export interface GlanceFigures {
  /** What the Inbox's badge counts, in the shown projects. */
  readonly needsYou: number;
  /** Stopped runs that ask nothing of the builder. */
  readonly stopped: number;
  readonly running: number;
  /** The Mac's lane cap across projects; null while it loads. */
  readonly laneCap: number | null;
  readonly queued: number;
  readonly inReview: number;
  readonly merged: number;
}

const plural = (n: number, one: string, many = `${one}s`): string => (n === 1 ? one : many);

/** Factory's five figures at a glance: what needs the builder, what runs, what waits to merge, what merged, what stopped. */
export function GlanceTiles({ figures: f }: { readonly figures: GlanceFigures }) {
  return (
    // By the row's own width, not the window's: as many tiles across as keep their labels whole.
    <SimpleGrid
      component="section"
      aria-label="At a glance"
      type="container"
      cols={{ base: 2, '480px': 3, '760px': 5 }}
      spacing={12}
      className={classes['tiles']}
    >
      <StatTile
        n={f.needsYou}
        mark={<StatusDot color="yellow" />}
        label={`${plural(f.needsYou, 'needs', 'need')} you`}
      />
      <StatTile
        n={f.running}
        of={f.laneCap === null ? undefined : `of ${String(f.laneCap)} lanes`}
        mark={<StatusDot color="blue" />}
        label={f.queued > 0 ? `running · ${String(f.queued)} queued` : 'running'}
      />
      <StatTile
        n={f.inReview}
        mark={<BarSwatch part={BarPart.InReview} />}
        label={`${plural(f.inReview, 'pull request')} open`}
      />
      <StatTile n={f.merged} mark={<StatusDot color="green" />} label="merged today" />
      <StatTile n={f.stopped} mark={<StatusDot color="gray" />} label="stopped" />
    </SimpleGrid>
  );
}
