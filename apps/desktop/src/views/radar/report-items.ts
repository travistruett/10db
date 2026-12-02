import {
  FindingVerdict,
  type ReportSetAside,
  type ResearchFindingDto,
  type ResearchRunDto,
} from '@10db/contracts';

/** What a report's list holds: a finding to decide, or something the run read and set aside. */
export type ReportItem =
  | { readonly kind: 'finding'; readonly id: string; readonly finding: ResearchFindingDto }
  | { readonly kind: 'aside'; readonly id: string; readonly entry: ReportSetAside };

/** A row's tag, and the list's filters: a finding's verdict, or Set aside. */
export const ItemTag = {
  Act: FindingVerdict.Act,
  Try: FindingVerdict.Try,
  Watch: FindingVerdict.Watch,
  SetAside: 'set_aside',
} as const;
export type ItemTag = (typeof ItemTag)[keyof typeof ItemTag];

/** The tags in the order the list and its filters go. */
export const TAG_ORDER: readonly ItemTag[] = [
  ItemTag.Act,
  ItemTag.Try,
  ItemTag.Watch,
  ItemTag.SetAside,
];

export function tagOf(item: ReportItem): ItemTag {
  return item.kind === 'finding' ? item.finding.verdict : ItemTag.SetAside;
}

/** Act, then Try, then Watch, then what was set aside: the order the list and the drawer's arrows go in. */
export function reportItems(
  run: ResearchRunDto,
  findings: readonly ResearchFindingDto[],
): ReportItem[] {
  const found: ReportItem[] = [
    FindingVerdict.Act,
    FindingVerdict.Try,
    FindingVerdict.Watch,
  ].flatMap((verdict) =>
    findings
      .filter((f) => f.verdict === verdict)
      .map((finding) => ({ kind: 'finding' as const, id: `finding-${finding.id}`, finding })),
  );
  const aside: ReportItem[] = run.setAside.map((entry, index) => ({
    kind: 'aside' as const,
    id: `aside-${String(index)}`,
    entry,
  }));
  return [...found, ...aside];
}
