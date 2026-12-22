import { expect, test } from "bun:test"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { FanoutSolver } from "lib/fanout-solver"
import type { AssignmentAttempt, FanoutSolverOptions } from "lib/types"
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

  const attempt = Reflect.get(solver, "bestAttempt") as AssignmentAttempt
  const fanoutTraces = attempt.plans.map((plan) => plan.trace)
  expect(fanoutTraces).toHaveLength(4)

  const graphics = visualizeSimpleRouteJson({
    ...input,
    obstacles: input.obstacles.filter((pad) => pad.layers.includes("bottom")),
    traces: fanoutTraces,
  })
  await expect(getSvgFromGraphicsObject(graphics)).toMatchSvgSnapshot(
    import.meta.path,
  )
})
