import { expect, test } from "bun:test"
import { isPointInsidePolygon } from "@tscircuit/math-utils"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { FanoutSolver } from "lib/fanout-solver"
import type { FanoutSolverOptions, Point2D } from "lib/types"
import { visualizeSimpleRouteJson } from "lib/visualize-simple-route-json"

test("iCE/Pi U1 ball U11 and its bounded 1.5 V pour on inner2", async () => {
  const {
    simpleRouteJson,
    options,
  }: {
    simpleRouteJson: SimpleRouteJson
    options: FanoutSolverOptions & {
      buses: [{ termination: { outlines: [Point2D[]] } }]
    }
  } = await Bun.file(
    new URL("./fixtures/icepi-bounded-plane.json", import.meta.url),
  ).json()
  const solver = new FanoutSolver(simpleRouteJson, {
    ...options,
    sharedBoundary: simpleRouteJson.bounds,
  })
  solver.solve()
  expect(solver.solved).toBe(true)

  const { fanoutTraces, planeTerminations } = solver.getOutput()
  const [outline] = options.buses[0].termination.outlines
  expect(planeTerminations).toHaveLength(1)
  expect(isPointInsidePolygon(planeTerminations[0]!.via!.center, outline)).toBe(
    true,
  )

  const graphics = visualizeSimpleRouteJson({
    ...simpleRouteJson,
    traces: fanoutTraces,
  })
  graphics.polygons = [
    {
      points: outline,
      fill: "rgba(22,163,74,0.16)",
      stroke: "#15803d",
      strokeWidth: 0.018,
    },
  ]
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
})
