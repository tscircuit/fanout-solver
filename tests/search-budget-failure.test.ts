import { expect, test } from "bun:test"
import { createFootprinterBenchmarkProblem } from "../datasets/create-footprinter-benchmark"
import { FanoutSolver } from "../lib"

test("a failed search retains earlier attempts but never returns partial copper", () => {
  const { simpleRouteJson, sharedBoundary } = createFootprinterBenchmarkProblem(
    {
      gridSize: 5,
      layerCount: 2,
      clearance: 0.25,
    },
  )
  const solver = new FanoutSolver(simpleRouteJson, {
    sharedBoundary,
    maxLayerCombinations: 4,
  })
  for (const total of [2, 4]) {
    const slice = solver.advanceSearch({ maxAttempts: 2 })
    expect(slice.stopReason).toBe("maxAttempts")
    expect(slice.attemptsAdded).toBe(2)
    expect(slice.rankedAttempts).toHaveLength(total)
  }
  const report = solver.advanceSearch({ maxSteps: 200 })
  expect(report.stopReason).toBe("failed")
  expect(report.error).toBe(solver.error)
  expect(report.error).toContain("20/25")
  expect(report.rankedAttempts.map((a) => a.routedConnectionCount)).toEqual([
    20, 20, 15, 15,
  ])
  expect(report.rankedAttempts[0]!.failedBusIds.length).toBeGreaterThan(0)
  expect(solver.advanceSearch({ maxAttempts: 1 })).toMatchObject({
    stopReason: "failed",
    stepsTaken: 0,
    error: report.error,
  })
  expect(() => solver.getOutput()).toThrow()
})
