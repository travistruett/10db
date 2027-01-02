import type { ReactNode } from 'react';
import { PageIntro } from '../../shell/page-intro';
import { TitleRow } from '../../shell/title-row';

/** The view's header; its tabs and create button sit on the toolbar under the byline. */
export function KnowledgeHeader({
  badge,
  description = 'What you, your agents and 10db have recorded for this project.',
  tabs,
  actions,
}: {
  /** Whose knowledge it is, beside the title. */
  readonly badge?: ReactNode;
  readonly description?: string;
  readonly tabs?: ReactNode;
  readonly actions?: ReactNode;
}) {
  return (
    <>
      <TitleRow title="Knowledge" {...(badge === undefined ? {} : { meta: badge })} />
      <PageIntro
        description={description}
        {...(tabs === undefined ? {} : { tabs })}
        {...(actions === undefined ? {} : { actions })}
      />
    </>
  );
}
