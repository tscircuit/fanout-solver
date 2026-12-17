import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { FanoutSolver } from "lib/fanout-solver"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"

test("plane escapes keep their copper inside the board outline", async () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.15,
    ...{ minBoardEdgeClearance: 0.2 },
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -1.5, maxX: 1.5, minY: -1.5, maxY: 1.5 },
    outline: [
      { x: -1.5, y: -1.5 },
      { x: 1.5, y: -1.5 },
      { x: 1.5, y: 1.5 },
      { x: -1.5, y: 1.5 },
    ],
    connections: [
      { name: "power", pointsToConnect: [{ x: 0, y: -0.5, layer: "top" }] },
    ],
    obstacles: [
      {
        componentId: "U1",
        type: "rect",
        center: { x: 0, y: -0.5 },
        width: 1,
        height: 0.8,
        layers: ["top"],
        connectedTo: ["power"],
      },
    ],
  }
  const before = structuredClone(input)
  const solver = new FanoutSolver(input, {
    buses: [
      {
        busId: "plane",
        connectionNames: ["power"],
        direction: "down",
        termination: { type: "plane", layer: "inner1" },
      },
    ],
    sharedBoundary: { minX: -3, maxX: 3, minY: -3, maxY: 3 },
    escapeLayers: ["inner1"],
    allowBlindAndBuriedVias: false,
  })
  solver.solve()
  expect(solver.solved).toBe(true)
  const output = solver.getOutput()
  expect(output.validation.valid).toBe(true)
  expect(input).toEqual(before)
  const vias = output.fanoutTraces.flatMap((t) =>
    t.route.filter((p) => p.route_type === "via"),
  )
  expect(vias.length).toBeGreaterThan(0)
  for (const via of vias) {
    expect(Math.abs(via.x)).toBeLessThanOrEqual(1.15 + 1e-9)
    expect(Math.abs(via.y)).toBeLessThanOrEqual(1.15 + 1e-9)
  }
  const graphics = solver.visualize()
  graphics.lines = [
    ...(graphics.lines ?? []),
    {
      points: [...input.outline!, input.outline![0]],
      strokeColor: "#777",
      strokeWidth: 0.04,
    },
  ]
  await expect(getSvgFromGraphicsObject(graphics)).toMatchSvgSnapshot(
    import.meta.path,
  )
})
