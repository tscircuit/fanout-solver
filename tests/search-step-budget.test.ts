import { expect, test } from "bun:test"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { FanoutSolver } from "../lib/fanout-solver"
import type { FanoutSolverOptions } from "../lib/types"
import capturedFixture from "./fixtures/am62l-lpddr4-three-bus-through-all.json"

const fixture = capturedFixture as unknown as {
  inputSrj: SimpleRouteJson
  options: FanoutSolverOptions
}

test("a step budget can pause inside the first dense assignment", () => {
  const makeSolver = () =>
    new FanoutSolver(
      structuredClone(fixture.inputSrj),
      structuredClone(fixture.options),
    )
  const reference = makeSolver()
  while (
    reference.iterations < 200 &&
    Number(reference.stats.searchBatch ?? 0) < 3
  ) {
    reference.step()
  }
  expect(reference.stats.phase).toBe("route-boundary-bus-connection")

  const solver = makeSolver()
  solver.step()
  const remaining = reference.iterations - 1
  const report = solver.advanceSearch({ maxSteps: remaining, maxAttempts: 1 })
  expect(report).toMatchObject({
    stopReason: "maxSteps",
    stepsTaken: remaining,
    totalSteps: reference.iterations,
    attemptsAdded: 0,
    rankedAttempts: [],
    phase: reference.stats.phase,
    boundarySearch: {
      bus: reference.stats.bus,
      connection: reference.stats.connection,
      searchBatch: reference.stats.searchBatch,
      expandedStates: reference.stats.expandedStates,
    },
  })
  expect(report.activeSolvers.at(-1)).toBe("BoundaryBusRoutingSolver")
  expect(solver.failed || solver.solved).toBe(false)
  expect(() => solver.getOutput()).toThrow()

  reference.step()
  const next = solver.advanceSearch({ maxSteps: 1 })
  expect(next.totalSteps).toBe(reference.iterations)
  expect(solver.stats.expandedStates).toBe(reference.stats.expandedStates)
  expect(report.boundarySearch!.expandedStates).toBeLessThan(
    solver.stats.expandedStates,
  )
}, 30_000)
