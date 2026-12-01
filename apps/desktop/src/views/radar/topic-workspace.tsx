import { Box, Splitter } from '@mantine/core';
import type { ReactNode } from 'react';
import { px, storedWidth } from '../../shell/stored-width';
import { SurfaceDrawer } from '../../shell/surface-drawer';
import classes from './topic-workspace.module.css';

/** The conversation keeps at least this much of the page when the brief sits beside it. */
const CONVERSATION_MIN_PX = 380;
/** The brief beside the conversation: the builder drags it between these, from its default. */
const BRIEF_MIN_PX = 340;
const BRIEF_MAX_PX = 960;
const BRIEF_PX = 440;
const HAIRLINE = 1;
/** The brief as a drawer over a page too narrow to hold both. */
const DRAWER_PX = 560;

const briefWidth = storedWidth({
  key: 'tendb.radar.briefWidth',
  min: BRIEF_MIN_PX,
  max: BRIEF_MAX_PX,
  initial: BRIEF_PX,
});

/** Whether a page of this width holds the conversation and the brief side by side; an unmeasured page does. */
export function briefBeside(width: number): boolean {
  return width === 0 || width >= CONVERSATION_MIN_PX + BRIEF_MIN_PX;
}

/**
 * The conversation and the brief beside it, split by a hairline the builder drags, as Plan lays out its
 * panel. On a page too narrow for both, the brief is a drawer opened by Show Brief.
 */
export function TopicWorkspace({
  width,
  briefOpen,
  onCloseBrief,
  brief,
  children,
}: {
  /** The page's measured width; 0 before it is measured. */
  readonly width: number;
  readonly briefOpen: boolean;
  readonly onCloseBrief: () => void;
  readonly brief: ReactNode;
  /** The conversation, which keeps its place whether or not the brief is beside it. */
  readonly children: ReactNode;
}) {
  const { width: stored, setWidth } = briefWidth.use();
  const beside = briefBeside(width);
  const fitted =
    width === 0
      ? stored
      : Math.max(BRIEF_MIN_PX, Math.min(stored, width - CONVERSATION_MIN_PX - HAIRLINE));
  return (
    <>
      <Splitter
        className={classes['split']}
        classNames={{ handle: classes['handle'] }}
        withHandle={false}
        lineSize={HAIRLINE}
        sizes={[100, px(fitted)]}
        onSizeChange={([, pane]) => {
          if (beside && pane !== undefined) setWidth(parseFloat(String(pane)));
        }}
        mod={{ side: beside }}
      >
        <Splitter.Pane
          defaultSize={100}
          min={px(CONVERSATION_MIN_PX)}
          className={classes['conversation']}
        >
          {children}
        </Splitter.Pane>
        <Splitter.Pane
          defaultSize={px(BRIEF_PX)}
          min={px(BRIEF_MIN_PX)}
          max={px(BRIEF_MAX_PX)}
          className={classes['side']}
          style={beside ? undefined : { display: 'none' }}
        >
          {beside ? (
            <Box component="aside" aria-label="Topic brief" className={classes['aside']}>
              {brief}
            </Box>
          ) : null}
        </Splitter.Pane>
      </Splitter>
      {briefOpen && !beside ? (
        <SurfaceDrawer
          opened
          onClose={onCloseBrief}
          label="Topic brief"
          closeLabel="Close Brief"
          widthPx={DRAWER_PX}
        >
          <Box style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
            {brief}
          </Box>
        </SurfaceDrawer>
      ) : null}
    </>
  );
}
