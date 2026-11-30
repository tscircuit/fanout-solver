import { isPointInsidePolygon } from "@tscircuit/math-utils"
import { distance, distancePointToSegment } from "../geometry"
import type { FanoutBusTermination, RoutedVia } from "../types"

export function viaTouchesPlane(
  via: RoutedVia,
  plane: Extract<FanoutBusTermination, { type: "plane" }>,
): boolean {
  if (!plane.outlines) return true
  const outerRadius = via.diameter / 2
  const drillRadius = via.holeDiameter / 2
  return plane.outlines.some((outline) => {
    // An island entirely inside the drill has no contact with the annular ring.
    if (outline.every((point) => distance(point, via.center) <= drillRadius)) {
      return false
    }
    return (
      isPointInsidePolygon(via.center, outline) ||
      outline.some(
        (point, index) =>
          distancePointToSegment(
            via.center,
            point,
            outline[(index + 1) % outline.length]!,
          ) <
          outerRadius - 1e-9,
      )
    )
  })
}
