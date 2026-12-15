import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { FanoutSolver } from "lib/fanout-solver"
import { visualizeSimpleRouteJson } from "lib/visualize-simple-route-json"
import { createIcepiSinglePlaneDrop } from "./fixtures/icepi-single-plane-drop"

test("the iCE/Pi U22 fanout declares whether its via still needs drilling", async () => {
  const { routeParams, solverOptions } = createIcepiSinglePlaneDrop()
  const solver = new FanoutSolver(routeParams.srj, solverOptions)
  solver.solve()
  expect(solver.solved).toBe(true)

  const output = solver.getOutputSimpleRouteJson()
  const newObstacles = output.obstacles.slice(routeParams.srj.obstacles.length)
  expect(newObstacles).toHaveLength(1)
  const [via] = newObstacles
  const requiresDrill =
    "representsFutureVia" in via && via.representsFutureVia === true
  expect(requiresDrill).toBe(false)

  const nearbyPads = routeParams.bus.componentObstacles.filter(
    (pad) =>
      Math.hypot(pad.center.x - via.center.x, pad.center.y - via.center.y) <
      1.5,
  )
  const { x, y } = via.center
  const graphics = visualizeSimpleRouteJson({
    ...output,
    bounds: { minX: x - 1.9, maxX: x + 1.9, minY: y - 1.6, maxY: y + 1.6 },
    connections: [],
    obstacles: nearbyPads,
    traces: solver.getOutput().fanoutTraces,
  })
  if (requiresDrill && routeParams.viaHoleDiameter) {
    graphics.circles?.push({
      center: via.center,
      radius: routeParams.viaHoleDiameter / 2,
      fill: "white",
      stroke: "none",
    })
  }
  graphics.texts = [
    {
      x,
      y: y + 1.8,
      text: requiresDrill
        ? "U22 fanout requests a drill"
        : "U22 fanout reports an existing plated hole",
      fontSize: 0.13,
      anchorSide: "center",
    },
  ]
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
})
