import type { Point2D } from "../types"
import type { EscapeCopper } from "./grid-escape-types"
import { pointToSegmentDistance } from "./point-to-segment-distance"

/** Distance from a point to the copper's edge, in mm; negative inside a
 * circle or segment, zero inside a rectangle. */
export function pointToCopperDistance(point: Point2D, o: EscapeCopper): number {
  if (o.kind === "circle")
    return Math.hypot(point.x - o.cx, point.y - o.cy) - o.r
  if (o.kind === "seg") return pointToSegmentDistance(point, o) - o.r
  if (o.turn) {
    // Measured in the pad's own frame; w and h stay its bounding box.
    const dx = point.x - o.cx
    const dy = point.y - o.cy
    const lx = dx * o.turn.cos + dy * o.turn.sin
    const ly = -dx * o.turn.sin + dy * o.turn.cos
    return Math.hypot(
      Math.max(0, Math.abs(lx) - o.turn.w / 2),
      Math.max(0, Math.abs(ly) - o.turn.h / 2),
    )
  }
  return Math.hypot(
    Math.max(0, Math.abs(point.x - o.cx) - o.w / 2),
    Math.max(0, Math.abs(point.y - o.cy) - o.h / 2),
  )
}
