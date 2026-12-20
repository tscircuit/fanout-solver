import { expect, test } from "bun:test"
import type {
  Obstacle,
  SimpleRouteConnection,
  SimpleRouteJson,
} from "@tscircuit/capacity-autorouter"
import { getSvgFromGraphicsObject } from "graphics-debug"
import type { GridEscapePad } from "lib/grid-escape/grid-escape-types"
import { GridEscapeSolver } from "lib/index"
import { validateRoutedCopperDrc } from "lib/validate-routed-copper-drc"

const PITCH_MM = 0.8
const BALL_DIAMETER_MM = 0.4
const VIA_DIAMETER_MM = 0.3
const CLEARANCE_MM = 0.1
const GRID_SIZE = 6
const GROUND_BALL_INDEXES = [14, 15, 20, 21]

// A 6x6 ball grid at 0.8 mm pitch whose four centre balls drop to a ground
// plane. A ground capacitor sits under them on the bottom layer, with its
// ground pad on the via site the four balls share. The board does not allow
// via in pad, so no via may land on that pad although it is the same net.
test("places no via on a pad of its own net when via in pad is off", async () => {
  const balls: GridEscapePad[] = Array.from(
    { length: GRID_SIZE * GRID_SIZE },
    (_, index): GridEscapePad => ({
      type: "rect",
      shape: "circle",
      center: {
        x: ((index % GRID_SIZE) - 2.5) * PITCH_MM,
        y: (Math.floor(index / GRID_SIZE) - 2.5) * PITCH_MM,
      },
      width: BALL_DIAMETER_MM,
      height: BALL_DIAMETER_MM,
      layers: ["top"],
      componentId: "U1",
      connectedTo: [],
    }),
  )
  const grounds: SimpleRouteConnection[] = GROUND_BALL_INDEXES.map(
    (ballIndex, index) => {
      const name = `ground-${index}`
      const ball = balls[ballIndex]!
      ball.connectedTo.push(name, "ground")
      return {
        name,
        pointsToConnect: [
          { ...ball.center, layer: "top", pcb_port_id: `${name}:ball` },
        ],
      }
    },
  )
  const capacitorPads: Obstacle[] = [
    {
      type: "rect",
      center: { x: 0, y: 0 },
      width: 0.6,
      height: 0.6,
      layers: ["bottom"],
      componentId: "C1",
      connectedTo: ["ground"],
    },
    {
      type: "rect",
      center: { x: 0, y: -1.2 },
      width: 0.6,
      height: 0.6,
      layers: ["bottom"],
      componentId: "C1",
      connectedTo: ["power"],
    },
  ]

  const inputSrj: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaDiameter: VIA_DIAMETER_MM,
    minViaHoleDiameter: 0.15,
    minTraceToPadEdgeClearance: CLEARANCE_MM,
    bounds: { minX: -4, maxX: 4, minY: -4, maxY: 4 },
    obstacles: [...balls, ...capacitorPads],
    connections: grounds,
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
  expect(output.simpleRouteJson.connections).toEqual([])
  const vias = output.fanoutTraces.flatMap((trace) =>
    trace.route.filter((point) => point.route_type === "via"),
  )
  expect(vias.length).toBeGreaterThan(0)
  const viasOnPads = vias.filter((via) =>
    inputSrj.obstacles.some(
      (pad) =>
        Math.hypot(
          Math.max(Math.abs(via.x - pad.center.x) - pad.width / 2, 0),
          Math.max(Math.abs(via.y - pad.center.y) - pad.height / 2, 0),
        ) <
        VIA_DIAMETER_MM / 2 - 1e-6,
    ),
  )
  expect(viasOnPads).toEqual([])
  expect(
    validateRoutedCopperDrc({
      inputSrj,
      routedSrj: output.simpleRouteJson,
      clearance: CLEARANCE_MM,
      allowBlindAndBuriedVias: false,
    }).issues,
  ).toEqual([])

  await expect(getSvgFromGraphicsObject(solver.visualize())).toMatchSvgSnapshot(
    import.meta.path,
  )
})
