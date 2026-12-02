import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { createControllerGroundPlaneOptions } from "./create-controller-ground-plane-input"
import capturedInput from "./controller-ground-plane-source-pour.srj.json"

// Captured from the complete TSX through Core with --source-pour. Preserve all
// native geometry and connections; exercise SRJ's electrical-net alias format
// instead of the expanded trace aliases Core normally puts on the top pour.
export function createControllerGroundPlaneSourcePourInput() {
  const inputSrj = structuredClone(capturedInput) as unknown as SimpleRouteJson
  const topPours = inputSrj.obstacles.filter(
    (obstacle) => obstacle.isCopperPour && obstacle.layers.includes("top"),
  )
  const groundNet = topPours[0].connectedTo.find((token) =>
    token.startsWith("source_net_"),
  )!
  for (const connection of inputSrj.connections)
    connection.netConnectionName = groundNet
  for (const pour of topPours) pour.connectedTo = [groundNet]
  return { inputSrj, options: createControllerGroundPlaneOptions() }
}
