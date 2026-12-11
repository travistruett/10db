import {
  QueryClient,
  type InvalidateOptions,
  type InvalidateQueryFilters,
  type Query,
  type QueryKey,
} from '@tanstack/react-query';

/** The read owed to a query that was invalidated during its first read. */
interface FollowUp {
  /** Which queries the follow-up reads again; `none` only while every caller asked for no read. */
  refetchType: NonNullable<InvalidateQueryFilters['refetchType']>;
  readonly done: Promise<void>;
}

/**
 * The app's query client: its invalidations reach a query's first read too. TanStack Query restarts a read in
 * flight only for a query that already has data; one still on its first read keeps that read and comes back
 * fresh, so whatever the read missed would stay missing until some later event. Such a query is invalidated
 * again once its first read settles. The read is not cancelled: a steady stream of events would then keep a
 * slow list from ever loading.
 */
export class DaemonQueryClient extends QueryClient {
  /** One per query, so a burst of invalidations during a first read asks for one more read. */
  readonly #followUps = new WeakMap<Query, FollowUp>();

  override invalidateQueries<TTaggedQueryKey extends QueryKey = QueryKey>(
    filters?: InvalidateQueryFilters<TTaggedQueryKey>,
    options?: InvalidateOptions,
  ): Promise<void> {
    const refetchType = filters?.refetchType ?? filters?.type ?? 'active';
    const awaited: Promise<void>[] = [];
    for (const query of this.getQueryCache().findAll(filters)) {
      const { data, fetchStatus } = query.state;
      if (data !== undefined || fetchStatus === 'idle') continue;
      const done = this.#followUp(query, refetchType);
      // A paused read waits for the network to come back, so no caller waits on it.
      if (done !== undefined && fetchStatus === 'fetching') awaited.push(done);
    }
    const invalidated = super.invalidateQueries(filters, options);
    // A caller that waits, such as a mutation, resumes with what was read after its change.
    return awaited.length === 0
      ? invalidated
      : Promise.all([invalidated, ...awaited]).then(() => undefined);
  }

  /** Invalidates `query` again once the read it is on settles; answers when that is done. */
  #followUp(query: Query, refetchType: FollowUp['refetchType']): Promise<void> | undefined {
    const pending = this.#followUps.get(query);
    if (pending !== undefined) {
      if (pending.refetchType === 'none') pending.refetchType = refetchType;
      return pending.done;
    }
    const read = query.promise;
    if (read === undefined) return undefined;
    const again = (): Promise<void> => {
      const owed = this.#followUps.get(query)?.refetchType ?? refetchType;
      this.#followUps.delete(query);
      return this.invalidateQueries({ queryKey: query.queryKey, exact: true, refetchType: owed });
    };
    const done = read.then(again, again);
    this.#followUps.set(query, { refetchType, done });
    return done;
  }
}
