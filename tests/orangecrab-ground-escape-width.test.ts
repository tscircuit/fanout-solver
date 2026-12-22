import { expect, test } from "bun:test"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { FanoutSolver } from "lib/fanout-solver"
import type { FanoutSolverOptions } from "lib/types"
import { visualizeSimpleRouteJson } from "lib/visualize-simple-route-json"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"

test("OrangeCrab ground fanout with a source escape wider than the board default", async () => {
  const { input, options } = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "./fixtures/orangecrab-ground-escape-width.json.gz",
          import.meta.url,
        ),
      ),
    ).toString(),
  ) as { input: SimpleRouteJson; options: FanoutSolverOptions }

  const solver = new FanoutSolver(input, options)
  solver.solve()

  expect(solver.solved).toBe(true)
  const { fanoutTraces } = solver.getOutput()
  expect(fanoutTraces).toHaveLength(input.connections.length)
  for (const trace of fanoutTraces) {
    const widths = trace.route.flatMap((point) =>
      point.route_type === "wire" ? [point.width] : [],
    )
    expect(new Set(widths)).toEqual(new Set([0.089]))
  }

  const graphics = visualizeSimpleRouteJson({ ...input, traces: fanoutTraces })
  await expect(getSvgFromGraphicsObject(graphics)).toMatchSvgSnapshot(
    import.meta.path,
  )
})
