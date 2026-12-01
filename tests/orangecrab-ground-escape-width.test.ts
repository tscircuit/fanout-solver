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

  expect(solver.failed).toBe(true)
  expect(solver.error).toContain("does not encode its declared route segments")
  const graphics = visualizeSimpleRouteJson(input)
  await expect(getSvgFromGraphicsObject(graphics)).toMatchSvgSnapshot(
    import.meta.path,
  )
})
