import type { BallGrid, GridEscapePad } from "./grid-escape-types"

/** Fewest single-layer pads of a package for it to count as a ball grid. */
export const MIN_BALL_GRID_PAD_COUNT = 16

/** Fewest distinct pad rows and columns of a ball grid. */
export const MIN_BALL_GRID_LINES = 4

/** Widest pitch, in mm, of a grid that is planned on a site lattice. A wider
 * grid has room for a via beside each ball and is served pad by pad. */
const MAX_PLANNED_PITCH_MM = 0.65

/** Pad centres closer than this, in mm, share a row or column. */
const SAME_LINE_TOLERANCE_MM = 0.05

/** How far a pad may sit off the lattice, in pitches. */
const LATTICE_TOLERANCE = 1e-3

const PAD_COORDINATE_DECIMALS = 4

/**
 * The fine-pitch packages of a request: every single-layer pad on one square
 * lattice. Keyed by component id, in the order the packages first appear.
 */
export function findBallGrids(
  padsByComponentId: ReadonlyMap<string, GridEscapePad[]>,
): Map<string, BallGrid> {
  const grids = new Map<string, BallGrid>()
  for (const [componentId, pads] of padsByComponentId) {
    const single = pads.filter((pad) => pad.layers.length === 1)
    if (single.length < MIN_BALL_GRID_PAD_COUNT) continue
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
    if (xs.length < MIN_BALL_GRID_LINES || ys.length < MIN_BALL_GRID_LINES)
      continue
    const smallestGap = (values: number[]) =>
      Math.min(
        ...values
          .slice(1)
          .map((value, i) => value - values[i]!)
          .filter((gap) => gap > SAME_LINE_TOLERANCE_MM),
      )
    const pitch = smallestGap(xs)
    const pitchY = smallestGap(ys)
    if (Math.abs(pitch - pitchY) > 1e-3 || pitch > MAX_PLANNED_PITCH_MM)
      continue
    const x0 = xs[0]!
    const y0 = ys[0]!
    const isOnLattice = (value: number, origin: number) =>
      Math.abs(
        (value - origin) / pitch - Math.round((value - origin) / pitch),
      ) < LATTICE_TOLERANCE
    if (
      !single.every(
        (pad) => isOnLattice(pad.center.x, x0) && isOnLattice(pad.center.y, y0),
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
