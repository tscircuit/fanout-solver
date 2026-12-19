import { circleFitsInsideObstacle, distance } from "../geometry"
import { getCopperReach } from "../get-copper-reach"
import type { Bounds, FanoutRoutePlan, RoutedSegment } from "../types"

export function getPlanSegments(plan: FanoutRoutePlan): RoutedSegment[] {
  return plan.planeEndpointSegments?.length
    ? [...plan.segments, ...plan.planeEndpointSegments]
    : plan.segments
}

export function getPlanVias(
  plan: FanoutRoutePlan,
): NonNullable<FanoutRoutePlan["via"]>[] {
  if (!plan.additionalVias?.length && !plan.planeEndpointVia) {
    return plan.via ? [plan.via] : []
  }
  return [
    plan.via,
    ...(plan.additionalVias ?? []),
    plan.planeEndpointVia,
  ].filter((via): via is NonNullable<FanoutRoutePlan["via"]> => Boolean(via))
}

/**
 * Each plan's copper reach with the copper it was computed from. Segment and
 * via lists are never edited in place, but some routes replace a plan's
 * copper fields, so a reach is reused only while every field is unchanged.
 */
const planCopperReachCache = new WeakMap<
  FanoutRoutePlan,
  {
    segments: FanoutRoutePlan["segments"]
    planeEndpointSegments: FanoutRoutePlan["planeEndpointSegments"]
    via: FanoutRoutePlan["via"]
    additionalVias: FanoutRoutePlan["additionalVias"]
    planeEndpointVia: FanoutRoutePlan["planeEndpointVia"]
    reach: Bounds | undefined
  }
>()

/** The reach of the plan's copper, computed again only when its copper is replaced. */
export function getPlanCopperReach(plan: FanoutRoutePlan): Bounds | undefined {
  const cached = planCopperReachCache.get(plan)
  if (
    cached &&
    cached.segments === plan.segments &&
    cached.planeEndpointSegments === plan.planeEndpointSegments &&
    cached.via === plan.via &&
    cached.additionalVias === plan.additionalVias &&
    cached.planeEndpointVia === plan.planeEndpointVia
  ) {
    return cached.reach
  }
  const reach = getCopperReach(getPlanSegments(plan), getPlanVias(plan))
  planCopperReachCache.set(plan, {
    segments: plan.segments,
    planeEndpointSegments: plan.planeEndpointSegments,
    via: plan.via,
    additionalVias: plan.additionalVias,
    planeEndpointVia: plan.planeEndpointVia,
    reach,
  })
  return reach
}

export function viaFitsInsidePlanSourcePad(
  plan: FanoutRoutePlan,
  via: NonNullable<FanoutRoutePlan["via"]>,
): boolean {
  return (
    distance(via.center, plan.sourcePoint) <= 1e-9 &&
    circleFitsInsideObstacle({
      center: via.center,
      diameter: via.diameter,
      obstacle: plan.sourceObstacle,
    })
  )
}
