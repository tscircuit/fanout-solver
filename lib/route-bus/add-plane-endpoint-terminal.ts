import type { SimplifiedPcbTrace } from "@tscircuit/capacity-autorouter"
import { createFanoutOutputIds } from "../fanout-output-ids"
import { distance } from "../geometry"
import { getViaSpanLayers } from "../layer-names"
import type {
  FanoutRoutePlan,
  Point2D,
  PreparedConnection,
  RoutedSegment,
} from "../types"
import { getPointLayer } from "./winding-target-orders"

export function addPlaneEndpointTerminal(options: {
  plan: FanoutRoutePlan
  preparedConnection: PreparedConnection
  planeLayer: string
  viaPoint: Point2D
  layerNames: string[]
  traceWidth: number
  viaDiameter: number
  viaHoleDiameter: number
  allowBlindAndBuriedVias: boolean
}): FanoutRoutePlan {
  const {
    plan,
    preparedConnection,
    planeLayer,
    viaPoint,
    layerNames,
    traceWidth,
    viaDiameter,
    viaHoleDiameter,
    allowBlindAndBuriedVias,
  } = options
  const targetPoint = {
    x: preparedConnection.targetPoint.x,
    y: preparedConnection.targetPoint.y,
  }
  const targetLayers =
    "layer" in preparedConnection.targetPoint
      ? [preparedConnection.targetPoint.layer]
      : preparedConnection.targetPoint.layers
  if (targetLayers.includes(planeLayer)) {
    throw new Error(
      `FanoutSolver: endpoint for "${preparedConnection.connection.name}" is already on plane ${planeLayer}`,
    )
  }
  const targetEndpointLayer = getPointLayer(preparedConnection.targetPoint)
  const spanLayers = getViaSpanLayers({
    fromLayer: planeLayer,
    toLayer: targetEndpointLayer,
    layerNames,
    allowBlindAndBuriedVias,
  })
  if (!spanLayers.includes(planeLayer)) {
    throw new Error(
      `FanoutSolver: via for "${preparedConnection.connection.name}" does not cross plane ${planeLayer}`,
    )
  }
  const planeEndpointSegments: RoutedSegment[] = [
    {
      start: viaPoint,
      end: targetPoint,
      width: traceWidth,
      layer: targetEndpointLayer,
    },
  ]
  const via = {
    center: viaPoint,
    diameter: viaDiameter,
    holeDiameter: viaHoleDiameter,
    fromLayer: planeLayer,
    toLayer: targetEndpointLayer,
    spanLayers,
  }
  const outputIds = createFanoutOutputIds({
    connectionName: preparedConnection.connection.name,
    sourcePointIndex: preparedConnection.sourcePointIndex,
  })
  const planeEndpointTrace: SimplifiedPcbTrace = {
    type: "pcb_trace",
    pcb_trace_id: outputIds.planeEndpointTraceId,
    connection_name: preparedConnection.connection.name,
    connectsTo: [
      ...(preparedConnection.targetPoint.pointId
        ? [preparedConnection.targetPoint.pointId]
        : []),
      ...(preparedConnection.targetPoint.pcb_port_id
        ? [preparedConnection.targetPoint.pcb_port_id]
        : []),
      outputIds.planeEndpointPointId,
    ],
    route: [
      {
        route_type: "wire",
        ...viaPoint,
        width: traceWidth,
        layer: planeLayer,
      },
      {
        route_type: "via",
        ...viaPoint,
        from_layer: planeLayer,
        to_layer: targetEndpointLayer,
        via_diameter: viaDiameter,
        via_hole_diameter: viaHoleDiameter,
      },
      {
        route_type: "wire",
        ...viaPoint,
        width: traceWidth,
        layer: targetEndpointLayer,
      },
      {
        route_type: "wire",
        ...targetPoint,
        width: traceWidth,
        layer: targetEndpointLayer,
      },
    ],
  }
  return {
    ...plan,
    planeEndpointTrace,
    planeEndpointSegments,
    planeEndpointVia: via,
    length:
      plan.length +
      planeEndpointSegments.reduce(
        (total, segment) => total + distance(segment.start, segment.end),
        0,
      ),
  }
}
