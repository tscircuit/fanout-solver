import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import type { FanoutBusSpec } from "lib/types"
import { FanoutSolver } from "lib/fanout-solver"
import { validateRoutedCopperDrc } from "lib/validate-routed-copper-drc"
import { validateOriginalEndpointConnectivity } from "lib/validate-original-endpoint-connectivity"
import { visualizeSimpleRouteJson } from "lib/visualize-simple-route-json"

test("plane terminations reuse a same-net via from an earlier native phase", async () => {
  const input: SimpleRouteJson & { buses: FanoutBusSpec[] } = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -1, maxX: 2, minY: -1, maxY: 1 },
    connections: [
      {
        name: "GND_NEW",
        netConnectionName: "GND",
        pointsToConnect: [{ x: 0, y: 0, layer: "top", pointId: "new-pad" }],
      },
    ],
    buses: [
      {
        busId: "GND_PLANE",
        direction: "right",
        sourceComponentId: "U1",
        connectionNames: ["GND_NEW"],
        termination: { type: "plane", layer: "inner1" },
      },
    ],
    obstacles: [
      {
        type: "rect",
        ...{ shape: "circle" },
        componentId: "U1",
        center: { x: 0, y: 0 },
        width: 0.254,
        height: 0.254,
        layers: ["top"],
        connectedTo: ["GND_NEW", "GND", "old-pad"],
      },
    ],
    traces: [
      {
        type: "pcb_trace",
        pcb_trace_id: "prior-ground",
        connection_name: "GND_PRIOR",
        connectsTo: ["old-pad"],
        route: [
          { route_type: "wire", x: 0.3, y: -0.5, layer: "top", width: 0.1 },
          { route_type: "wire", x: 0.3, y: 0, layer: "top", width: 0.1 },
          {
            route_type: "via",
            x: 0.3,
            y: 0,
            from_layer: "top",
            to_layer: "inner1",
            ...{ layers: ["top", "inner1", "inner2", "bottom"] },
            via_diameter: 0.3,
            via_hole_diameter: 0.1,
          },
          { route_type: "wire", x: 0.3, y: 0, layer: "inner1", width: 0.1 },
        ],
      },
    ],
  }
  const before = structuredClone(input)
  const solver = new FanoutSolver(input, {
    buses: input.buses,
    sharedBoundary: input.bounds,
    escapeLayers: ["inner1"],
    allowBlindAndBuriedVias: false,
    allowSameNetMerges: true,
    denseUnrestrictedPlaneRoutingBusIds: ["GND_PLANE"],
  })
  solver.solve()
  expect(solver.solved).toBe(true)
  const output = solver.getOutput()
  expect(output.planeTerminations).toHaveLength(1)
  expect(output.validation.valid).toBe(true)
  expect(
    output.fanoutTraces.flatMap((trace) =>
      trace.route.filter((point) => point.route_type === "via"),
    ),
  ).toHaveLength(0)
  expect(output.simpleRouteJson.traces?.[0]).toEqual(input.traces![0])
  const physicalInput = {
    ...input,
    connections: [
      ...input.connections,
      {
        name: "GND_PRIOR",
        netConnectionName: "GND",
        pointsToConnect: [{ x: 0.3, y: -0.5, layer: "top" as const }],
      },
    ],
  }
  expect(
    validateOriginalEndpointConnectivity({
      inputSrj: physicalInput,
      routedSrj: output.simpleRouteJson,
    }).valid,
  ).toBe(true)
  expect(
    validateRoutedCopperDrc({
      inputSrj: physicalInput,
      routedSrj: output.simpleRouteJson,
      clearance: 0.1,
      allowBlindAndBuriedVias: false,
    }).valid,
  ).toBe(true)
  expect(input).toEqual(before)
  const bottomInput = structuredClone(input)
  bottomInput.connections[0]!.pointsToConnect[0] = {
    ...bottomInput.connections[0]!.pointsToConnect[0]!,
    layer: "bottom",
  }
  bottomInput.obstacles[0]!.layers = ["bottom"]
  // Without explicit metadata, the board policy still makes this a through via.
  bottomInput.traces![0]!.route[2] = {
    route_type: "via",
    x: 0.3,
    y: 0,
    from_layer: "top",
    to_layer: "inner1",
    via_diameter: 0.3,
    via_hole_diameter: 0.1,
  }
  const bottomSolver = new FanoutSolver(bottomInput, {
    buses: bottomInput.buses,
    sharedBoundary: bottomInput.bounds,
    escapeLayers: ["inner1"],
    allowBlindAndBuriedVias: false,
    allowSameNetMerges: true,
    denseUnrestrictedPlaneRoutingBusIds: ["GND_PLANE"],
  })
  bottomSolver.solve()
  expect(bottomSolver.solved).toBe(true)
  const bottomOutput = bottomSolver.getOutput()
  expect(bottomOutput.validation.valid).toBe(true)
  expect(
    bottomOutput.fanoutTraces.flatMap((trace) =>
      trace.route.filter((point) => point.route_type === "via"),
    ),
  ).toHaveLength(0)
  await expect(
    getSvgFromGraphicsObject(visualizeSimpleRouteJson(output.simpleRouteJson)),
  ).toMatchSvgSnapshot(import.meta.path)
})
