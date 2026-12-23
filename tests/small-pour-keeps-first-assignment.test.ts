import { expect, test } from "bun:test"
import type { Obstacle, SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { FanoutSolver } from "lib/fanout-solver"

test("a plane via moves onto a small pour without another layer assignment", (): void => {
  const signalNames = ["S1", "S2", "S3", "S4"]
  const pads = ["GND", ...signalNames].map(
    (name, index): Obstacle => ({
      type: "rect",
      componentId: "U1",
      layers: ["top"],
      center: { x: 0, y: index },
      width: 1,
      height: 0.6,
      connectedTo: [name, `U1.${index}`],
    }),
  )
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.4,
    minViaHoleDiameter: 0.2,
    minTraceToPadEdgeClearance: 0.1,
    minViaEdgeToPadEdgeClearance: 0.1,
    bounds: { minX: -9, maxX: 9, minY: -9, maxY: 9 },
    connections: pads.map(({ center, connectedTo }) => ({
      name: connectedTo[0]!,
      pointsToConnect: [
        { ...center, layer: "top", pointId: connectedTo[1]! },
        ...(connectedTo[0] === "GND"
          ? []
          : [{ x: 8, y: center.y, layer: "top", pointId: `J1.${center.y}` }]),
      ],
    })),
    obstacles: [
      ...pads,
      {
        type: "rect",
        isCopperPour: true,
        layers: ["inner1"],
        center: { x: -1.2, y: 0 },
        width: 1,
        height: 0.5,
        connectedTo: ["GND"],
      },
    ],
  }
  const solver = new FanoutSolver(input, {
    buses: [
      {
        busId: "ground",
        connectionNames: ["GND"],
        direction: "left",
        termination: { type: "plane", layer: "inner1" },
      },
      ...signalNames.map((name) => ({
        busId: name,
        connectionNames: [name],
        direction: "right" as const,
      })),
    ],
    sharedBoundary: { minX: -5, maxX: 5, minY: -5, maxY: 5 },
    allowBlindAndBuriedVias: false,
  })
  solver.solve()

  expect(solver.error).toBeNull()
  expect(solver.attempts).toHaveLength(1)
})
