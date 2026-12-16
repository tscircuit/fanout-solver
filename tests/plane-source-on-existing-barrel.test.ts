import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import type { FanoutBusSpec } from "lib/types"
import { FanoutSolver } from "lib/fanout-solver"
import { validateRoutedCopperDrc } from "lib/validate-routed-copper-drc"
import { validateOriginalEndpointConnectivity } from "lib/validate-original-endpoint-connectivity"
import { visualizeSimpleRouteJson } from "lib/visualize-simple-route-json"

test("a source pad centered on an existing plane barrel needs no new escape", async () => {
  const input: SimpleRouteJson & { buses: FanoutBusSpec[] } = {
    layerCount: 4,
    ...{ allowViaInPad: true },
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -1, maxX: 2, minY: -1, maxY: 1 },
    connections: [
      {
        name: "GND_NEW",
        netConnectionName: "GND",
        pointsToConnect: [{ x: 0.3, y: 0, layer: "top", pointId: "new-pad" }],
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
        center: { x: 0.3, y: 0 },
        width: 0.4,
        height: 0.4,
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
  const drc = validateRoutedCopperDrc({
    inputSrj: physicalInput,
    routedSrj: output.simpleRouteJson,
    clearance: 0.1,
    allowBlindAndBuriedVias: false,
  })
  expect(drc.valid).toBe(true)
  expect(input).toEqual(before)
  await expect(
    getSvgFromGraphicsObject(visualizeSimpleRouteJson(output.simpleRouteJson)),
  ).toMatchSvgSnapshot(import.meta.path)
})
