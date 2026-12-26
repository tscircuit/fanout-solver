import { expect, test } from "bun:test"
import { createFootprinterBenchmarkProblem } from "../datasets/create-footprinter-benchmark"
import { FanoutSolver } from "../lib"

test("resuming after an assignment ranks the beam without reordering the output", () => {
  const { simpleRouteJson, sharedBoundary } = createFootprinterBenchmarkProblem(
    {
      gridSize: 4,
      layerCount: 2,
      clearance: 0.2,
    },
  )
  const makeSolver = () =>
    new FanoutSolver(structuredClone(simpleRouteJson), { sharedBoundary })
  const reference = makeSolver()
  reference.solve()

  const solver = makeSolver()
  const first = solver.advanceSearch({ maxAttempts: 1 })
  expect(first.stopReason).toBe("maxAttempts")
  expect(first.attemptsAdded).toBe(1)
  expect(first.rankedAttempts).toHaveLength(1)
  expect(() => solver.getOutput()).toThrow()
  const attempt = first.rankedAttempts[0]!
  attempt.failedBusIds.push("mutated")
  Object.assign(attempt.busLayerAssignments, { extra: "top" })

  const last = solver.advanceSearch({ maxAttempts: 1 })
  expect(last.stopReason).toBe("solved")
  expect(last.attemptsAdded).toBe(1)
  expect(last.stepsTaken + first.stepsTaken).toBe(reference.iterations)
  expect(last.rankedAttempts.map((a) => a.attemptIndex)).toEqual([1, 0])
  expect(last.rankedAttempts[0]!.assignmentIndex).toBe(-1)
  expect(last.rankedAttempts[0]!.coordinatedAdditionalViaCount).toBe(0)
  expect(last.rankedAttempts[0]!.score).toBeLessThan(
    last.rankedAttempts[1]!.score,
  )
  expect(solver.attempts).toEqual(reference.attempts)
  expect(solver.getOutput()).toEqual(reference.getOutput())
  expect(solver.advanceSearch({ maxSteps: 0 })).toMatchObject({
    stopReason: "solved",
    stepsTaken: 0,
    attemptsAdded: 0,
    rankedAttempts: last.rankedAttempts,
  })
})
