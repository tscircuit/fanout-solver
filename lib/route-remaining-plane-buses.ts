import { routeBus, type RouteBusParams } from "./route-bus"
import type { AssignmentAttempt, PreparedBus } from "./types"

/** Refine the best failed assignment without changing assignment search. */
export function routeRemainingPlaneBuses(
  params: Omit<RouteBusParams, "bus" | "targetLayer" | "acceptedPlans"> & {
    buses: readonly PreparedBus[]
    attempt: AssignmentAttempt
  },
) {
  const { buses, attempt } = params
  const plans = [...attempt.plans]
  const failedBusIds = [...attempt.summary.failedBusIds]
  for (const busId of attempt.summary.failedBusIds) {
    const bus = buses.find((candidate) => candidate.busId === busId)
    if (!bus) throw new Error(`Fanout bus "${busId}" is missing`)
    if (bus.termination.type !== "plane") continue
    const additions = routeBus({
      ...params,
      bus,
      targetLayer: bus.termination.layer,
      acceptedPlans: plans,
      allowSameNetPlaneMerges: true,
    })
    if (!additions) continue
    plans.push(...additions)
    failedBusIds.splice(failedBusIds.indexOf(busId), 1)
  }
  return { plans, failedBusIds }
}
