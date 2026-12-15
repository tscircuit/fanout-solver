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

// Two ball grids at 0.5 mm pitch on the top layer: an 8x8 one, whose lattice
// spans the board, and a 6x6 one that sits 0.13 mm and 0.07 mm off that
// lattice. Two centre balls of the first go to two centre balls of the
// second. No site of the board-wide lattice fits a via between the balls of
// the second grid, so each of those balls leaves through its own grid's
// lattice first and the board-wide lattice goes on from where that stopped.
test("an inner ball of a second grid leaves through its own lattice", async () => {
  const clearance = 0.09
  const mainBalls = createGrid({
    componentId: "U1",
    count: 8,
    centerX: 0,
    centerY: 0,
  })
  const secondBalls = createGrid({
    componentId: "U2",
    count: 6,
    centerX: 6.13,
    centerY: 0.07,
  })

  const signals: SimpleRouteConnection[] = [
    ["3,3", "2,2"],
    ["4,4", "3,3"],
  ].map(([mainKey, secondKey], index) => {
    const name = `signal-${index}`
    const mainBall = mainBalls.get(mainKey!)!
    const secondBall = secondBalls.get(secondKey!)!
    mainBall.connectedTo.push(name)
    secondBall.connectedTo.push(name)
    return {
      name,
      pointsToConnect: [
        { ...mainBall.center, layer: "top", pcb_port_id: `${name}:main` },
        { ...secondBall.center, layer: "top", pcb_port_id: `${name}:second` },
      ],
    }
  })

  const inputSrj: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaDiameter: 0.28,
    minViaHoleDiameter: 0.15,
    minTraceToPadEdgeClearance: clearance,
    bounds: { minX: -4, maxX: 11, minY: -4, maxY: 4 },
    obstacles: [...mainBalls.values(), ...secondBalls.values()],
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
  // One trace from each grid per signal.
  expect(output.fanoutTraces.map((trace) => trace.pcb_trace_id).sort()).toEqual(
    [
      "escape:signal-0:0",
      "escape:signal-0:1",
      "escape:signal-1:0",
      "escape:signal-1:1",
    ],
  )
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
