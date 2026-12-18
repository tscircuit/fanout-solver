import { expect, test } from "bun:test"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { FanoutSolver } from "lib/fanout-solver"
import { getPlaneSourceEscapePaths } from "lib/route-bus/get-plane-source-escape-paths"
import { visualizeSimpleRouteJson } from "lib/visualize-simple-route-json"

test("unequal pad pitch retains only straight or 45 degree plane approaches", async () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.06,
    bounds: { minX: -1, maxX: 2, minY: -1, maxY: 2 },
    connections: [
      {
        name: "GND",
        pointsToConnect: [{ x: 0, y: 0, layer: "top", pointId: "GND" }],
      },
    ],
    obstacles: [
      { x: 0, y: 0 },
      { x: 0.4, y: 0 },
      { x: 0, y: 0.8 },
      { x: 0.4, y: 0.8 },
    ].map((center, index) => ({
      type: "rect" as const,
      center,
      width: 0.18,
      height: 0.3,
      componentId: "U1",
      layers: ["top"],
      connectedTo: index === 0 ? ["GND"] : [],
    })),
  }
  const buses = [
    {
      busId: "GROUND",
      sourceComponentId: "U1",
      direction: "right" as const,
      connectionNames: ["GND"],
      termination: { type: "plane" as const, layer: "inner1" },
    },
  ]
  const solver = new FanoutSolver(input, {
    buses,
    sharedBoundary: input.bounds,
    escapeLayers: ["inner1"],
    traceWidth: 0.06,
    viaDiameter: 0.2,
    viaHoleDiameter: 0.1,
    clearance: 0.06,
    allowBlindAndBuriedVias: false,
  })
  const bus = solver.preparedBuses[0]!
  const before = structuredClone(input)
  const paths = getPlaneSourceEscapePaths(
    { preparedConnection: bus.connections[0]!, viaHandedness: 1 },
    {
      srj: input,
      bus,
      targetLayer: "inner1",
      acceptedPlans: [],
      layerNames: ["top", "inner1", "inner2", "bottom"],
      traceWidth: 0.06,
      viaDiameter: 0.2,
      viaHoleDiameter: 0.1,
      clearance: 0.06,
      compactBusTracks: true,
    },
  )
  expect(paths.length).toBeGreaterThan(2)
  expect(
    paths.every((path) =>
      path.slice(1).every((point, index) => {
        const previous = path[index]!
        const heading =
          Math.atan2(point.y - previous.y, point.x - previous.x) / (Math.PI / 4)
        return Math.abs(heading - Math.round(heading)) < 1e-7
      }),
    ),
  ).toBe(true)
  solver.solve()
  expect(solver.solved).toBe(true)
  const output = solver.getOutput()
  expect(output.validation.valid).toBe(true)
  expect(output.planeTerminations).toHaveLength(1)
  expect(input).toEqual(before)
  await expect(
    getSvgFromGraphicsObject(visualizeSimpleRouteJson(output.simpleRouteJson)),
  ).toMatchSvgSnapshot(import.meta.path)
})
