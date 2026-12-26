import type {
  Obstacle,
  SimplifiedPcbTrace,
} from "@tscircuit/capacity-autorouter"
import { expect, test } from "bun:test"
import { auditFanoutOutput } from "lib/audit-fanout-output"
import { createFanoutOutputIds } from "lib/fanout-output-ids"

test("audit detects replayed and stale copper across fanout stages", () => {
  const connectionName = "data:0"
  const left = createFanoutOutputIds({ connectionName, sourcePointIndex: 0 })
  const right = createFanoutOutputIds({ connectionName, sourcePointIndex: 1 })
  const trace = (id: string, ...xs: number[]): SimplifiedPcbTrace => ({
    type: "pcb_trace",
    pcb_trace_id: id,
    connection_name: connectionName,
    connectsTo: [],
    route: xs.map((x) => ({
      route_type: "via" as const,
      x,
      y: 0,
      from_layer: "top",
      to_layer: "bottom",
      via_diameter: 0.3,
      via_hole_diameter: 0.15,
    })),
  })
  const via = (obstacleId: string, x: number): Obstacle => ({
    obstacleId,
    type: "rect",
    center: { x, y: 0 },
    width: 0.3,
    height: 0.3,
    layers: ["top", "bottom"],
    connectedTo: [connectionName, left.traceId],
  })

  const primary = trace(left.traceId, 1, 2)
  const endpoint = trace(left.planeEndpointTraceId, 3)
  const first = via(left.viaObstacleId, 1)
  const secondId = `${left.viaObstacleId}:1`
  const second = via(secondId, 2)
  const last = via(left.planeEndpointViaObstacleId, 3)
  const obstacles = [first, second, last, via("supplied-pad", 4)]
  const supplied = trace("fanout:manual", 4)
  const clean = { traces: [primary, endpoint, supplied, supplied], obstacles }
  expect(auditFanoutOutput(clean)).toEqual({
    duplicateTraceIds: [],
    duplicateViaObstacleIds: [],
    orphanedViaObstacleIds: [],
  })

  // A partial reroute moved the second via and removed the endpoint.
  // Copper on the opposite end of the same net cannot own either via.
  const moved = trace(left.traceId, 1, 5)
  const replay = {
    traces: [moved, trace(right.traceId, 2, 3), moved],
    obstacles: [...obstacles, first],
  }
  const before = structuredClone(replay)
  expect(auditFanoutOutput(replay)).toEqual({
    duplicateTraceIds: [left.traceId],
    duplicateViaObstacleIds: [left.viaObstacleId],
    orphanedViaObstacleIds: [secondId, left.planeEndpointViaObstacleId],
  })
  expect(replay).toEqual(before)
})
