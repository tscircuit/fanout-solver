import type { FanoutRoutePlan } from "../types"
import { routePlaneTerminatedBus } from "./route-plane-terminated-bus"
import type { RouteBusParams } from "./types"

/** A missing BGA ball can fit a plane via when the sites between balls cannot. */
export function routePlaneBusThroughVacantSite(
  params: RouteBusParams,
): FanoutRoutePlan[] | null {
  const { bus } = params
  if (bus.connections.length !== 1) return null
  const connection = bus.connections[0]!
  const source = connection.sourcePoint
  const neighboringX = bus.xCoordinates.filter(
    (x) => Math.abs(x - source.x) <= bus.pitchX + 1e-9,
  )
  const neighboringY = bus.yCoordinates.filter(
    (y) => Math.abs(y - source.y) <= bus.pitchY + 1e-9,
  )
  for (const x of neighboringX) {
    for (const y of neighboringY) {
      const dx = Math.abs(x - source.x)
      const dy = Math.abs(y - source.y)
      if (dx > 1e-9 && dy > 1e-9 && Math.abs(dx - dy) > 1e-9) continue
      if (
        bus.componentObstacles.some(
          (pad) =>
            Math.abs(pad.center.x - x) <= 1e-9 &&
            Math.abs(pad.center.y - y) <= 1e-9,
        )
      )
        continue
      const plans = routePlaneTerminatedBus({
        ...params,
        fixedViaPointsByConnectionIndex: new Map([
          [connection.connectionIndex, { x, y }],
        ]),
      })
      if (plans) return plans
    }
  }
  return null
}
