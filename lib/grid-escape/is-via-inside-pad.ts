import type { Point2D } from "../types"
import type { EscapeCopper } from "./grid-escape-types"

/** True when a via land of `via.radius` at `via.center` lies wholly inside
 * the pad. A pad turned by another angle than a quarter turn never counts. */
export function isViaInsidePad(
  via: { center: Point2D; radius: number },
  o: EscapeCopper,
): boolean {
  const { x, y } = via.center
  if (o.kind === "circle")
    return Math.hypot(x - o.cx, y - o.cy) <= o.r - via.radius + 1e-6
  return (
    o.kind === "rect" &&
    !o.turn &&
    Math.abs(x - o.cx) <= o.w / 2 - via.radius + 1e-6 &&
    Math.abs(y - o.cy) <= o.h / 2 - via.radius + 1e-6
  )
}
