import { distancePointToSegment, segmentsAreClear } from "./geometry"
import type { Point2D, RoutedSegment } from "./types"

/** Board-world XY points, mm, +X right and +Y up. Check the complete trace
 * envelope and via land against the authored polygon, including concave edges.
 */
export function dogboneClearsBoardOutline({
  sourceSegment,
  viaPoint,
  outline,
  viaDiameter,
  boardEdgeClearance = 0,
}: {
  sourceSegment: RoutedSegment
  viaPoint: Point2D
  outline?: readonly Point2D[]
  viaDiameter: number
  boardEdgeClearance?: number
}): boolean {
  if (!outline?.length) return true
  const inside = (point: Point2D) => {
    let contained = false
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i]!,
        b = outline[(i + 1) % outline.length]!
      if (
        a.y > point.y !== b.y > point.y &&
        point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
      )
        contained = !contained
    }
    return contained
  }
  if (!inside(sourceSegment.start) || !inside(viaPoint)) return false
  return outline.every((start, i) => {
    const end = outline[(i + 1) % outline.length]!
    return (
      distancePointToSegment(viaPoint, start, end) >=
        viaDiameter / 2 + boardEdgeClearance - 1e-9 &&
      segmentsAreClear(
        sourceSegment,
        { start, end, width: 0, layer: sourceSegment.layer },
        boardEdgeClearance,
      )
    )
  })
}
