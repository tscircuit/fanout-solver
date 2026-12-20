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

/** A square ball grid on the top layer, centred on y = 0, by ball key. */
function createGrid(params: {
  componentId: string
  count: number
  pitch: number
  centerX: number
  ballDiameter: number
}): Map<BallKey, GridEscapePad> {
  const ballByKey = new Map<BallKey, GridEscapePad>()
  for (let column = 0; column < params.count; column++)
    for (let row = 0; row < params.count; row++)
      ballByKey.set(`${column},${row}`, {
        type: "rect",
        shape: "circle",
        center: {
          x: params.centerX + (column - (params.count - 1) / 2) * params.pitch,
          y: (row - (params.count - 1) / 2) * params.pitch,
        },
        width: params.ballDiameter,
        height: params.ballDiameter,
        layers: ["top"],
        componentId: params.componentId,
        connectedTo: [],
      })
  return ballByKey
}

// Two ball grids on the top layer: a 6x6 one at 0.5 mm pitch and a 4x4 one at
// 0.8 mm pitch beside it. Two centre balls of the first go to two balls of
// the second, and each grid has a ball on a ground plane on inner1. A signal
// with a ball on both grids is planned once, on the larger grid's lattice,
// which reaches the ball of the other grid.
test("plans a signal between two ball grids once", async () => {
  const clearance = 0.09
  const fineBalls = createGrid({
    componentId: "U1",
    count: 6,
    pitch: 0.5,
    centerX: 0,
    ballDiameter: 0.23,
  })
  const wideBalls = createGrid({
    componentId: "U2",
    count: 4,
    pitch: 0.8,
    centerX: 5,
    ballDiameter: 0.4,
  })

  const signals: SimpleRouteConnection[] = [
    ["3,2", "0,1"],
    ["3,3", "0,2"],
  ].map(([fineKey, wideKey], index) => {
    const name = `signal-${index}`
    const fineBall = fineBalls.get(fineKey!)!
    const wideBall = wideBalls.get(wideKey!)!
    fineBall.connectedTo.push(name)
    wideBall.connectedTo.push(name)
    return {
      name,
      pointsToConnect: [
        { ...fineBall.center, layer: "top", pcb_port_id: `${name}:fine` },
        { ...wideBall.center, layer: "top", pcb_port_id: `${name}:wide` },
      ],
    }
  })
  const grounds: SimpleRouteConnection[] = [
    fineBalls.get("1,4")!,
    wideBalls.get("2,2")!,
  ].map((ball, index) => {
    const name = `ground-${index}`
    ball.connectedTo.push(name, "ground")
    return {
      name,
      pointsToConnect: [
        { ...ball.center, layer: "top", pcb_port_id: `${name}:ball` },
      ],
    }
  })

  const inputSrj: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaDiameter: 0.28,
    minViaHoleDiameter: 0.15,
    minTraceToPadEdgeClearance: clearance,
    bounds: { minX: -3, maxX: 8, minY: -3, maxY: 3 },
    obstacles: [...fineBalls.values(), ...wideBalls.values()],
    connections: [...signals, ...grounds],
  }
  const solver = new GridEscapeSolver(inputSrj, {
    escapeLayers: ["top", "bottom"],
    buses: [
      {
        connectionNames: grounds.map((ground) => ground.name),
        termination: { type: "plane", layer: "inner1" },
      },
    ],
  })
  solver.solve()

  expect(solver.failed).toBe(false)
  const output = solver.getOutput()
  expect(output.unplannedKeys).toEqual([])
  expect(output.walledSupplyKeys).toEqual([])
  expect(output.closedWaitingPadKeys).toEqual([])
  // Every connection is complete, so nothing is left for a router.
  expect(output.simpleRouteJson.connections).toEqual([])
  const traceIds = output.fanoutTraces.map((trace) => trace.pcb_trace_id)
  expect(new Set(traceIds).size).toBe(traceIds.length)
  const signalTraceCounts = signals.map(
    (signal) =>
      output.fanoutTraces.filter(
        (trace) => trace.connection_name === signal.name,
      ).length,
  )
  expect(signalTraceCounts).toEqual([1, 1])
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
