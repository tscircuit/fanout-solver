import { routeBus, type RouteBusParams } from "./route-bus"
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
  const planeBusIds = new Set([
    ...failedBusIds,
    ...plans
      .filter((plan) => plan.termination.type === "plane")
      .map((plan) => plan.busId),
  ])
  const acceptedPlans = plans.filter(
    (plan) => plan.termination.type !== "plane",
  )
  // A retry can touch same-net copper that the first assignment rejected.
  const staticClearanceCache: RouteBusStaticClearanceCache = new Map()
  for (const busId of planeBusIds) {
    const bus = busesById.get(busId)!
    if (bus.termination.type !== "plane") return null
    const additions = routeBus({
      ...routing,
      bus,
      targetLayer: bus.termination.layer,
      allowSameNetMerges: true,
      allowSameNetPlaneMerges: true,
      staticClearanceCache,
      acceptedPlans,
    })
    if (!additions) return null
    acceptedPlans.push(...additions)
  }
  return acceptedPlans
}
