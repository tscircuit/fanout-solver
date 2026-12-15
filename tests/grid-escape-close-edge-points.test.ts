import { expect, test } from "bun:test"
import type {
  SimpleRouteConnection,
  SimpleRouteJson,
} from "@tscircuit/capacity-autorouter"
import { getSvgFromGraphicsObject } from "graphics-debug"
import type { GridEscapePad } from "lib/grid-escape/grid-escape-types"
import { GridEscapeSolver } from "lib/index"
import { validateRoutedCopperDrc } from "lib/validate-routed-copper-drc"

/** Column and row of a ball, as `column,row`. */
type BallKey = string

/** Layer of the edge point of a signal: top and bottom by turns. */
function getEdgePointLayer(index: number): string {
  if (index % 2) return "bottom"
  return "top"
}

// A 6x6 ball grid at 0.8 mm pitch in a request with no outline. Six inner
// balls go to points on the lower edge of its bounds that are 0.3 mm apart,
// closer than the sites of the lattice, alternating between the top and the
// bottom layer. The stubs from the lattice to those points run off the
// lattice, so each has to clear the other signals by itself, and nothing may
// leave the bounds.
test("stubs to points closer together than the lattice clear each other", async () => {
  const clearance = 0.09
  const pitch = 0.8
  const ballsPerSide = 6
  const signalCount = 6
  const pointSpacing = 0.3
  const halfSide = ((ballsPerSide - 1) / 2) * pitch + 1.137

  const ballByKey = new Map<BallKey, GridEscapePad>()
  for (let column = 0; column < ballsPerSide; column++)
    for (let row = 0; row < ballsPerSide; row++)
      ballByKey.set(`${column},${row}`, {
        type: "rect",
        shape: "circle",
        center: {
          x: (column - (ballsPerSide - 1) / 2) * pitch,
          y: (row - (ballsPerSide - 1) / 2) * pitch,
        },
        width: 0.37,
        height: 0.37,
        layers: ["top"],
        componentId: "U1",
        connectedTo: [],
      })

  const signals: SimpleRouteConnection[] = Array.from(
    { length: signalCount },
    (_, index) => {
      const name = `signal-${index}`
      const ball = ballByKey.get(
        `${1 + (index % 4)},${2 + Math.floor(index / 4)}`,
      )!
      ball.connectedTo.push(name)
      return {
        name,
        pointsToConnect: [
          { ...ball.center, layer: "top", pcb_port_id: `${name}:ball` },
          {
            x: (index - (signalCount - 1) / 2) * pointSpacing + 0.031,
            y: -halfSide,
            layer: getEdgePointLayer(index),
            pointId: `${name}:edge`,
          },
        ],
      }
    },
  )

  const inputSrj: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaDiameter: 0.28,
    minViaHoleDiameter: 0.15,
    minTraceToPadEdgeClearance: clearance,
    bounds: {
      minX: -halfSide,
      maxX: halfSide,
      minY: -halfSide,
      maxY: halfSide,
    },
    obstacles: [...ballByKey.values()],
    connections: signals,
  }
  const solver = new GridEscapeSolver(inputSrj, {
    escapeLayers: ["top", "bottom"],
    buses: [],
  })
  solver.solve()

  expect(solver.failed).toBe(false)
  const output = solver.getOutput()
  expect(output.unplannedKeys).toEqual([])
  // Every connection is complete, so nothing is left for a router.
  expect(output.simpleRouteJson.connections).toEqual([])
  expect(
    validateRoutedCopperDrc({
      inputSrj,
      routedSrj: output.simpleRouteJson,
      clearance,
      allowBlindAndBuriedVias: false,
    }).issues,
  ).toEqual([])
  const pointsOutsideBounds = output.fanoutTraces.flatMap((trace) =>
    trace.route.filter(
      (point) =>
        "x" in point &&
        (Math.abs(point.x) > halfSide + 1e-6 ||
          Math.abs(point.y) > halfSide + 1e-6),
    ),
  )
  expect(pointsOutsideBounds).toEqual([])

  await expect(getSvgFromGraphicsObject(solver.visualize())).toMatchSvgSnapshot(
    import.meta.path,
  )
})
