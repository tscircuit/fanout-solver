import type { Bounds, Point2D, RoutedSegment } from "./types"

/**
 * The box that holds all of this copper: trace widths, via pads and via
 * drills included. Copper with no segments and no vias has no reach.
 */
export function getCopperReach(
  segments: readonly RoutedSegment[],
  vias: readonly { center: Point2D; diameter: number; holeDiameter?: number }[],
): Bounds | undefined {
  if (segments.length === 0 && vias.length === 0) return undefined
  const reach: Bounds = {
    minX: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
  }
  for (const segment of segments) {
    const radius = segment.width / 2
    reach.minX = Math.min(reach.minX, segment.start.x - radius)
    reach.minX = Math.min(reach.minX, segment.end.x - radius)
    reach.maxX = Math.max(reach.maxX, segment.start.x + radius)
    reach.maxX = Math.max(reach.maxX, segment.end.x + radius)
    reach.minY = Math.min(reach.minY, segment.start.y - radius)
    reach.minY = Math.min(reach.minY, segment.end.y - radius)
    reach.maxY = Math.max(reach.maxY, segment.start.y + radius)
    reach.maxY = Math.max(reach.maxY, segment.end.y + radius)
  }
  for (const via of vias) {
    const radius = Math.max(via.diameter, via.holeDiameter ?? 0) / 2
    reach.minX = Math.min(reach.minX, via.center.x - radius)
    reach.maxX = Math.max(reach.maxX, via.center.x + radius)
    reach.minY = Math.min(reach.minY, via.center.y - radius)
    reach.maxY = Math.max(reach.maxY, via.center.y + radius)
  }
  return reach
}
