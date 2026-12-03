import type { FindingSource, ResearchFindingDto } from '@10db/contracts';
import type { ReactNode } from 'react';
import type { RecordRef } from '../../daemon/knowledge-queries';
import { Markdown } from '../../conversation';
import classes from './finding-body.module.css';
import { FindingSources } from './finding-sources';

function Prose({ text }: { readonly text: string }) {
  return (
    <div className={classes['text']}>
      <Markdown text={text} />
    </div>
  );
}

/** One side of the trade-off: what the builder gets by doing it, or what it costs to leave it. */
function Side({
  side,
  label,
  text,
}: {
  readonly side: 'do' | 'dont';
  readonly label: string;
  readonly text: string;
}) {
  return (
    <div className={classes['side']} data-side={side}>
      <div className={classes['sideLabel']}>{label}</div>
      <Prose text={text} />
    </div>
  );
}

/** A section of the finding: a small label over its text. */
function Part({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <section className={classes['part']} aria-label={label}>
      <h3 className={classes['label']}>{label}</h3>
      {children}
    </section>
  );
}

/**
 * What a finding says, in the order it is read, set as a document rather than a form: what changed, where it
 * touches the project, the trade-off (if you do it, if you don't, side by side where there is room), the next step
 * in a callout and the sources.
 */
export function FindingBody({
  finding,
  touchesLabel,
  onOpenRecord,
}: {
  readonly finding: ResearchFindingDto;
  /** "Where it touches acme-web", or "Where it touches your projects". */
  readonly touchesLabel: string;
  readonly onOpenRecord: (record: RecordRef, label: string) => void;
}) {
  const sources: readonly FindingSource[] = finding.sources;
  return (
    <article className={classes['doc']}>
      <Part label="What changed">
        <Prose text={finding.whatChanged} />
      </Part>
      <Part label={touchesLabel}>
        <Prose text={finding.whereItTouches} />
      </Part>
      <Part label="Trade-offs">
        <div className={classes['sides']}>
          <Side side="do" label="If you do it" text={finding.ifYouDo} />
          <Side side="dont" label="If you don’t" text={finding.ifYouDont} />
        </div>
      </Part>
      <div className={classes['next']}>
        <Part label="Next step">
          <Prose text={finding.nextStep} />
        </Part>
      </div>
      {sources.length === 0 ? null : (
        <Part label={`Sources · ${String(sources.length)}`}>
          <FindingSources sources={sources} onOpenRecord={onOpenRecord} />
        </Part>
      )}
    </article>
  );
}
