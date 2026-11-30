import { expect, test } from "bun:test"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { FanoutSolver } from "lib/fanout-solver"
import type { FanoutSolverOptions } from "lib/types"
import { visualizeSimpleRouteJson } from "lib/visualize-simple-route-json"

test("iCE/Pi eMMC C4 plane escape beside a vacant ball site", async () => {
  const {
    solverParams,
    solverOptions,
  }: {
    solverParams: SimpleRouteJson
    solverOptions: FanoutSolverOptions
  } = await Bun.file(
    new URL("./fixtures/icepi-emmc-plane-site.json", import.meta.url),
  ).json()
  const solver = new FanoutSolver(solverParams, {
    ...solverOptions,
    sharedBoundary: solverParams.bounds,
  })
  solver.solve()
  expect(solver.failed).toBe(true)

  const graphics = visualizeSimpleRouteJson({
    ...solverParams,
    connections: [],
    traces: solver.solved ? solver.getOutput().simpleRouteJson.traces : [],
  })
  for (const pad of graphics.rects ?? []) {
    pad.fill = "#94b4d540"
    pad.stroke = "#8c9eb8"
  }
  for (const pad of graphics.circles ?? []) {
    if (pad.layer === "z0") pad.fill = "#c34936"
  }
  const source = solverParams.connections[0]!.pointsToConnect[0]!
  graphics.texts = [
    {
      x: source.x,
      y: source.y - 0.18,
      text: "C4",
      fontSize: 0.12,
      anchorSide: "top_center",
    },
  ]
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
})
