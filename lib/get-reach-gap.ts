import type { Bounds } from "./types"

/**
 * The widest axis gap between two copper reaches, negative when they overlap
 * on both axes. Copper is never closer than this, so a gap above a clearance
 * rule means none of the copper inside can break that rule.
 */
export function getReachGap(first: Bounds, second: Bounds): number {
  return Math.max(
    first.minX - second.maxX,
    second.minX - first.maxX,
    first.minY - second.maxY,
    second.minY - first.maxY,
  )
}
