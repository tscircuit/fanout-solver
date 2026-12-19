import type {
  ConnectionName,
  PositionKey,
} from "./grid-escape/grid-escape-types"
import type {
  FanoutPlaneTermination,
  FanoutSimplifiedPcbTrace,
  FanoutViaRoutePoint,
  PreparedBus,
} from "./types"

/** Route points less than a nanometer apart are the same point. */
const POSITION_DECIMALS = 6

function getPositionKey(point: { x: number; y: number }): PositionKey {
  return `${point.x.toFixed(POSITION_DECIMALS)},${point.y.toFixed(POSITION_DECIMALS)}`
}

/**
 * The plane via each plane-terminated connection reaches in a grid escape
 * plan. A drop ends in a via of its own or on a via another drop of its net
 * laid, so its via is the one at its last point. Coordinates are board mm.
 */
export function getGridEscapePlaneTerminations(params: {
  buses: readonly PreparedBus[]
  fanoutTraces: readonly FanoutSimplifiedPcbTrace[]
  /** Layers a through via spans: every copper layer of the board. */
  layerNames: readonly string[]
  /** Land and drill a via route point without its own sizes gets. */
  viaDiameter: number
  viaHoleDiameter: number
}): FanoutPlaneTermination[] {
  const { buses, fanoutTraces, layerNames, viaDiameter, viaHoleDiameter } =
    params
  const viaByPosition = new Map<PositionKey, FanoutViaRoutePoint>()
  const endPositionsByConnection = new Map<ConnectionName, PositionKey[]>()
  for (const trace of fanoutTraces) {
    for (const point of trace.route)
      if (point.route_type === "via")
        viaByPosition.set(getPositionKey(point), point)
    const end = trace.route.at(-1)
    if (!end || !("x" in end)) continue
    const endPositions =
      endPositionsByConnection.get(trace.connection_name) ?? []
    endPositions.push(getPositionKey(end))
    endPositionsByConnection.set(trace.connection_name, endPositions)
  }
  const terminations: FanoutPlaneTermination[] = []
  for (const bus of buses) {
    if (bus.termination.type !== "plane") continue
    const { layer } = bus.termination
    for (const { connection } of bus.connections) {
      const endPositions = endPositionsByConnection.get(connection.name) ?? []
      const via = endPositions
        .map((position) => viaByPosition.get(position))
        .find((viaAtEnd) => viaAtEnd !== undefined)
      if (!via) continue
      terminations.push({
        busId: bus.busId,
        connectionName: connection.name,
        layer,
        via: {
          center: { x: via.x, y: via.y },
          diameter: via.via_diameter ?? viaDiameter,
          holeDiameter: via.via_hole_diameter ?? viaHoleDiameter,
          fromLayer: via.from_layer,
          toLayer: layer,
          spanLayers: [...(via.layers ?? layerNames)],
        },
      })
    }
  }
  return terminations
}
