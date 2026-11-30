import { routeBus, type RouteBusParams } from "./route-bus"
import { routePlaneBusThroughVacantSite } from "./route-bus/route-plane-bus-through-vacant-site"
import type { BusId, RouteBusStaticClearanceCache } from "./route-bus/types"
import type { FanoutRoutePlan, PreparedBus } from "./types"

export function rerouteBlockedPlaneBusesFirst({
  buses,
  plans,
  failedBusIds,
  ...routing
}: Omit<RouteBusParams, "bus" | "targetLayer" | "acceptedPlans"> & {
  buses: readonly PreparedBus[]
  plans: readonly FanoutRoutePlan[]
  failedBusIds: readonly BusId[]
}): FanoutRoutePlan[] | null {
  const busesById = new Map(buses.map((bus) => [bus.busId, bus]))
  let planeBusIds = new Set([
    ...failedBusIds,
    ...plans
      .filter((plan) => plan.termination.type === "plane")
      .map((plan) => plan.busId),
  ])
  const retainedPlans = plans.filter(
    (plan) => plan.termination.type !== "plane",
  )
  let previousBlockedCount = failedBusIds.length
  while (previousBlockedCount > 0) {
    const acceptedPlans = [...retainedPlans]
    const blockedBusIds: BusId[] = []
    const staticClearanceCache: RouteBusStaticClearanceCache = new Map()
    for (const busId of planeBusIds) {
      const bus = busesById.get(busId)!
      if (bus.termination.type !== "plane") return null
      const routeParams = {
        ...routing,
        bus,
        targetLayer: bus.termination.layer,
        allowSameNetMerges: true,
        allowSameNetPlaneMerges: true,
        staticClearanceCache,
        acceptedPlans,
      }
      const additions =
        routeBus(routeParams) ?? routePlaneBusThroughVacantSite(routeParams)
      if (additions) acceptedPlans.push(...additions)
      else blockedBusIds.push(busId)
    }
    if (blockedBusIds.length === 0) return acceptedPlans
    if (blockedBusIds.length >= previousBlockedCount) return null
    previousBlockedCount = blockedBusIds.length
    planeBusIds = new Set([...blockedBusIds, ...planeBusIds])
  }
  return null
}
