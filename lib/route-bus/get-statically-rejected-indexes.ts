import type { PlanClearanceKey, RouteBusStaticClearanceCache } from "./types"

const rejectedIndexesByCache = new WeakMap<
  RouteBusStaticClearanceCache,
  Map<PlanClearanceKey, boolean[]>
>()

/**
 * The candidate indexes under `sharedKey` already seen to be statically
 * rejected, to mark and to read. `sharedKey` is the part of the cache key
 * that the candidates of one connection share; the index completes it.
 *
 * The static clearance cache memoizes a check that depends only on what the
 * key names, so a rejected candidate can never become clear. Skipping it by
 * index gives the same routes as reading its cache entry again, without
 * rebuilding and hashing its key on every visit. Nothing in the solver removes
 * cache entries; an entry removed by a caller is not read again for an index
 * remembered here.
 */
export function getStaticallyRejectedIndexes(
  cache: RouteBusStaticClearanceCache,
  sharedKey: PlanClearanceKey,
): boolean[] {
  let rejectedIndexesBySharedKey = rejectedIndexesByCache.get(cache)
  if (!rejectedIndexesBySharedKey) {
    rejectedIndexesBySharedKey = new Map()
    rejectedIndexesByCache.set(cache, rejectedIndexesBySharedKey)
  }
  let rejectedIndexes = rejectedIndexesBySharedKey.get(sharedKey)
  if (!rejectedIndexes) {
    rejectedIndexes = []
    rejectedIndexesBySharedKey.set(sharedKey, rejectedIndexes)
  }
  return rejectedIndexes
}
