import type { FanoutRoutePlan, Point2D, PreparedConnection } from "../types"
import { routePlaneTerminatedBus } from "./route-plane-terminated-bus"
import type { RouteBusParams } from "./types"

/** Source-layer path points use board-world mm (+X right, +Y up).
 * Retain the plane termination and any original remote endpoint copper. */
export function getPlaneViaReusePlan(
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
