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

/** A square ball grid at 0.5 mm pitch on the top layer, by ball key. */
function createGrid(params: {
  componentId: string
  count: number
  centerX: number
  centerY: number
}): Map<BallKey, GridEscapePad> {
  const pitch = 0.5
  const ballByKey = new Map<BallKey, GridEscapePad>()
  for (let column = 0; column < params.count; column++)
    for (let row = 0; row < params.count; row++)
      ballByKey.set(`${column},${row}`, {
        type: "rect",
        shape: "circle",
        center: {
          x: params.centerX + (column - (params.count - 1) / 2) * pitch,
          y: params.centerY + (row - (params.count - 1) / 2) * pitch,
        },
        width: 0.23,
        height: 0.23,
        layers: ["top"],
        componentId: params.componentId,
        connectedTo: [],
      })
  return ballByKey
}

// Three ball grids on the top layer: a 6x6 one, whose lattice spans the
// board, and two 4x4 ones with a lattice of their own. A centre ball of one
// small grid goes to a centre ball of the other. Each small grid takes its
// ball to the edge of its field, the second from where the first one's plan
// stopped, and the board-wide lattice joins the two ends.
test("plans a signal between two smaller ball grids from both ends", async () => {
  const clearance = 0.09
  const mainBalls = createGrid({
    componentId: "U1",
    count: 6,
    centerX: 0,
    centerY: 0,
  })
  const leftBalls = createGrid({
    componentId: "U2",
    count: 4,
    centerX: 5,
    centerY: -2,
  })
  const rightBalls = createGrid({
    componentId: "U3",
    count: 4,
    centerX: 9,
    centerY: 2,
  })

  const leftBall = leftBalls.get("1,1")!
  const rightBall = rightBalls.get("2,2")!
  leftBall.connectedTo.push("signal")
  rightBall.connectedTo.push("signal")
  const signal: SimpleRouteConnection = {
    name: "signal",
    pointsToConnect: [
      { ...leftBall.center, layer: "top", pcb_port_id: "signal:left" },
      { ...rightBall.center, layer: "top", pcb_port_id: "signal:right" },
    ],
  }
  const groundBall = mainBalls.get("2,2")!
  groundBall.connectedTo.push("ground-0", "ground")
  const ground: SimpleRouteConnection = {
    name: "ground-0",
    pointsToConnect: [
      { ...groundBall.center, layer: "top", pcb_port_id: "ground-0:ball" },
    ],
  }

  const inputSrj: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaDiameter: 0.28,
    minViaHoleDiameter: 0.15,
    minTraceToPadEdgeClearance: clearance,
    bounds: { minX: -3, maxX: 12, minY: -5, maxY: 5 },
    obstacles: [
      ...mainBalls.values(),
      ...leftBalls.values(),
      ...rightBalls.values(),
    ],
    connections: [signal, ground],
  }
  const solver = new GridEscapeSolver(inputSrj, {
    escapeLayers: ["top", "bottom"],
    buses: [
      {
        connectionNames: [ground.name],
        termination: { type: "plane", layer: "inner1" },
      },
    ],
  })
  solver.solve()

  expect(solver.failed).toBe(false)
  const output = solver.getOutput()
  expect(output.unplannedKeys).toEqual([])
  const signalTraces = output.fanoutTraces.filter(
    (trace) => trace.connection_name === "signal",
  )
  expect(signalTraces.map((trace) => trace.pcb_trace_id)).toEqual([
    "escape:signal:0",
    "escape:signal:1",
    "escape:signal:2",
  ])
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

  await expect(getSvgFromGraphicsObject(solver.visualize())).toMatchSvgSnapshot(
    import.meta.path,
  )
})
