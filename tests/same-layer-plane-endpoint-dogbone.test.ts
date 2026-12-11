import { expect, test } from "bun:test"
import { buildOutputSimpleRouteJson } from "lib/build-output"
import { FanoutSolver } from "lib/fanout-solver"
import { prepareFanoutBuses } from "lib/prepare-buses"
import { routeBus } from "lib/route-bus"
import type { FanoutRoutePlan } from "lib/types"
import { validateFanoutSolution } from "lib/validate-fanout-solution"
import { createSingleSignalFanoutFixture } from "./fixtures/create-single-signal-fanout"

test("plane-terminated bus skips redundant plane-endpoint dogbone via when nearby SMD target is already on plane layer", () => {
  const { simpleRouteJson, bus } = createSingleSignalFanoutFixture({
    direction: "right",
    termination: { type: "plane", layer: "bottom" },
  })
  simpleRouteJson.connections[0]!.pointsToConnect[1] = {
    x: 0.65,
    y: 0.35,
    layer: "bottom",
    pointId: "backside-decap-pad",
  }
  simpleRouteJson.obstacles.push({
    obstacleId: "backside-decap-pad",
    componentId: "C1",
    type: "rect",
    center: { x: 0.65, y: 0.35 },
    width: 0.12,
    height: 0.12,
    layers: ["bottom"],
    connectedTo: ["SIGNAL", "backside-decap-pad"],
  })

  const solver = new FanoutSolver(simpleRouteJson, {
    buses: [bus],
    allowBlindAndBuriedVias: false,
    completeOriginalEndpoints: true,
  })
  solver.solve()

  const output = solver.getOutput()
  expect(output.validation.valid).toBe(true)
  expect(output.endpointCompletion?.connectivity.valid).toBe(true)
  expect(output.endpointCompletion?.drc.valid).toBe(true)
  expect(
    output.fanoutTraces.some((trace) =>
      trace.pcb_trace_id.startsWith("fanout-plane-endpoint:"),
    ),
  ).toBe(false)

  const emittedVias = [
    ...output.fanoutTraces,
    ...output.completionTraces,
  ].flatMap((trace) =>
    trace.route.filter((routePoint) => routePoint.route_type === "via"),
  )
  expect(emittedVias).toHaveLength(1)
  expect(emittedVias[0]?.from_layer).toBe("top")
  expect(emittedVias[0]?.to_layer).toBe("bottom")
})

test("plane-terminated bus skips redundant plane-endpoint dogbone via when nearby multi-layer PTH endpoint spans plane layer", () => {
  const { simpleRouteJson, bus } = createSingleSignalFanoutFixture({
    direction: "right",
    termination: { type: "plane", layer: "inner1" },
  })
  simpleRouteJson.layerCount = 4
  simpleRouteJson.connections[0]!.pointsToConnect[1] = {
    x: 0.65,
    y: 0.35,
    layers: ["top", "inner1", "inner2", "bottom"],
    pointId: "nearby-pth",
  }
  simpleRouteJson.obstacles.push({
    obstacleId: "nearby-pth",
    componentId: "J1",
    type: "rect",
    center: { x: 0.65, y: 0.35 },
    width: 0.12,
    height: 0.12,
    layers: ["top", "inner1", "inner2", "bottom"],
    connectedTo: ["SIGNAL", "nearby-pth"],
  })

  const solver = new FanoutSolver(simpleRouteJson, {
    buses: [bus],
    allowBlindAndBuriedVias: false,
  })
  solver.solve()

  const output = solver.getOutput()
  expect(output.validation.valid).toBe(true)
  expect(
    output.fanoutTraces.some((trace) =>
      trace.pcb_trace_id.startsWith("fanout-plane-endpoint:"),
    ),
  ).toBe(false)

  const emittedVias = output.fanoutTraces.flatMap((trace) =>
    trace.route.filter((routePoint) => routePoint.route_type === "via"),
  )
  expect(emittedVias).toHaveLength(1)
  expect(emittedVias[0]?.from_layer).toBe("top")
  expect(emittedVias[0]?.to_layer).toBe("inner1")
})

test("validateFanoutSolution rejects degenerate same-layer planeEndpointVia", () => {
  const { simpleRouteJson, bus: busSpec } = createSingleSignalFanoutFixture({
    direction: "right",
    termination: { type: "plane", layer: "bottom" },
  })
  simpleRouteJson.connections[0]!.pointsToConnect[1] = {
    x: 0.65,
    y: 0.35,
    layer: "bottom",
    pointId: "backside-decap-pad",
  }

  const preparedBuses = prepareFanoutBuses(simpleRouteJson, {
    buses: [busSpec],
    sharedBoundary: simpleRouteJson.bounds,
    escapeLayers: ["top", "bottom"],
  })
  const routedPlan = routeBus({
    srj: simpleRouteJson,
    bus: preparedBuses[0]!,
    targetLayer: "bottom",
    acceptedPlans: [],
    layerNames: ["top", "bottom"],
    traceWidth: simpleRouteJson.minTraceWidth,
    viaDiameter: simpleRouteJson.minViaPadDiameter!,
    viaHoleDiameter: simpleRouteJson.minViaHoleDiameter!,
    clearance: simpleRouteJson.minViaEdgeToPadEdgeClearance!,
    compactBusTracks: true,
    allowBlindAndBuriedVias: false,
  })?.[0]
  expect(routedPlan).toBeDefined()

  const viaCenter = { x: 1.05, y: 0.35 }
  const targetCoord = { x: 0.65, y: 0.35 }
  const segmentLength = Math.hypot(
    targetCoord.x - viaCenter.x,
    targetCoord.y - viaCenter.y,
  )
  const cleanBaseLength = routedPlan!.segments.reduce(
    (sum, segment) =>
      sum +
      Math.hypot(
        segment.end.x - segment.start.x,
        segment.end.y - segment.start.y,
      ),
    0,
  )
  const degeneratePlan: FanoutRoutePlan = {
    ...routedPlan!,
    planeEndpointSegments: [
      {
        start: viaCenter,
        end: targetCoord,
        width: simpleRouteJson.minTraceWidth,
        layer: "bottom",
      },
    ],
    planeEndpointVia: {
      center: viaCenter,
      diameter: simpleRouteJson.minViaPadDiameter!,
      holeDiameter: simpleRouteJson.minViaHoleDiameter!,
      fromLayer: "bottom",
      toLayer: "bottom",
      spanLayers: ["top", "bottom"],
    },
    planeEndpointTrace: {
      type: "pcb_trace",
      pcb_trace_id: "fanout-plane-endpoint:SIGNAL:0",
      connection_name: "SIGNAL",
      connectsTo: ["backside-decap-pad", "fanout-plane-endpoint:SIGNAL:0"],
      route: [
        {
          route_type: "wire",
          ...viaCenter,
          width: simpleRouteJson.minTraceWidth,
          layer: "bottom",
        },
        {
          route_type: "via",
          ...viaCenter,
          from_layer: "bottom",
          to_layer: "bottom",
          via_diameter: simpleRouteJson.minViaPadDiameter!,
          via_hole_diameter: simpleRouteJson.minViaHoleDiameter!,
        },
        {
          route_type: "wire",
          ...viaCenter,
          width: simpleRouteJson.minTraceWidth,
          layer: "bottom",
        },
        {
          route_type: "wire",
          ...targetCoord,
          width: simpleRouteJson.minTraceWidth,
          layer: "bottom",
        },
      ],
    },
    length: cleanBaseLength + segmentLength,
  }

  const outputSrj = buildOutputSimpleRouteJson({
    inputSrj: simpleRouteJson,
    plans: [degeneratePlan],
    layerNames: ["top", "bottom"],
  })
  const report = validateFanoutSolution({
    inputSrj: simpleRouteJson,
    outputSrj,
    plans: [degeneratePlan],
    preparedBuses,
    sharedBoundary: simpleRouteJson.bounds,
    clearance: simpleRouteJson.minViaEdgeToPadEdgeClearance!,
    allowBlindAndBuriedVias: false,
  })

  expect(report.valid).toBe(false)
  expect(
    report.issues.some((issue) => issue.code === "trace-plan-mismatch"),
  ).toBe(true)
})
