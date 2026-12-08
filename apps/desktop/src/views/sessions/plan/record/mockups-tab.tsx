import type { ShapeId } from '@10db/contracts';
import { Skeleton } from '@mantine/core';
import { useShapeView } from '../../../../daemon/shape-queries';
import { MockupGrid } from '../attachments/mockup-grid';

/** The Plan page's Mock-ups tab: the panel's grid of every mock-up of the Plan. */
export function MockupsTab({ shapeId }: { readonly shapeId: ShapeId }) {
  const view = useShapeView(shapeId).data;
  return view === undefined ? (
    <Skeleton height={160} aria-hidden="true" />
  ) : (
    <MockupGrid view={view} />
  );
}
