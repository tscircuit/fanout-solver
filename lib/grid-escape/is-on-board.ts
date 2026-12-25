import type { Point2D } from "../types"
import type { GridEscapePassContext } from "./grid-escape-types"
import { isWithinBoundsOrOutlined } from "./is-within-bounds-or-outlined"

/** Whether a point is on the board: inside its outline, or inside the
 * bounds of a request that has none. */
export function isOnBoard(ctx: GridEscapePassContext, point: Point2D): boolean {
  const outline = ctx.outline
  if (!outline) return isWithinBoundsOrOutlined(ctx, point)
  const { x, y } = point
  let inside = false
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i]!
    const b = outline[j]!
    if (
      a.y > y !== b.y > y &&
      x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside
  }
  return inside
}
