import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { FanoutSolver } from "lib/fanout-solver"
import type { FanoutSolverOptions } from "lib/types"
import { validateRoutedCopperDrc } from "lib/validate-routed-copper-drc"

test("DDR3 memory under routed bus lanes gets every plane drop", async () => {
  // Captured plane connections of a DDR3 memory whose supply balls sit under
  // routed bus lanes. Five balls have no free via site beside them, so no
  // layer assignment places every drop. The grid escape plans the drops
  // together and reaches shared vias along the free lanes.
  const { solverParams, solverOptions } = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "./fixtures/memory-plane-drops-under-bus-lanes.json.gz",
          import.meta.url,
        ),
      ),
    ).toString(),
  ) as { solverParams: SimpleRouteJson; solverOptions: FanoutSolverOptions }
  const solver = new FanoutSolver(solverParams, solverOptions)
  solver.solve()

  expect(solver.solved).toBe(true)
  const output = solver.getOutput()
  expect(output.simpleRouteJson.connections).toEqual([])
  expect(output.planeTerminations).toHaveLength(solverParams.connections.length)
  const clearanceIssues = validateRoutedCopperDrc({
    inputSrj: solverParams,
    routedSrj: {
      ...solverParams,
      connections: [],
      traces: output.fanoutTraces,
    },
    clearance: solver.config.clearance,
    allowBlindAndBuriedVias: solver.config.allowBlindAndBuriedVias,
  }).issues
  expect(clearanceIssues).toEqual([])
  // The request carries the whole board's routed bus lanes; the picture
  // shows the memory and 1 mm around it.
  const dropPoints = solverParams.connections.flatMap(
    (connection) => connection.pointsToConnect,
  )
  const minX = Math.min(...dropPoints.map((point) => point.x)) - 1
  const maxX = Math.max(...dropPoints.map((point) => point.x)) + 1
  const minY = Math.min(...dropPoints.map((point) => point.y)) - 1
  const maxY = Math.max(...dropPoints.map((point) => point.y)) + 1
  const graphics = solver.visualize()
  graphics.lines = graphics.lines?.filter((line) =>
    line.points.some(
      (point) =>
        point.x >= minX &&
        point.x <= maxX &&
        point.y >= minY &&
        point.y <= maxY,
    ),
  )
  graphics.rects = graphics.rects?.filter(
    ({ center }) =>
      center.x >= minX &&
      center.x <= maxX &&
      center.y >= minY &&
      center.y <= maxY,
  )
  graphics.circles = graphics.circles?.filter(
    ({ center }) =>
      center.x >= minX &&
      center.x <= maxX &&
      center.y >= minY &&
      center.y <= maxY,
  )
  graphics.points = []
  graphics.texts = [
    {
      x: minX,
      y: maxY + 2.2,
      text: `DDR3 memory under bus lanes: ${solverParams.connections.length} plane drops requested`,
      fontSize: 0.6,
      color: "#0f172a",
      anchorSide: "center_left",
    },
    {
      x: minX,
      y: maxY + 1.2,
      text: `${output.planeTerminations.length} plane drops planned by the grid escape; ${clearanceIssues.length} clearance issues`,
      fontSize: 0.45,
      color: "#475569",
      anchorSide: "center_left",
    },
  ]
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 60_000)
