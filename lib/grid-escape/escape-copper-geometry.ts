import type { Point2D } from "../types"
import type { EscapeCopper } from "./grid-escape-types"

/** Step, in mm, at which a segment is sampled against a rectangle. */
const RECT_SAMPLE_STEP_MM = 0.01

export function pointToSegmentDistance(
  px: number,
  py: number,
  a: Point2D,
  b: Point2D,
): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = dx * dx + dy * dy
  const t =
    len === 0
      ? 0
      : Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / len))
  return Math.hypot(px - a.x - t * dx, py - a.y - t * dy)
}

export function segmentToSegmentDistance(
  a: Point2D,
  b: Point2D,
  c: Point2D,
  d: Point2D,
): number {
  const cross = (o: Point2D, p: Point2D, q: Point2D) =>
    (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x)
  const d1 = cross(c, d, a)
  const d2 = cross(c, d, b)
  const d3 = cross(a, b, c)
  const d4 = cross(a, b, d)
  if (
    ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
    ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
  )
    return 0
  return Math.min(
    pointToSegmentDistance(a.x, a.y, c, d),
    pointToSegmentDistance(b.x, b.y, c, d),
    pointToSegmentDistance(c.x, c.y, a, b),
    pointToSegmentDistance(d.x, d.y, a, b),
  )
}

/** Distance from a point to the copper's edge, in mm; negative inside a
 * circle or segment, zero inside a rectangle. */
export function pointToCopperDistance(
  px: number,
  py: number,
  o: EscapeCopper,
): number {
  if (o.kind === "circle") return Math.hypot(px - o.cx, py - o.cy) - o.r
  if (o.kind === "seg") return pointToSegmentDistance(px, py, o.a!, o.b!) - o.r
  if (o.turn) {
    // Measured in the pad's own frame; w and h stay its bounding box.
    const dx = px - o.cx
    const dy = py - o.cy
    const lx = dx * o.turn.cos + dy * o.turn.sin
    const ly = -dx * o.turn.sin + dy * o.turn.cos
    return Math.hypot(
      Math.max(0, Math.abs(lx) - o.turn.w / 2),
      Math.max(0, Math.abs(ly) - o.turn.h / 2),
    )
  }
  return Math.hypot(
    Math.max(0, Math.abs(px - o.cx) - o.w / 2),
    Math.max(0, Math.abs(py - o.cy) - o.h / 2),
  )
}

/** Distance from a centre line to the copper's edge, in mm. */
export function segmentToCopperDistance(
  a: Point2D,
  b: Point2D,
  o: EscapeCopper,
): number {
  if (o.kind === "circle") return pointToSegmentDistance(o.cx, o.cy, a, b) - o.r
  if (o.kind === "seg") return segmentToSegmentDistance(a, b, o.a!, o.b!) - o.r
  let best = Infinity
  const n = Math.max(
    2,
    Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / RECT_SAMPLE_STEP_MM),
  )
  for (let k = 0; k <= n; k++) {
    const t = k / n
    best = Math.min(
      best,
      pointToCopperDistance(a.x + t * (b.x - a.x), a.y + t * (b.y - a.y), o),
    )
  }
  return best
}

export function isOnLayer(o: EscapeCopper, layer: string): boolean {
  return o.layers === null || o.layers.has(layer)
}

/** A via: round copper on every layer. */
export function isVia(o: EscapeCopper): boolean {
  return o.kind === "circle" && o.layers === null
}

/** True when a via land of `viaRadius` at the point lies wholly inside the
 * pad. A pad turned by another angle than a quarter turn never counts. */
export function isViaInsidePad(
  x: number,
  y: number,
  o: EscapeCopper,
  viaRadius: number,
): boolean {
  if (o.kind === "circle")
    return Math.hypot(x - o.cx, y - o.cy) <= o.r - viaRadius + 1e-6
  return (
    o.kind === "rect" &&
    !o.turn &&
    Math.abs(x - o.cx) <= o.w / 2 - viaRadius + 1e-6 &&
    Math.abs(y - o.cy) <= o.h / 2 - viaRadius + 1e-6
  )
}
