import { expect, test } from "bun:test"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { FanoutSolver } from "lib/fanout-solver"
import type { FanoutSolverOptions } from "lib/types"
import { visualizeSimpleRouteJson } from "lib/visualize-simple-route-json"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"

test("OrangeCrab ground drops with a bus width above the board default", async () => {
  const fixture = new URL(
    "./fixtures/orangecrab-plane-drops.json.gz",
    import.meta.url,
  )
  const {
    input,
    options,
  }: { input: SimpleRouteJson; options: FanoutSolverOptions } = JSON.parse(
    gunzipSync(readFileSync(fixture)).toString(),
  )
  const solver = new FanoutSolver(input, options)
  solver.solve()

  expect(solver.solved).toBe(true)
  const { fanoutTraces } = solver.getOutput()
  expect(fanoutTraces).toHaveLength(input.connections.length)
  const wires = fanoutTraces
    .flatMap((trace) => trace.route)
    .filter((point) => point.route_type === "wire")
  expect(new Set(wires.map((wire) => wire.width))).toEqual(new Set([0.089]))

  const graphics = visualizeSimpleRouteJson({
    ...input,
    obstacles: input.obstacles.filter((pad) => pad.layers.includes("bottom")),
    traces: fanoutTraces,
  })
  await expect(getSvgFromGraphicsObject(graphics)).toMatchSvgSnapshot(
    import.meta.path,
  )
})
