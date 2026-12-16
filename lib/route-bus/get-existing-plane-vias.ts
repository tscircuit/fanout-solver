import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { getAllRoutedTraceCopper } from "../get-routed-trace-copper"
import { getCopperLayerNames, getRouteViaSpanLayers } from "../layer-names"
import { connectionsShareElectricalNet } from "../net-identity"
import type {
  FanoutPlaneTermination,
  FanoutRoutePlan,
  PreparedConnection,
  RoutedVia,
} from "../types"
import { pointIsInsideBounds } from "./directions"
import { getPlanVias } from "./plan-copper"
import type { RouteBusParams } from "./types"

export function getExistingPlaneVias(
  params: RouteBusParams,
  connection: PreparedConnection,
): RoutedVia[] {
  const vias: RoutedVia[] = []
  for (const plan of params.acceptedPlans) {
    if (
      plan.termination.type !== "plane" ||
      plan.termination.layer !== params.targetLayer ||
      !connectionsShareElectricalNet(
        params.srj,
        connection.connection.name,
        plan.connectionName,
      )
    ) {
      continue
    }
    for (const via of getPlanVias(plan)) {
      const terminatesOnPlane =
        via.fromLayer === params.targetLayer ||
        via.toLayer === params.targetLayer
      if (
        terminatesOnPlane &&
        via.spanLayers.includes(connection.sourceLayer) &&
        pointIsInsideBounds(via.center, params.bus.sharedBoundary)
      ) {
        vias.push(via)
      }
    }
  }
  // Completed copper from earlier phases is as reusable as a plane drop in
  // this pass. Require explicit electrical identity and the actual barrel span.
  for (const trace of params.srj.traces ?? []) {
    const sameNet = [trace.connection_name, ...(trace.connectsTo ?? [])].some(
      (token) =>
        connectionsShareElectricalNet(
          params.srj,
          connection.connection.name,
          token,
        ),
    )
    if (!sameNet) continue
    for (const point of trace.route) {
      if (point.route_type !== "via") continue
      const spanLayers = getRouteViaSpanLayers({
        fromLayer: point.from_layer,
        toLayer: point.to_layer,
        layers: "layers" in point ? (point.layers as string[]) : undefined,
        layerNames: getCopperLayerNames(params.srj.layerCount),
        allowBlindAndBuriedVias: params.allowBlindAndBuriedVias ?? true,
      })
      if (
        !spanLayers.includes(params.targetLayer) ||
        !spanLayers.includes(connection.sourceLayer) ||
        !pointIsInsideBounds(point, params.bus.sharedBoundary)
      )
        continue
      if (
        vias.some(
          (via) =>
            Math.hypot(via.center.x - point.x, via.center.y - point.y) < 1e-9,
        )
      )
        continue
      vias.push({
        center: { x: point.x, y: point.y },
        diameter: point.via_diameter ?? params.viaDiameter,
        holeDiameter: point.via_hole_diameter ?? params.viaHoleDiameter,
        fromLayer: point.from_layer,
        toLayer: point.to_layer,
        spanLayers,
      })
    }
  }
  return vias
}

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
