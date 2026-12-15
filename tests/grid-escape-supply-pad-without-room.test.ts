import { expect, test } from "bun:test"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { GridEscapeSolver } from "lib/index"

// One ground pad on a board whose bottom layer is covered by copper of
// another net, so no through via fits anywhere, and whose net has no via to
// join either. Nothing downstream could serve the pad, so the solve fails
// instead of returning an escape that leaves it out.
test("fails when a supply pad has no room for a via and no via to join", () => {
  const inputSrj: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaDiameter: 0.3,
    minViaHoleDiameter: 0.15,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -3, maxX: 3, minY: -3, maxY: 3 },
    obstacles: [
      {
        type: "rect",
        center: { x: 0, y: 0 },
        width: 0.4,
        height: 0.4,
        layers: ["top"],
        componentId: "C1",
        connectedTo: ["ground"],
      },
      {
        type: "rect",
        center: { x: 0, y: 0 },
        width: 8,
        height: 8,
        layers: ["bottom"],
        connectedTo: ["power"],
      },
    ],
    connections: [
      {
        name: "ground",
        pointsToConnect: [{ x: 0, y: 0, layer: "top" }],
      },
    ],
  }
  const solver = new GridEscapeSolver(inputSrj, {
    escapeLayers: ["top", "bottom"],
    buses: [
      {
        connectionNames: ["ground"],
        termination: { type: "plane", layer: "inner1" },
      },
    ],
  })
  solver.solve()

  expect(solver.failed).toBe(true)
  expect(solver.error).toMatchInlineSnapshot(
    `"GridEscapeSolver: 1 supply pad(s) have no room for a via and no via of their net to join"`,
  )
})
