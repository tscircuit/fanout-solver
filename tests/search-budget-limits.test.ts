import { expect, spyOn, test } from "bun:test"
import { createFootprinterBenchmarkProblem } from "../datasets/create-footprinter-benchmark"
import { FanoutSolver } from "../lib"

test("validates limits before any work and checks the clock between steps", () => {
  const { simpleRouteJson, sharedBoundary } = createFootprinterBenchmarkProblem(
    { gridSize: 4 },
  )
  const solver = new FanoutSolver(simpleRouteJson, { sharedBoundary })
  for (const budget of [
    {},
    { maxSteps: -1 },
    { maxAttempts: 0.5 },
    { maxTimeMs: Number.NaN },
    { maxSteps: Number.MAX_SAFE_INTEGER + 1 },
    { maxTimeMs: Infinity },
    { maxTimeMs: -1 },
  ]) {
    expect(() => solver.advanceSearch(budget)).toThrow()
  }
  for (const limit of ["maxSteps", "maxAttempts", "maxTimeMs"] as const) {
    expect(solver.advanceSearch({ [limit]: 0 }).stopReason).toBe(limit)
  }
  expect(solver.iterations).toBe(0)
  const clock = spyOn(performance, "now").mockImplementation(
    () => 100 + solver.iterations,
  )
  try {
    expect(solver.advanceSearch({ maxTimeMs: 1.5, maxSteps: 3 })).toMatchObject(
      {
        stopReason: "maxTimeMs",
        stepsTaken: 2,
      },
    )
    expect(solver.advanceSearch({ maxTimeMs: 1.5 })).toMatchObject({
      stopReason: "maxTimeMs",
      stepsTaken: 2,
      totalSteps: 4,
    })
  } finally {
    clock.mockRestore()
  }
})
