import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { BaseSolver } from "@tscircuit/solver-utils"
import type { GraphicsObject } from "graphics-debug"
import { visualizeSimpleRouteJson } from "../visualize-simple-route-json"
import { createGridEscapePassContext } from "./create-grid-escape-pass-context"
import type {
  GridEscapeInput,
  GridEscapePassContext,
  GridEscapeSolverOptions,
  GridEscapeSolverOutput,
} from "./grid-escape-types"
import {
  type GridEscapePassResult,
  planGridEscapePass,
} from "./plan-grid-escape-pass"

const DEFAULT_ESCAPE_LAYERS = ["top", "bottom"]

/** What a pass left unserved. */
function countOpen(result: GridEscapePassResult): number {
  return (
    result.unplannedKeys.length +
    result.walledSupplyKeys.length +
    result.closedWaitingPadKeys.length
  )
}

/**
 * Escapes ball grids through vias.
 *
 * Every ball of a ball-grid part gets a short stub on its own layer to one of
 * the four via sites diagonal to it. A supply ball ends in a via to its plane
 * there. A signal continues from that site along the site lattice (straight
 * moves on every escape layer, diagonal moves on layers without balls),
 * changing layer through vias at sites, until it reaches its other pads or,
 * for pads beyond the lattice, an exit where the downstream router takes
 * over. All balls of a grid are planned together with negotiated congestion,
 * so plane vias and signal channels share the field instead of whichever goes
 * first walling in the rest. Pads that wait for a later request keep a via
 * site or a way out.
 *
 * Supply pads away from a planned field drop to the nearest spot where a via
 * fits. What one pass leaves unserved goes first in the next pass; the pass
 * that leaves the least stands.
 *
 * Coordinates are board-world mm, +X right, +Y up. A step is a negotiation
 * round or one of the stages between them.
 */
export class GridEscapeSolver extends BaseSolver {
  private readonly escapeLayers: readonly string[]
  private readonly planeLayerByConnection = new Map<string, string>()
  /** Supply pads that take their via first in the next pass. */
  private readonly preDrop = new Set<string>()
  /** Waiting pads whose way out is held from the start of the next pass. */
  private readonly keepOpen = new Set<string>()
  private passCount = 0
  private activeContext: GridEscapePassContext | null = null
  private activePass: Generator<void, GridEscapePassResult> | null = null
  private bestResult: GridEscapePassResult | null = null

  constructor(
    public readonly inputSrj: GridEscapeInput,
    public readonly options: GridEscapeSolverOptions = {},
  ) {
    super()
    this.MAX_ITERATIONS = 100_000
    this.escapeLayers = options.escapeLayers ?? DEFAULT_ESCAPE_LAYERS
    for (const bus of options.buses ?? [])
      if (bus.termination?.type === "plane")
        for (const name of bus.connectionNames)
          this.planeLayerByConnection.set(name, bus.termination.layer)
  }

  override getSolverName(): string {
    return "GridEscapeSolver"
  }

  override getConstructorParams(): [GridEscapeInput, GridEscapeSolverOptions] {
    return [this.inputSrj, this.options]
  }

  private startPass(): void {
    this.passCount++
    this.activeContext = createGridEscapePassContext({
      input: this.inputSrj,
      escapeLayers: this.escapeLayers,
      planeLayerByConnection: this.planeLayerByConnection,
      preDrop: new Set(this.preDrop),
      keepOpen: new Set(this.keepOpen),
    })
    this.activePass = planGridEscapePass(this.activeContext)
  }

  /** Keeps the better pass and says whether another one is worth running:
   * something is left that has not yet been put first. Every further pass
   * puts at least one more pad first, so the passes end by themselves. */
  private finishPass(result: GridEscapePassResult): boolean {
    this.activePass = null
    this.activeContext = null
    if (!this.bestResult) this.bestResult = result
    else {
      // An even trade (one pad opened, another closed) still tells the next
      // pass who goes first.
      if (countOpen(result) > countOpen(this.bestResult)) return false
      if (countOpen(result) < countOpen(this.bestResult))
        this.bestResult = result
    }
    if (!countOpen(this.bestResult)) return false
    const supplyLeft = [
      ...result.unplannedSupplyKeys,
      ...result.walledSupplyKeys,
    ].filter((key) => !this.preDrop.has(key))
    const waitingLeft = result.closedWaitingPadKeys.filter(
      (key) => !this.keepOpen.has(key),
    )
    if (!supplyLeft.length && !waitingLeft.length) return false
    for (const key of supplyLeft) this.preDrop.add(key)
    for (const key of waitingLeft) this.keepOpen.add(key)
    return true
  }

  override _step(): void {
    if (!this.activePass) this.startPass()
    const step = this.activePass!.next()
    if (!step.done) return
    if (this.finishPass(step.value)) return
    const unservedCount = this.bestResult!.unservedSupplyKeys.length
    if (unservedCount > 0) {
      this.error = `GridEscapeSolver: ${unservedCount} supply pad(s) have no room for a via and no via of their net to join`
      this.failed = true
      return
    }
    this.stats = {
      passCount: this.passCount,
      escapeTraceCount: this.bestResult!.fanoutTraces.length,
      unplannedCount: this.bestResult!.unplannedKeys.length,
      walledSupplyCount: this.bestResult!.walledSupplyKeys.length,
      closedWaitingPadCount: this.bestResult!.closedWaitingPadKeys.length,
      outOfRoundsGridCount: this.bestResult!.outOfRoundsComponentIds.length,
    }
    this.solved = true
  }

  override getOutput(): GridEscapeSolverOutput {
    if (!this.solved || !this.bestResult)
      throw new Error("GridEscapeSolver has no output before it is solved")
    const { bestResult, inputSrj } = this
    return {
      simpleRouteJson: {
        ...inputSrj,
        connections: bestResult.connections,
        traces: [...(inputSrj.traces ?? []), ...bestResult.fanoutTraces],
      },
      fanoutTraces: bestResult.fanoutTraces,
      unplannedKeys: bestResult.unplannedKeys,
      walledSupplyKeys: bestResult.walledSupplyKeys,
      closedWaitingPadKeys: bestResult.closedWaitingPadKeys,
    }
  }

  override visualize(): GraphicsObject {
    const escapeTraces =
      this.activeContext?.fanoutTraces ?? this.bestResult?.fanoutTraces ?? []
    return visualizeSimpleRouteJson({
      ...this.inputSrj,
      traces: [...(this.inputSrj.traces ?? []), ...escapeTraces],
    } as SimpleRouteJson)
  }
}
