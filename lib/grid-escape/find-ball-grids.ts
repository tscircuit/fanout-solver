import type { BallGrid, ComponentId, GridEscapePad } from "./grid-escape-types"

/** Fewest rows and columns of a grid that has a ball off its rim. With
 * fewer, every ball leaves on its own layer and nothing needs a plan. */
const MIN_LINES_WITH_AN_INNER_BALL = 3

/** Pad centres closer than this, in mm, share a row or column. */
const SAME_LINE_TOLERANCE_MM = 0.05

/** How far a pad may sit off the lattice, in pitches. */
const LATTICE_TOLERANCE = 1e-3

const PAD_COORDINATE_DECIMALS = 4

/** The smallest gap between neighbouring lines of a sorted list that is
 * wider than `SAME_LINE_TOLERANCE_MM`. */
function getSmallestGap(lines: number[]): number {
  return Math.min(
    ...lines
      .slice(1)
      .map((line, i) => line - lines[i]!)
      .filter((gap) => gap > SAME_LINE_TOLERANCE_MM),
  )
}

/** Whether an offset from the lattice origin is a whole number of pitches,
 * within `LATTICE_TOLERANCE`. */
function isOnLattice(offset: number, pitch: number): boolean {
  return (
    Math.abs(offset / pitch - Math.round(offset / pitch)) < LATTICE_TOLERANCE
  )
}

/**
 * The ball-grid packages of a request: every single-layer pad on one square
 * lattice, at any pitch, with a ball off the rim. Keyed by component id, in
 * the order the packages first appear.
 */
export function findBallGrids(
  padsByComponentId: ReadonlyMap<ComponentId, GridEscapePad[]>,
): Map<ComponentId, BallGrid> {
  const grids = new Map<ComponentId, BallGrid>()
  for (const [componentId, pads] of padsByComponentId) {
    const single = pads.filter((pad) => pad.layers.length === 1)
    const xs = [
      ...new Set(
        single.map((pad) => +pad.center.x.toFixed(PAD_COORDINATE_DECIMALS)),
      ),
    ].sort((a, b) => a - b)
    const ys = [
      ...new Set(
        single.map((pad) => +pad.center.y.toFixed(PAD_COORDINATE_DECIMALS)),
      ),
    ].sort((a, b) => a - b)
    if (
      xs.length < MIN_LINES_WITH_AN_INNER_BALL ||
      ys.length < MIN_LINES_WITH_AN_INNER_BALL
    )
      continue
    const pitch = getSmallestGap(xs)
    const pitchY = getSmallestGap(ys)
    if (Math.abs(pitch - pitchY) > 1e-3) continue
    const x0 = xs[0]!
    const y0 = ys[0]!
    if (
      !single.every(
        (pad) =>
          isOnLattice(pad.center.x - x0, pitch) &&
          isOnLattice(pad.center.y - y0, pitch),
      )
    )
      continue
    grids.set(componentId, {
      pads: single,
      pitch,
      x0,
      y0,
      nx: Math.round((xs.at(-1)! - x0) / pitch) + 1,
      ny: Math.round((ys.at(-1)! - y0) / pitch) + 1,
    })
  }
  return grids
}
