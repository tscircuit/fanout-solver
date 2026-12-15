import type { Point2D } from "../types"
import type { Segment } from "./grid-escape-types"
import { pointToSegmentDistance } from "./point-to-segment-distance"

/** Which side of a segment's line a point is on: positive on one side,
 * negative on the other, zero on the line. */
function getSideOfLine(segment: Segment, point: Point2D): number {
  const { a, b } = segment
  return (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x)
}

export function segmentToSegmentDistance(
  first: Segment,
  second: Segment,
): number {
  const d1 = getSideOfLine(second, first.a)
  const d2 = getSideOfLine(second, first.b)
  const d3 = getSideOfLine(first, second.a)
  const d4 = getSideOfLine(first, second.b)
  if (
    ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
    ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
  )
    return 0
  return Math.min(
    pointToSegmentDistance(first.a, second),
    pointToSegmentDistance(first.b, second),
    pointToSegmentDistance(second.a, first),
    pointToSegmentDistance(second.b, first),
  )
}
