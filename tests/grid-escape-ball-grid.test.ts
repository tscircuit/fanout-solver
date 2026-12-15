import { expect, test } from "bun:test"
import type {
  Obstacle,
  SimpleRouteConnection,
  SimpleRouteJson,
} from "@tscircuit/capacity-autorouter"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { GridEscapeSolver } from "lib/index"
import { validateRoutedCopperDrc } from "lib/validate-routed-copper-drc"

// A 6x6 ball grid at 0.5 mm pitch on the top layer. Its four centre balls go
// to a row of pads beside the package: down a via between the balls, out on
// the bottom layer and back up beside their pad. Two balls drop to a ground
// plane on inner1, and one ball belongs to a net of a later request, whose
// other pad is beside the row, so a via site stays free for it.
test("escapes a fine-pitch ball grid through vias between its balls", async () => {
  const pitch = 0.5
  const ballDiameter = 0.23
  const clearance = 0.09
  const ballAt = (column: number, row: number) => ({
    x: (column - 2.5) * pitch,
    y: (row - 2.5) * pitch,
  })
  const balls: Obstacle[] = []
  const ballByKey = new Map<string, Obstacle>()
  for (let column = 0; column < 6; column++)
    for (let row = 0; row < 6; row++) {
      const ball = {
        type: "rect" as const,
        shape: "circle" as const,
        center: ballAt(column, row),
        width: ballDiameter,
        height: ballDiameter,
        layers: ["top"],
        componentId: "U1",
        connectedTo: [] as string[],
      }
      balls.push(ball)
      ballByKey.set(`${column},${row}`, ball)
    }
  const headerPads: Obstacle[] = [-0.9, -0.3, 0.3, 0.9].map((y, index) => ({
    type: "rect" as const,
    center: { x: 3.5, y },
    width: 0.4,
    height: 0.3,
    layers: ["top"],
    componentId: "J1",
    connectedTo: [`signal-${index}`],
  }))

  const signalBalls = ["2,2", "3,2", "2,3", "3,3"]
  const signals: SimpleRouteConnection[] = signalBalls.map((key, index) => {
    const name = `signal-${index}`
    const ball = ballByKey.get(key)!
    ball.connectedTo.push(name)
    return {
      name,
      pointsToConnect: [
        { ...ball.center, layer: "top", pcb_port_id: `${name}:ball` },
        {
          ...headerPads[index]!.center,
          layer: "top",
          pcb_port_id: `${name}:pad`,
        },
      ],
    }
  })
  const groundBalls = ["1,4", "4,1"]
  const grounds: SimpleRouteConnection[] = groundBalls.map((key, index) => {
    const name = `ground-${index}`
    const ball = ballByKey.get(key)!
    ball.connectedTo.push(name, "ground")
    return {
      name,
      pointsToConnect: [
        { ...ball.center, layer: "top", pcb_port_id: `${name}:ball` },
      ],
    }
  })
  ballByKey.get("4,4")!.connectedTo.push("later")
  const laterPad: Obstacle = {
    type: "rect",
    center: { x: 3.5, y: 1.5 },
    width: 0.4,
    height: 0.3,
    layers: ["top"],
    componentId: "J1",
    connectedTo: ["later"],
  }

  const inputSrj: SimpleRouteJson = {
    layerCount: 4,
    // Too wide for the channel between two rows of balls on the top layer.
    minTraceWidth: 0.1,
    minViaDiameter: 0.28,
    minViaHoleDiameter: 0.15,
    minTraceToPadEdgeClearance: clearance,
    bounds: { minX: -3, maxX: 4.5, minY: -3, maxY: 3 },
    obstacles: [...balls, ...headerPads, laterPad],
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
  const groundVias = output.fanoutTraces
    .filter((trace) => trace.connection_name.startsWith("ground-"))
    .map((trace) => trace.route.filter((point) => point.route_type === "via"))
  expect(groundVias.map((vias) => vias.length)).toEqual([1, 1])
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
