import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { getAllRoutedTraceCopper } from "./get-routed-trace-copper"
import { connectionsShareElectricalNet } from "./net-identity"
import type { FanoutPlaneTermination, FanoutRoutePlan } from "./types"

/** Report a plane endpoint even when it reuses an earlier manufactured barrel.
 * Via centers are board-world points in mm (+X right, +Y up). */
export function getFanoutPlaneTerminations({
  plans,
  inputSrj,
  routedSrj,
  allowBlindAndBuriedVias,
}: {
  plans: readonly FanoutRoutePlan[]
  inputSrj: SimpleRouteJson
  routedSrj: SimpleRouteJson
  allowBlindAndBuriedVias: boolean
}): FanoutPlaneTermination[] {
  const copper = getAllRoutedTraceCopper(routedSrj, allowBlindAndBuriedVias)
  return plans.flatMap((plan) => {
    if (plan.termination.type !== "plane") return []
    const planeLayer = plan.termination.layer
    if (plan.via)
      return [
        {
          busId: plan.busId,
          connectionName: plan.connectionName,
          layer: planeLayer,
          via: plan.via,
        },
      ]
    for (const traceCopper of copper) {
      if (
        !connectionsShareElectricalNet(
          inputSrj,
          plan.connectionName,
          traceCopper.connectionName,
        )
      )
        continue
      const via = traceCopper.vias.find(
        (barrel) =>
          Math.hypot(
            barrel.center.x - plan.exitPoint.x,
            barrel.center.y - plan.exitPoint.y,
          ) < 1e-9 &&
          barrel.spanLayers.includes(planeLayer) &&
          barrel.spanLayers.includes(plan.sourceLayer),
      )
      if (via)
        return [
          {
            busId: plan.busId,
            connectionName: plan.connectionName,
            layer: planeLayer,
            via: { ...via, fromLayer: plan.sourceLayer, toLayer: planeLayer },
          },
        ]
    }
    throw new Error(
      `Plane termination for "${plan.connectionName}" has no connected via`,
    )
  })
}
