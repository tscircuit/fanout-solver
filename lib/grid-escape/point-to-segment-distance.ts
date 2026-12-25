import type { Point2D } from "../types"
import type { Segment } from "./grid-escape-types"

export function pointToSegmentDistance(
  point: Point2D,
  segment: Segment,
): number {
  const { a, b } = segment
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = dx * dx + dy * dy
  let t = 0
  if (len !== 0)
    t = Math.max(
      0,
      Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / len),
    )
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy)
}
