import type { FanoutSolver } from "./fanout-solver"
import type { FanoutAttemptSummary } from "./types"

export interface FanoutSearchBudget {
  /** Additional top-level steps, including work inside an assignment. */
  maxSteps?: number
  /** Additional committed summaries, including a successful grouped beam. */
  maxAttempts?: number
  /** Soft elapsed-time limit checked between step calls. */
  maxTimeMs?: number
}

export interface RankedFanoutAttempt extends FanoutAttemptSummary {
  /** Position in the solver's chronological attempts array. */
  attemptIndex: number
  coordinatedAdditionalViaCount: number
}

export interface FanoutSearchReport {
  stopReason: "solved" | "failed" | "maxSteps" | "maxAttempts" | "maxTimeMs"
  stepsTaken: number
  attemptsAdded: number
  totalSteps: number
  activeSolvers: string[]
  phase: string | null
  boundarySearch: {
    bus: string
    connection: string
    targetLayer: string
    searchBatch: number
    expandedStates: number
  } | null
  error: string | null
  rankedAttempts: RankedFanoutAttempt[]
}

// Use the same order for selection and reporting. Count vias lazily because
// comparing coverage usually settles a pair without examining either plan.
export function compareFanoutAttempts(
  a: FanoutAttemptSummary,
  b: FanoutAttemptSummary,
  viaDifference: () => number,
): number {
  return (
    b.routedConnectionCount - a.routedConnectionCount ||
    b.routedBusCount - a.routedBusCount ||
    viaDifference() ||
    a.score - b.score
  )
}

export function advanceFanoutSearch(
  solver: FanoutSolver,
  budget: FanoutSearchBudget,
  viaCounts: readonly number[],
): FanoutSearchReport {
  const { maxSteps, maxAttempts, maxTimeMs } = budget
  if (
    maxSteps === undefined &&
    maxAttempts === undefined &&
    maxTimeMs === undefined
  ) {
    throw new Error("FanoutSolver: specify at least one search limit")
  }
  for (const [name, n] of Object.entries({ maxSteps, maxAttempts })) {
    if (n !== undefined && (!Number.isSafeInteger(n) || n < 0)) {
      throw new Error(
        `FanoutSolver: ${name} must be a nonnegative safe integer`,
      )
    }
  }
  if (
    maxTimeMs !== undefined &&
    (!Number.isFinite(maxTimeMs) || maxTimeMs < 0)
  ) {
    throw new Error("FanoutSolver: maxTimeMs must be finite and nonnegative")
  }

  const firstStep = solver.iterations
  const firstAttempt = solver.attempts.length
  const start = maxTimeMs === undefined ? 0 : performance.now()
  let stopReason: FanoutSearchReport["stopReason"]
  while (true) {
    if (solver.solved) {
      stopReason = "solved"
      break
    }
    if (solver.failed) {
      stopReason = "failed"
      break
    }
    if (maxSteps !== undefined && solver.iterations - firstStep >= maxSteps) {
      stopReason = "maxSteps"
      break
    }
    if (
      maxAttempts !== undefined &&
      solver.attempts.length - firstAttempt >= maxAttempts
    ) {
      stopReason = "maxAttempts"
      break
    }
    if (maxTimeMs !== undefined && performance.now() - start >= maxTimeMs) {
      stopReason = "maxTimeMs"
      break
    }
    solver.step()
  }

  const activeSolvers: string[] = []
  for (let sub = solver.activeSubSolver; sub; sub = sub.activeSubSolver) {
    activeSolvers.push(sub.getSolverName())
  }
  const rankedAttempts = structuredClone(solver.attempts).map(
    (summary, attemptIndex) => ({
      ...summary,
      attemptIndex,
      coordinatedAdditionalViaCount: viaCounts[attemptIndex]!,
    }),
  )
  rankedAttempts.sort((a, b) =>
    compareFanoutAttempts(
      a,
      b,
      () => a.coordinatedAdditionalViaCount - b.coordinatedAdditionalViaCount,
    ),
  )
  return {
    stopReason,
    stepsTaken: solver.iterations - firstStep,
    attemptsAdded: solver.attempts.length - firstAttempt,
    totalSteps: solver.iterations,
    activeSolvers,
    phase: solver.stats.phase ?? null,
    boundarySearch:
      solver.stats.phase === "route-boundary-bus-connection"
        ? {
            bus: solver.stats.bus,
            connection: solver.stats.connection,
            targetLayer: solver.stats.targetLayer,
            searchBatch: solver.stats.searchBatch,
            expandedStates: solver.stats.expandedStates,
          }
        : null,
    error: solver.error,
    rankedAttempts,
  }
}
