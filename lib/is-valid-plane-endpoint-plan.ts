import { distance } from "./geometry"
import type { FanoutRoutePlan, RoutedSegment } from "./types"

const EPSILON = 1e-6

export function isValidPlaneEndpointPlan(options: {
  plan: FanoutRoutePlan
  endpointSegments: readonly RoutedSegment[]
}): boolean {
  const { plan, endpointSegments } = options
  const { planeEndpointSegments, planeEndpointVia } = plan
  if (
    !planeEndpointSegments ||
    !planeEndpointVia ||
    plan.termination.type !== "plane" ||
    planeEndpointSegments.length === 0
  ) {
    return false
  }
  const targetEndpointLayers =
    "layer" in plan.targetPoint
      ? [plan.targetPoint.layer]
      : plan.targetPoint.layers
  const planeLayer = plan.termination.layer
  const firstSegment = planeEndpointSegments[0]
  const lastSegment = planeEndpointSegments.at(-1)
  if (
    targetEndpointLayers.includes(planeLayer) ||
    planeEndpointVia.fromLayer !== planeLayer ||
    planeEndpointVia.toLayer === planeLayer ||
    !targetEndpointLayers.includes(planeEndpointVia.toLayer) ||
    !planeEndpointVia.spanLayers.includes(planeLayer) ||
    !planeEndpointVia.spanLayers.includes(planeEndpointVia.toLayer) ||
    !firstSegment ||
    !lastSegment ||
    distance(firstSegment.start, planeEndpointVia.center) > EPSILON ||
    distance(lastSegment.end, plan.targetPoint) > EPSILON ||
    distance(planeEndpointVia.center, plan.targetPoint) <= EPSILON ||
    planeEndpointSegments.some(
      (segment, index) =>
        segment.layer !== planeEndpointVia.toLayer ||
        (index > 0 &&
          distance(planeEndpointSegments[index - 1]!.end, segment.start) >
            EPSILON),
    )
  ) {
    return false
  }
  return (
    endpointSegments.length === planeEndpointSegments.length &&
    endpointSegments.every((segment, index) => {
      const declared = planeEndpointSegments[index]
      return (
        Boolean(declared) &&
        segment.layer === declared!.layer &&
        Math.abs(segment.width - declared!.width) <= EPSILON &&
        distance(segment.start, declared!.start) <= EPSILON &&
        distance(segment.end, declared!.end) <= EPSILON
      )
    })
  )
}
