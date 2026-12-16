import { routeViaMinimalWinding } from "../route-via-minimal-winding"
import { distance } from "../geometry"
import type { FanoutRoutePlan, Point2D, PreparedConnection } from "../types"
import { getExistingPlaneVias } from "./get-existing-plane-vias"
import { getAxis, directionSign } from "./directions"
import { getPlanVias } from "./plan-copper"
import { routePlaneTerminatedBus } from "./route-plane-terminated-bus"
import { getStraightOr45ConnectorVariants } from "./source-escape"
import type { RouteBusParams } from "./types"

export function getPlaneViaReuseAlternative(
  params: RouteBusParams,
  originalPlans?: readonly FanoutRoutePlan[],
): FanoutRoutePlan[] | null {
  const plans: FanoutRoutePlan[] = []
  const direction = originalPlans?.[0]?.direction ?? params.bus.direction
  const bus = { ...params.bus, direction }
  for (const connection of bus.connections) {
    const originalPlan = originalPlans?.find(
      (plan) => plan.connectionIndex === connection.connectionIndex,
    )
    let bestPlan: FanoutRoutePlan | undefined
    const routeParams = {
      ...params,
      allowSameNetPlaneMerges:
        params.allowSameNetPlaneMerges || params.allowSameNetMerges,
      bus,
      acceptedPlans: [...params.acceptedPlans, ...plans],
    }
    const availableVias = getExistingPlaneVias(routeParams, connection).sort(
      (a, b) =>
        distance(connection.sourcePoint, a.center) -
        distance(connection.sourcePoint, b.center),
    )
    for (const [viaIndex, via] of availableVias.entries()) {
      const forwardDistance =
        directionSign(direction) *
        (getAxis(via.center, direction) -
          getAxis(connection.sourcePoint, direction))
      if (forwardDistance < -1e-9 && originalPlan) continue
      for (const path of getStraightOr45ConnectorVariants(
        connection.sourcePoint,
        via.center,
      )) {
        const pathLength = path
          .slice(1)
          .reduce(
            (length, point, index) => length + distance(path[index]!, point),
            0,
          )
        if (originalPlan && pathLength > originalPlan.length + 1e-9) continue
        if (bestPlan && pathLength >= bestPlan.length - 1e-9) continue
        const candidatePlan = getPlaneViaReusePlan(
          { connection, viaPoint: via.center, path },
          routeParams,
        )
        if (!candidatePlan || candidatePlan.via) continue
        const longerThanOriginal =
          originalPlan && candidatePlan.length > originalPlan.length + 1e-9
        const addsVias =
          originalPlan &&
          getPlanVias(candidatePlan).length > getPlanVias(originalPlan).length
        const losesEndpoint =
          originalPlan?.planeEndpointTrace && !candidatePlan.planeEndpointTrace
        if (longerThanOriginal || addsVias || losesEndpoint) continue
        if (!bestPlan || candidatePlan.length < bestPlan.length - 1e-9)
          bestPlan = candidatePlan
      }
      if (
        viaIndex < 24 &&
        (!bestPlan ||
          distance(connection.sourcePoint, via.center) <
            bestPlan.length - 1e-9) &&
        (!originalPlan ||
          distance(connection.sourcePoint, via.center) <
            originalPlan.length - 1e-9)
      ) {
        const margin = Math.max(
          5 * params.viaDiameter,
          4 * (params.traceWidth + params.clearance),
        )
        const sharedBoundary = {
          minX: Math.max(
            bus.sharedBoundary.minX,
            Math.min(connection.sourcePoint.x, via.center.x) - margin,
          ),
          maxX: Math.min(
            bus.sharedBoundary.maxX,
            Math.max(connection.sourcePoint.x, via.center.x) + margin,
          ),
          minY: Math.max(
            bus.sharedBoundary.minY,
            Math.min(connection.sourcePoint.y, via.center.y) - margin,
          ),
          maxY: Math.min(
            bus.sharedBoundary.maxY,
            Math.max(connection.sourcePoint.y, via.center.y) + margin,
          ),
        }
        const winding = routeViaMinimalWinding({
          ...routeParams,
          bus: {
            ...bus,
            connections: [connection],
            sharedBoundary,
            exitEdge: bus.exitEdge ?? "right",
          },
          targetLayer: connection.sourceLayer,
          terminals: [
            {
              connection,
              viaPoint: connection.sourcePoint,
              exitPoint: via.center,
            },
          ],
          allowSourceLayerRouting: true,
          allowSameNetMerges: true,
          gridStepDivisor: 2,
          gridStep: params.traceWidth / 4,
          maximumSearchStates: 120000,
          maximumRouteOrderAttempts: 1,
          heuristicWeight: 2,
        })?.[0]
        if (
          winding &&
          !winding.via &&
          (!originalPlan || winding.length <= originalPlan.length + 1e-9) &&
          (!bestPlan || winding.length < bestPlan.length)
        ) {
          const path = [
            connection.sourcePoint,
            ...winding.segments.map((segment) => segment.end),
          ]
          const planePlan = getPlaneViaReusePlan(
            { connection, viaPoint: via.center, path },
            routeParams,
          )
          if (!planePlan || planePlan.via) continue
          if (originalPlan?.planeEndpointTrace && !planePlan.planeEndpointTrace)
            continue
          if (
            originalPlan &&
            (planePlan.length > originalPlan.length + 1e-9 ||
              getPlanVias(planePlan).length > getPlanVias(originalPlan).length)
          )
            continue
          if (!bestPlan || planePlan.length < bestPlan.length)
            bestPlan = planePlan
        }
      }
    }
    if (!bestPlan) return null
    plans.push(bestPlan)
  }
  if (bus.maxLengthSkew !== undefined) {
    const lengths = plans.map((plan) => plan.length)
    if (
      Math.max(...lengths) - Math.min(...lengths) >
      bus.maxLengthSkew + 1e-6
    ) {
      return null
    }
  }
  return plans
}

/** Source-layer path points use board-world mm (+X right, +Y up).
 * Retain the plane termination and any original remote endpoint copper. */
function getPlaneViaReusePlan(
  {
    connection,
    viaPoint,
    path,
  }: {
    connection: PreparedConnection
    viaPoint: Point2D
    path: readonly Point2D[]
  },
  params: RouteBusParams,
): FanoutRoutePlan | undefined {
  return routePlaneTerminatedBus({
    ...params,
    bus: { ...params.bus, connections: [connection] },
    fixedViaPointsByConnectionIndex: new Map([
      [connection.connectionIndex, viaPoint],
    ]),
    sourceEscapePaths: new Map([[connection.connectionIndex, path]]),
    // Distinct paths to one barrel require separate clearance checks.
    staticClearanceCache: undefined,
  })?.[0]
}
