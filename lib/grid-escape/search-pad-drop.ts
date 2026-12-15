import type { Point2D } from "../types"
import { isWithinBoundsOrOutlined } from "./create-grid-escape-pass-context"
import {
  isOnLayer,
  isVia,
  isViaInsidePad,
  pointToCopperDistance,
  segmentToCopperDistance,
} from "./escape-copper-geometry"
import type {
  EscapePadShape,
  GridEscapePassContext,
  GridEscapePoint,
  PadDrop,
} from "./grid-escape-types"

/** Grid step of the search around a pad, in mm. Metric ball pitches (0.35,
 * 0.4, 0.5, 0.65, 0.8, 1 mm) are multiples of 0.05 mm, so half a pitch is a
 * whole number of these steps: a grid centred on a ball has a line through
 * the middle of every channel between two balls and a point on every site
 * between four, however little room the channel leaves beside one trace. */
export const FINE_STEP_MM = 0.025

/** Farthest a pad's drop may lead from the pad centre, in mm. */
export const PAD_DROP_REACH_MM = 5

/** Side of the tiles copper near a point is looked up by, in mm. */
const TILE_MM = 0.5

/** Slack, in mm, on the reach of a tile's copper lookup. */
const TILE_SLACK_MM = 0.02

/** A point with no pad under it counts as on its pad this close, in mm. */
const BARE_POINT_RADIUS_MM = 0.05

const TOLERANCE_MM = 1e-6

interface DropTile {
  /** Copper of other nets. */
  others: number[]
  /** Vias whose holes a new via keeps its distance from. */
  vias: number[]
  /** Pads of the drop's own net. */
  ownPads: number[]
}

/**
 * A pad's way to a through via: along its own layer on a fine grid to the
 * nearest spot where a via fits, or to a via its net already has. A new via
 * stays off the pads of its own net, or, on a board that drills its pads,
 * sits wholly inside one. `null` when no such spot lies within reach.
 */
export function searchPadDrop(
  ctx: GridEscapePassContext,
  point: GridEscapePoint,
  pad: EscapePadShape,
  own: ReadonlySet<string>,
): PadDrop | null {
  const { copper, rules } = ctx
  const items = copper.items
  const layer = point.layer
  const traceReach = rules.halfTraceWidth + rules.clearance - TOLERANCE_MM
  const viaReach = rules.viaRadius + rules.clearance - TOLERANCE_MM
  const candidates = copper.near(
    point.x - PAD_DROP_REACH_MM - 1,
    point.y - PAD_DROP_REACH_MM - 1,
    point.x + PAD_DROP_REACH_MM + 1,
    point.y + PAD_DROP_REACH_MM + 1,
  )
  const isOther = (index: number) =>
    !items[index]!.ids.some((id) => own.has(id))
  const margin =
    Math.max(rules.viaRadius + rules.clearance, rules.viaHoleSpacing) +
    TILE_SLACK_MM
  const tiles = new Map<number, DropTile>()
  const tileAt = (x: number, y: number): DropTile => {
    const a = Math.floor(x / TILE_MM)
    const b = Math.floor(y / TILE_MM)
    const key = a * 100003 + b
    let tile = tiles.get(key)
    if (!tile) {
      const list = copper.near(
        a * TILE_MM - margin,
        b * TILE_MM - margin,
        (a + 1) * TILE_MM + margin,
        (b + 1) * TILE_MM + margin,
      )
      tile = {
        others: list.filter(isOther),
        // A via held for this net is the spot itself, not a neighbour.
        vias: list.filter(
          (index) =>
            isVia(items[index]!) && !(items[index]!.held && !isOther(index)),
        ),
        ownPads: list.filter(
          (index) =>
            items[index]!.kind !== "seg" &&
            items[index]!.layers !== null &&
            !isOther(index),
        ),
      }
      tiles.set(key, tile)
    }
    return tile
  }
  const ownVias = candidates.filter(
    (index) =>
      !items[index]!.held &&
      isVia(items[index]!) &&
      items[index]!.ids.some((id) => own.has(id)),
  )
  const padCopper = items.find(
    (o) =>
      o.kind !== "seg" &&
      Math.abs(o.cx - pad.center.x) < TOLERANCE_MM &&
      Math.abs(o.cy - pad.center.y) < TOLERANCE_MM &&
      isOnLayer(o, layer),
  )
  const isInPad = (x: number, y: number) =>
    padCopper
      ? pointToCopperDistance(x, y, padCopper) <= 0
      : Math.hypot(x - point.x, y - point.y) < BARE_POINT_RADIUS_MM
  const isFree = (x: number, y: number) =>
    isInPad(x, y) ||
    (isWithinBoundsOrOutlined(ctx, x, y) &&
      tileAt(x, y).others.every(
        (index) =>
          !isOnLayer(items[index]!, layer) ||
          pointToCopperDistance(x, y, items[index]!) >= traceReach,
      ))
  const viaFits = (x: number, y: number) => {
    if (padCopper && pointToCopperDistance(x, y, padCopper) < rules.viaRadius)
      return false
    const tile = tileAt(x, y)
    return (
      tile.ownPads.every(
        (index) =>
          pointToCopperDistance(x, y, items[index]!) >= rules.viaRadius ||
          (ctx.input.allowViaInPad === true &&
            isViaInsidePad(x, y, items[index]!, rules.viaRadius)),
      ) &&
      tile.others.every(
        (index) => pointToCopperDistance(x, y, items[index]!) >= viaReach,
      ) &&
      tile.vias.every(
        (index) =>
          Math.hypot(items[index]!.cx - x, items[index]!.cy - y) >=
          rules.viaHoleSpacing,
      )
    )
  }
  const ownViaAt = (x: number, y: number) =>
    ownVias.find(
      (index) =>
        Math.hypot(items[index]!.cx - x, items[index]!.cy - y) <=
        items[index]!.r - rules.halfTraceWidth,
    )

  // Breadth-first over the fine grid, pad centre first.
  const N = Math.round(PAD_DROP_REACH_MM / FINE_STEP_MM)
  const W = 2 * N + 1
  const parent = new Int32Array(W * W).fill(-1)
  const cellIndex = (i: number, j: number) => (j + N) * W + (i + N)
  const queue = [cellIndex(0, 0)]
  parent[cellIndex(0, 0)] = cellIndex(0, 0)
  let goal = -1
  let goalVia: number | undefined
  let goalNew = false
  for (let head = 0; head < queue.length && goal < 0; head++) {
    const cell = queue[head]!
    const i = (cell % W) - N
    const j = Math.floor(cell / W) - N
    const x = point.x + i * FINE_STEP_MM
    const y = point.y + j * FINE_STEP_MM
    const ownVia = ownViaAt(x, y)
    if (ownVia !== undefined) {
      goal = cell
      goalVia = ownVia
      break
    }
    if (!isInPad(x, y) && viaFits(x, y)) {
      goal = cell
      goalNew = true
      break
    }
    for (const [di, dj] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const ni = i + di
      const nj = j + dj
      if (Math.abs(ni) > N || Math.abs(nj) > N) continue
      const next = cellIndex(ni, nj)
      if (parent[next] !== -1) continue
      if (!isFree(point.x + ni * FINE_STEP_MM, point.y + nj * FINE_STEP_MM)) {
        parent[next] = -2
        continue
      }
      parent[next] = cell
      queue.push(next)
    }
  }
  if (goal < 0) return null

  const cells: Point2D[] = []
  for (let cell = goal; ; cell = parent[cell]!) {
    cells.push({
      x: point.x + ((cell % W) - N) * FINE_STEP_MM,
      y: point.y + (Math.floor(cell / W) - N) * FINE_STEP_MM,
    })
    if (parent[cell] === cell) break
  }
  cells.reverse()
  // Straighten: from each corner, jump to the farthest cell in clear sight.
  const isClear = (a: Point2D, b: Point2D) =>
    copper
      .near(
        Math.min(a.x, b.x) - margin,
        Math.min(a.y, b.y) - margin,
        Math.max(a.x, b.x) + margin,
        Math.max(a.y, b.y) + margin,
      )
      .every(
        (index) =>
          !isOther(index) ||
          !isOnLayer(items[index]!, layer) ||
          segmentToCopperDistance(a, b, items[index]!) >= traceReach,
      )
  const pts: Point2D[] = [{ x: point.x, y: point.y }]
  let at = 0
  while (at < cells.length - 1) {
    let next = at + 1
    for (let k = cells.length - 1; k > at + 1; k--)
      if (isClear(cells[at]!, cells[k]!)) {
        next = k
        break
      }
    pts.push(cells[next]!)
    at = next
  }
  const last = pts.at(-1)!
  const end =
    goalVia !== undefined
      ? { x: items[goalVia]!.cx, y: items[goalVia]!.cy }
      : last
  // The last stretch to an existing via's centre stays inside its land;
  // moving the last corner instead would swing the checked segment before it.
  if (goalVia !== undefined && (last.x !== end.x || last.y !== end.y))
    pts.push(end)
  return { pts, end, goalNew }
}
