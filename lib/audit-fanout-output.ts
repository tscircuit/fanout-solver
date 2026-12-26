import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { createFanoutOutputIds } from "./fanout-output-ids"

export interface FanoutOutputAudit {
  duplicateTraceIds: string[]
  duplicateViaObstacleIds: string[]
  orphanedViaObstacleIds: string[]
}

const fanoutTraceId = /^fanout(?:-plane-endpoint)?:.+:source-\d+$/
const completionTraceId = /^fanout-completion:.+:source-\d+:\d+$/

// The plane endpoint obstacle's connectedTo can reference the primary
// trace. Use the source-specific output IDs to find the actual owner.
function getViaOwnerId(obstacleId: string) {
  const viaId = /^fanout-(plane-endpoint-)?via:(.+):source-(\d+)(?::\d+)?$/
  const match = viaId.exec(obstacleId)
  if (!match?.[2] || !match[3]) return
  const ids = createFanoutOutputIds({
    connectionName: match[2],
    sourcePointIndex: Number(match[3]),
  })
  return match[1] ? ids.planeEndpointTraceId : ids.traceId
}

/**
 * Check generated copper after combining or replacing fanout stages.
 * A retained obstacle is orphaned if its trace was removed or no longer
 * has a via at that center. This checks identity, not geometric clearance.
 */
export function auditFanoutOutput(
  srj: Pick<SimpleRouteJson, "traces" | "obstacles">,
): FanoutOutputAudit {
  const viaCenters = new Map<string, Set<string>>()
  const seenObstacles = new Set<string>()
  const duplicateTraces = new Set<string>()
  const duplicateObstacles = new Set<string>()
  const orphanedObstacles = new Set<string>()

  for (const trace of srj.traces ?? []) {
    const id = trace.pcb_trace_id
    if (!fanoutTraceId.test(id) && !completionTraceId.test(id)) continue
    let centers = viaCenters.get(id)
    if (centers) {
      duplicateTraces.add(id)
    } else {
      centers = new Set<string>()
      viaCenters.set(id, centers)
    }
    for (const point of trace.route) {
      if (point.route_type === "via") centers.add(`${point.x},${point.y}`)
    }
  }

  for (const { obstacleId, center } of srj.obstacles) {
    if (!obstacleId) continue
    const owner = getViaOwnerId(obstacleId)
    if (!owner) continue
    if (seenObstacles.has(obstacleId)) duplicateObstacles.add(obstacleId)
    seenObstacles.add(obstacleId)
    if (!viaCenters.get(owner)?.has(`${center.x},${center.y}`)) {
      orphanedObstacles.add(obstacleId)
    }
  }

  return {
    duplicateTraceIds: [...duplicateTraces],
    duplicateViaObstacleIds: [...duplicateObstacles],
    orphanedViaObstacleIds: [...orphanedObstacles],
  }
}
