import { expect, test } from "bun:test"
import type {
  Obstacle,
  SimpleRouteJson,
  SimplifiedPcbTrace,
} from "@tscircuit/capacity-autorouter"
import { FanoutSolver } from "lib/fanout-solver"
import type { SimpleRouteJsonWithFanoutPlanes } from "lib/types"
import { validateOriginalEndpointConnectivity } from "lib/validate-original-endpoint-connectivity"

const baseSourcePad: Obstacle = {
  obstacleId: "source-pad",
  componentId: "U1",
  type: "rect",
  center: { x: 0, y: 0 },
  width: 0.3,
  height: 0.3,
  layers: ["top"],
  connectedTo: ["GND", "u1_gnd"],
}

test("FanoutSolver endpoint completion recognizes plated-through-hole targets on a routed plane", () => {
  const u1Body: Obstacle = {
    obstacleId: "u1-body",
    componentId: "U1",
    type: "rect",
    center: { x: 0, y: 0 },
    width: 1.2,
    height: 1.2,
    layers: [],
    connectedTo: [],
  }
  const otherNetThroughHole: Obstacle = {
    obstacleId: "mid-other-pth",
    componentId: "J2",
    type: "rect",
    center: { x: 4, y: 0 },
    width: 1.0,
    height: 3.0,
    layers: ["top", "inner1", "inner2", "bottom"],
    connectedTo: ["OTHER_NET"],
  }
  const pthHeaderPad: Obstacle = {
    obstacleId: "j1-gnd-pth",
    componentId: "J1",
    type: "rect",
    center: { x: 8, y: 0 },
    width: 1.0,
    height: 1.0,
    layers: ["top", "inner1", "inner2", "bottom"],
    connectedTo: ["GND", "j1_gnd"],
  }
  const srj: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaHoleDiameter: 0.15,
    minViaPadDiameter: 0.3,
    bounds: { minX: -2, maxX: 10, minY: -2, maxY: 2 },
    obstacles: [u1Body, baseSourcePad, otherNetThroughHole, pthHeaderPad],
    connections: [
      {
        name: "GND",
        pointsToConnect: [
          { x: 0, y: 0, layer: "top", pointId: "u1_gnd" },
          {
            x: 8,
            y: 0,
            layers: ["top", "inner1", "inner2", "bottom"],
            pointId: "j1_gnd",
          },
        ],
      },
    ],
  }

  const solver = new FanoutSolver(srj, {
    sharedBoundary: { minX: -1.5, maxX: 1.5, minY: -1.5, maxY: 1.5 },
    buses: [
      {
        busId: "GND_BUS",
        connectionNames: ["GND"],
        termination: { type: "plane", layer: "inner1" },
      },
    ],
    completeOriginalEndpoints: true,
  })
  solver.solve()

  expect(solver.solved).toBe(true)
  const output = solver.getOutput()
  expect(output.simpleRouteJson.fanoutPlaneConnectivity).toEqual([
    { connectionName: "GND", layer: "inner1" },
  ])
  expect(output.endpointCompletion?.completionTraceCount).toBe(0)
  expect(output.endpointCompletion?.connectivity).toMatchObject({
    valid: true,
    checkedConnectionCount: 1,
    connectedConnectionCount: 1,
    checkedEndpointCount: 2,
    connectedEndpointCount: 2,
    issues: [],
  })
})

test("plane connectivity reaches multi-layer PTH pad obstacles without falsely connecting outer-only SMD pads", () => {
  const dogboneToInner1: SimplifiedPcbTrace = {
    type: "pcb_trace",
    pcb_trace_id: "gnd-dogbone",
    connection_name: "GND",
    route: [
      { route_type: "wire", x: 0, y: 0, width: 0.1, layer: "top" },
      { route_type: "wire", x: 0.5, y: 0, width: 0.1, layer: "top" },
      {
        route_type: "via",
        x: 0.5,
        y: 0,
        from_layer: "top",
        to_layer: "inner1",
        via_diameter: 0.3,
        via_hole_diameter: 0.15,
      },
      { route_type: "wire", x: 0.5, y: 0, width: 0.1, layer: "inner1" },
    ],
  }

  const pthPad: Obstacle = {
    obstacleId: "pth-pad",
    type: "rect",
    center: { x: 4, y: 1 },
    width: 0.8,
    height: 0.8,
    layers: ["top", "inner1", "inner2", "bottom"],
    connectedTo: ["GND", "target"],
  }
  const smdTopOnlyPad: Obstacle = {
    ...pthPad,
    obstacleId: "smd-pad",
    layers: ["top"],
  }

  const buildInput = (targetObstacle: Obstacle): SimpleRouteJson => ({
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaHoleDiameter: 0.15,
    minViaPadDiameter: 0.3,
    bounds: { minX: -1, maxX: 6, minY: -1, maxY: 3 },
    obstacles: [baseSourcePad, targetObstacle],
    connections: [
      {
        name: "GND",
        pointsToConnect: [
          { x: 0, y: 0, layer: "top", pointId: "u1_gnd" },
          { x: 4, y: 1, layer: "top", pointId: "target" },
        ],
      },
    ],
  })

  const pthInput = buildInput(pthPad)
  const pthRouted: SimpleRouteJsonWithFanoutPlanes = {
    ...pthInput,
    traces: [dogboneToInner1],
    fanoutPlaneConnectivity: [{ connectionName: "GND", layer: "inner1" }],
  }
  expect(
    validateOriginalEndpointConnectivity({
      inputSrj: pthInput,
      routedSrj: pthRouted,
    }),
  ).toMatchObject({
    valid: true,
    connectedConnectionCount: 1,
    connectedEndpointCount: 2,
    issues: [],
  })

  const smdInput = buildInput(smdTopOnlyPad)
  const smdRouted: SimpleRouteJsonWithFanoutPlanes = {
    ...smdInput,
    traces: [dogboneToInner1],
    fanoutPlaneConnectivity: [{ connectionName: "GND", layer: "inner1" }],
  }
  expect(
    validateOriginalEndpointConnectivity({
      inputSrj: smdInput,
      routedSrj: smdRouted,
    }).valid,
  ).toBe(false)
})

test("trace vias omitting via_diameter fall back to the SRJ via pad diameter", () => {
  const targetPad: Obstacle = {
    obstacleId: "target-pad",
    type: "rect",
    center: { x: 2, y: 1 },
    width: 0.4,
    height: 0.4,
    layers: ["top"],
    connectedTo: ["SIGNAL", "target"],
  }
  const sourcePad: Obstacle = {
    ...baseSourcePad,
    connectedTo: ["SIGNAL", "source"],
  }
  const inputSrj: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaHoleDiameter: 0.15,
    minViaPadDiameter: 0.3,
    bounds: { minX: -1, maxX: 4, minY: -1, maxY: 2 },
    obstacles: [sourcePad, targetPad],
    connections: [
      {
        name: "SIGNAL",
        pointsToConnect: [
          { x: 0, y: 0, layer: "top", pointId: "source" },
          { x: 2, y: 1, layer: "top", pointId: "target" },
        ],
      },
    ],
  }

  // Via centered at x=1.75 (0.05mm outside targetPad's x=1.80 left edge)
  // overlaps targetPad by 0.10mm via its 0.15mm pad radius when minViaPadDiameter=0.3.
  const traceWithoutExplicitViaDiameter: SimplifiedPcbTrace = {
    type: "pcb_trace",
    pcb_trace_id: "downstream-trace",
    connection_name: "SIGNAL",
    route: [
      { route_type: "wire", x: 0, y: 0, width: 0.1, layer: "top" },
      { route_type: "wire", x: 0.8, y: 0, width: 0.1, layer: "top" },
      {
        route_type: "via",
        x: 0.8,
        y: 0,
        from_layer: "top",
        to_layer: "inner1",
      },
      { route_type: "wire", x: 0.8, y: 0, width: 0.1, layer: "inner1" },
      { route_type: "wire", x: 1.75, y: 1, width: 0.1, layer: "inner1" },
      {
        route_type: "via",
        x: 1.75,
        y: 1,
        from_layer: "inner1",
        to_layer: "top",
      },
    ],
  }

  expect(
    validateOriginalEndpointConnectivity({
      inputSrj,
      routedSrj: { ...inputSrj, traces: [traceWithoutExplicitViaDiameter] },
    }),
  ).toMatchObject({
    valid: true,
    connectedConnectionCount: 1,
    connectedEndpointCount: 2,
    issues: [],
  })
})

test("non-wire route points do not fabricate phantom wire copper across an unbridged gap", () => {
  const sourcePad: Obstacle = {
    ...baseSourcePad,
    connectedTo: ["SIGNAL", "source"],
  }
  const targetPad: Obstacle = {
    obstacleId: "target-pad",
    type: "rect",
    center: { x: 2, y: 0 },
    width: 0.4,
    height: 0.4,
    layers: ["top"],
    connectedTo: ["SIGNAL", "target"],
  }
  const inputSrj: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    bounds: { minX: -1, maxX: 3, minY: -1, maxY: 1 },
    obstacles: [sourcePad, targetPad],
    connections: [
      {
        name: "SIGNAL",
        pointsToConnect: [
          { x: 0, y: 0, layer: "top", pointId: "source" },
          { x: 2, y: 0, layer: "top", pointId: "target" },
        ],
      },
    ],
  }

  const traceWithGappedJumper: SimplifiedPcbTrace = {
    type: "pcb_trace",
    pcb_trace_id: "gapped-jumper-trace",
    connection_name: "SIGNAL",
    route: [
      { route_type: "wire", x: 0, y: 0, width: 0.1, layer: "top" },
      { route_type: "wire", x: 0.4, y: 0, width: 0.1, layer: "top" },
      {
        route_type: "jumper",
        start: { x: 0.8, y: 0 },
        end: { x: 1.4, y: 0 },
        footprint: "0603",
        layer: "top",
      },
      { route_type: "wire", x: 1.8, y: 0, width: 0.1, layer: "top" },
      { route_type: "wire", x: 2, y: 0, width: 0.1, layer: "top" },
    ],
  }

  const report = validateOriginalEndpointConnectivity({
    inputSrj,
    routedSrj: { ...inputSrj, traces: [traceWithGappedJumper] },
  })
  expect(report.valid).toBe(false)
  expect(report.connectedConnectionCount).toBe(0)
  expect(report.issues[0]?.disconnectedEndpointIndices).toEqual([1])
})

test("overlapping same-net composite pad obstacles conduct between trace entry and endpoint", () => {
  const sourcePad: Obstacle = {
    ...baseSourcePad,
    connectedTo: ["SIGNAL", "source"],
  }
  const targetMainPad: Obstacle = {
    obstacleId: "target-main",
    type: "rect",
    center: { x: 2, y: 1 },
    width: 0.4,
    height: 0.4,
    layers: ["top"],
    connectedTo: ["SIGNAL", "target"],
  }
  const targetTabExtension: Obstacle = {
    obstacleId: "target-tab",
    type: "rect",
    center: { x: 1.65, y: 1 },
    width: 0.4,
    height: 0.25,
    layers: ["top"],
    connectedTo: ["SIGNAL"],
  }
  const disjointSameNetIsland: Obstacle = {
    obstacleId: "target-island",
    type: "rect",
    center: { x: 1.2, y: 1 },
    width: 0.2,
    height: 0.2,
    layers: ["top"],
    connectedTo: ["SIGNAL"],
  }

  const buildInput = (extension: Obstacle): SimpleRouteJson => ({
    layerCount: 2,
    minTraceWidth: 0.1,
    bounds: { minX: -1, maxX: 3, minY: -1, maxY: 2 },
    obstacles: [sourcePad, targetMainPad, extension],
    connections: [
      {
        name: "SIGNAL",
        pointsToConnect: [
          { x: 0, y: 0, layer: "top", pointId: "source" },
          { x: 2, y: 1, layer: "top", pointId: "target" },
        ],
      },
    ],
  })

  const traceToExtension: SimplifiedPcbTrace = {
    type: "pcb_trace",
    pcb_trace_id: "trace-to-tab",
    connection_name: "SIGNAL",
    route: [
      { route_type: "wire", x: 0, y: 0, width: 0.1, layer: "top" },
      { route_type: "wire", x: 1.5, y: 1, width: 0.1, layer: "top" },
    ],
  }

  const overlappingInput = buildInput(targetTabExtension)
  expect(
    validateOriginalEndpointConnectivity({
      inputSrj: overlappingInput,
      routedSrj: { ...overlappingInput, traces: [traceToExtension] },
    }),
  ).toMatchObject({
    valid: true,
    connectedConnectionCount: 1,
    connectedEndpointCount: 2,
    issues: [],
  })

  const disjointInput = buildInput(disjointSameNetIsland)
  const traceToDisjointIsland: SimplifiedPcbTrace = {
    ...traceToExtension,
    route: [
      { route_type: "wire", x: 0, y: 0, width: 0.1, layer: "top" },
      { route_type: "wire", x: 1.2, y: 1, width: 0.1, layer: "top" },
    ],
  }
  expect(
    validateOriginalEndpointConnectivity({
      inputSrj: disjointInput,
      routedSrj: { ...disjointInput, traces: [traceToDisjointIsland] },
    }).valid,
  ).toBe(false)
})
