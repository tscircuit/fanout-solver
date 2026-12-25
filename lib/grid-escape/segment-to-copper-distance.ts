import type { Point2D } from "../types"
import type { EscapeCopper, Segment } from "./grid-escape-types"
import { pointToCopperDistance } from "./point-to-copper-distance"
import { pointToSegmentDistance } from "./point-to-segment-distance"
import { segmentToSegmentDistance } from "./segment-to-segment-distance"

/** Step, in mm, at which a segment is sampled against a rectangle. */
const RECT_SAMPLE_STEP_MM = 0.01

/** The point under test: the centre of a circle, or a sample of the segment.
 * One object serves every call, so that sampling allocates nothing. */
const probe: Point2D = { x: 0, y: 0 }

/** Distance from a centre line to the copper's edge, in mm. */
export function segmentToCopperDistance(
  segment: Segment,
  o: EscapeCopper,
): number {
  if (o.kind === "circle") {
    probe.x = o.cx
    probe.y = o.cy
    return pointToSegmentDistance(probe, segment) - o.r
  }
  if (o.kind === "seg") return segmentToSegmentDistance(segment, o) - o.r
  const { a, b } = segment
  let best = Infinity
  const n = Math.max(
    2,
    Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / RECT_SAMPLE_STEP_MM),
  )
  for (let k = 0; k <= n; k++) {
    const t = k / n
    probe.x = a.x + t * (b.x - a.x)
    probe.y = a.y + t * (b.y - a.y)
    best = Math.min(best, pointToCopperDistance(probe, o))
  }
  return best
}
