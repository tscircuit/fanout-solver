import type { Point2D } from "../types"
import type { GridEscapePassContext } from "./grid-escape-types"

/**
 * Whether a search on the fine grid may step on a point. The outline of a
 * board is copper in the index, which those searches keep away from; a
 * request without one is held inside its bounds.
 */
export function isWithinBoundsOrOutlined(
  ctx: GridEscapePassContext,
  point: Point2D,
): boolean {
  if (ctx.outline) return true
  const { minX, maxX, minY, maxY } = ctx.input.bounds
  return (
    point.x >= minX && point.x <= maxX && point.y >= minY && point.y <= maxY
  )
}
