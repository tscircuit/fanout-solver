import { expect, test } from "bun:test"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { FanoutSolver } from "lib/fanout-solver"
import { distancePointToObstacle } from "lib/geometry"
import type { AssignmentAttempt, FanoutSolverOptions } from "lib/types"
import { validateOriginalEndpointConnectivity } from "lib/validate-original-endpoint-connectivity"
import { validateRoutedCopperDrc } from "lib/validate-routed-copper-drc"
import { visualizeSimpleRouteJson } from "lib/visualize-simple-route-json"

test("iCE/Pi H3 plane escapes beside the bottom capacitor pads", async () => {
  const {
    solverParams,
    solverOptions,
  }: {
    solverParams: SimpleRouteJson
    solverOptions: FanoutSolverOptions
  } = await Bun.file(
    new URL("./fixtures/icepi-h3-plane-vias.json", import.meta.url),
  ).json()
  const solver = new FanoutSolver(solverParams, {
    ...solverOptions,
    sharedBoundary: solverParams.bounds,
  })
  solver.solve()

  const attempt = Reflect.get(solver, "bestAttempt") as AssignmentAttempt
  expect(solver.solved).toBe(true)
  expect(
    validateOriginalEndpointConnectivity({
      inputSrj: solverParams,
      routedSrj: solver.getOutput().simpleRouteJson,
    }),
  ).toMatchObject({ valid: true, connectedConnectionCount: 4 })
  expect(
    validateRoutedCopperDrc({
      inputSrj: solverParams,
      routedSrj: attempt.outputSrj,
      clearance: solver.config.clearance,
      allowBlindAndBuriedVias: false,
    }),
  ).toMatchObject({ valid: true, issues: [] })

  for (const trace of attempt.outputSrj.traces ?? []) {
    for (const point of trace.route) {
      if (point.route_type !== "via") continue
      for (const pad of solverParams.obstacles) {
        expect(distancePointToObstacle(point, pad)).toBeGreaterThanOrEqual(
          point.via_hole_diameter! / 2 - 1e-9,
        )
      }
    }
  }

  const graphics = visualizeSimpleRouteJson({
    ...attempt.outputSrj,
    obstacles: solverParams.obstacles,
    connections: [],
  })
  for (const pad of graphics.rects ?? []) {
    pad.fill = "#94b4d540"
    pad.stroke = "#8c9eb8"
  }
  for (const pad of graphics.circles ?? []) {
    if (pad.layer === "z0") pad.fill = "#c34936"
  }
  graphics.texts = solverParams.connections.map((connection) => {
    const pad = connection.pointsToConnect[0]!
    return {
      x: pad.x,
      y: pad.y - 0.19,
      text: connection.name,
      fontSize: 0.12,
      anchorSide: "top_center" as const,
    }
  })
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
})
