import { distance, distancePointToSegment, segmentsAreClear } from "../geometry"
import { getReachGap } from "../get-reach-gap"
import { connectionsShareElectricalNet } from "../net-identity"
import { RouteSegmentSpatialIndex } from "../route-segment-spatial-index"
import type { FanoutRoutePlan, RoutedSegment, RoutedVia } from "../types"
import { getPlanCopperReach, getPlanSegments, getPlanVias } from "./plan-copper"
import { PlanReachList } from "./plan-reach-list"
import type { BusId } from "./types"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"

function viaIsNearSegment({
  via,
  segment,
  clearance,
}: {
  via: RoutedVia
  segment: RoutedSegment
  clearance: number
}): boolean {
  // Overlapping bounds still require the exact distance check below.
  const margin = (via.diameter + segment.width) / 2 + clearance + 1e-9
  return (
    via.center.x >= Math.min(segment.start.x, segment.end.x) - margin &&
    via.center.x <= Math.max(segment.start.x, segment.end.x) + margin &&
    via.center.y >= Math.min(segment.start.y, segment.end.y) - margin &&
    via.center.y <= Math.max(segment.start.y, segment.end.y) + margin
  )
}

export function planIsClearOfPlans(params: {
  plan: FanoutRoutePlan
  /** Plans to keep clear of; a reach list hands over only those near the plan. */
  otherPlans: readonly FanoutRoutePlan[] | PlanReachList
  srj: SimpleRouteJson
  allowSameNetMerges: boolean
  allowSameNetPlaneMerges?: boolean
  clearance: number
  segmentIndexes?: WeakMap<FanoutRoutePlan, RouteSegmentSpatialIndex>
  blockingBusCounts?: Map<BusId, number>
}): boolean {
  const {
    plan,
    otherPlans,
    srj,
    allowSameNetMerges,
    allowSameNetPlaneMerges = false,
    clearance,
    blockingBusCounts,
    segmentIndexes,
  } = params
  const planReach = getPlanCopperReach(plan)
  // A plan without copper has nothing to keep clear of the other plans.
  if (!planReach) return true
  const planSegments = getPlanSegments(plan)
  const planVias = getPlanVias(plan)
  const drillClearance = Math.max(
    srj.minViaHoleEdgeToViaHoleEdgeClearance ?? 0,
    srj.minPlatedHoleDrillEdgeToDrillEdgeClearance ?? 0,
  )
  // Plans farther apart than both the copper and the drill rule cannot conflict.
  const widestRule = Math.max(clearance, drillClearance)
  const nearPlans =
    otherPlans instanceof PlanReachList
      ? otherPlans.getPlansNear(planReach, widestRule)
      : otherPlans
  for (const otherPlan of nearPlans) {
    if (
      allowSameNetMerges &&
      connectionsShareElectricalNet(
        srj,
        plan.connectionName,
        otherPlan.connectionName,
      )
    ) {
      continue
    }
    const plansShareSourcePort =
      (plan.sourcePoint.pcb_port_id &&
        plan.sourcePoint.pcb_port_id === otherPlan.sourcePoint.pcb_port_id) ||
      (plan.sourcePoint.pointId &&
        plan.sourcePoint.pointId === otherPlan.sourcePoint.pointId)
    if (plansShareSourcePort) continue
    // A reach list has already left far plans out; a plain list is tested here.
    const otherReach = getPlanCopperReach(otherPlan)
    if (!otherReach || getReachGap(planReach, otherReach) > widestRule) continue
    const recordBlocker = (): void => {
      if (otherPlan.busId === plan.busId) return
      blockingBusCounts?.set(
        otherPlan.busId,
        (blockingBusCounts.get(otherPlan.busId) ?? 0) + 1,
      )
    }
    const sharePlaneCopper =
      allowSameNetPlaneMerges &&
      plan.termination.type === "plane" &&
      otherPlan.termination.type === "plane" &&
      connectionsShareElectricalNet(
        srj,
        plan.connectionName,
        otherPlan.connectionName,
      )
    const otherSegments = getPlanSegments(otherPlan)
    const otherVias = getPlanVias(otherPlan)
    let segmentIndex = segmentIndexes?.get(otherPlan)
    if (segmentIndexes && !segmentIndex) {
      segmentIndex = new RouteSegmentSpatialIndex(otherSegments)
      segmentIndexes.set(otherPlan, segmentIndex)
    }
    for (const segment of sharePlaneCopper ? [] : planSegments) {
      for (const otherSegment of segmentIndex?.querySegment(
        segment,
        clearance,
      ) ?? otherSegments) {
        if (!segmentsAreClear(segment, otherSegment, clearance)) {
          recordBlocker()
          return false
        }
      }
      for (const otherVia of otherVias) {
        if (
          otherVia.spanLayers.includes(segment.layer) &&
          viaIsNearSegment({ via: otherVia, segment, clearance }) &&
          distancePointToSegment(otherVia.center, segment.start, segment.end) <
            otherVia.diameter / 2 + segment.width / 2 + clearance - 1e-9
        ) {
          recordBlocker()
          return false
        }
      }
    }
    for (const planVia of planVias) {
      const nearbySegments = sharePlaneCopper
        ? []
        : (segmentIndex?.queryVia(planVia, clearance) ?? otherSegments)
      for (const otherSegment of nearbySegments) {
        if (
          planVia.spanLayers.includes(otherSegment.layer) &&
          viaIsNearSegment({
            via: planVia,
            segment: otherSegment,
            clearance,
          }) &&
          distancePointToSegment(
            planVia.center,
            otherSegment.start,
            otherSegment.end,
          ) <
            planVia.diameter / 2 + otherSegment.width / 2 + clearance - 1e-9
        ) {
          recordBlocker()
          return false
        }
      }
      for (const otherVia of otherVias) {
        const requiredDistance = sharePlaneCopper
          ? (planVia.holeDiameter + otherVia.holeDiameter) / 2 + drillClearance
          : (planVia.diameter + otherVia.diameter) / 2 + clearance
        if (
          Math.abs(planVia.center.x - otherVia.center.x) <=
            requiredDistance + 1e-9 &&
          Math.abs(planVia.center.y - otherVia.center.y) <=
            requiredDistance + 1e-9 &&
          planVia.spanLayers.some((layer) =>
            otherVia.spanLayers.includes(layer),
          ) &&
          distance(planVia.center, otherVia.center) < requiredDistance - 1e-9
        ) {
          recordBlocker()
          return false
        }
      }
    }
  }
  return true
}

export function fanoutPlansAreMutuallyClear(params: {
  plans: readonly FanoutRoutePlan[]
  srj: SimpleRouteJson
  clearance: number
  allowSameNetMerges?: boolean
}): boolean {
  const { plans, srj, clearance, allowSameNetMerges = false } = params
  return plans.every((plan, index) =>
    planIsClearOfPlans({
      plan,
      otherPlans: plans.filter((_, otherIndex) => otherIndex !== index),
      srj,
      allowSameNetMerges,
      clearance,
    }),
  )
}
