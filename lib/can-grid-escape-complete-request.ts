import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import type { FanoutBusSpec } from "./types"

/** An id a pad goes by: its own, or one of the ports and nets it joins. */
type PadId = string

/**
 * Whether the grid escape can complete a request by itself. It drops every
 * plane connection into a via on layers it picks, and joins the pads of every
 * other connection. A bus that ends on the fanout boundary, or keeps to some
 * layers, asks for more than that, and a point no pad names is a handoff to
 * another router, which the grid escape leaves open.
 */
export function canGridEscapeCompleteRequest(
  srj: SimpleRouteJson,
  buses: readonly FanoutBusSpec[],
): boolean {
  for (const bus of buses)
    if (bus.termination?.type !== "plane" || bus.allowedLayers) return false
  const padIds = new Set<PadId>()
  for (const obstacle of srj.obstacles) {
    if (obstacle.obstacleId) padIds.add(obstacle.obstacleId)
    for (const id of obstacle.connectedTo) padIds.add(id)
  }
  return srj.connections.every((connection) =>
    connection.pointsToConnect.every((point) =>
      [point.pcb_port_id, point.pointId].some(
        (id) => id !== undefined && padIds.has(id),
      ),
    ),
  )
}
