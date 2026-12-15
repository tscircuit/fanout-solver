import type { Point2D } from "../types"
import { FINE_STEP_MM } from "./fine-step-mm"
import type {
  EscapeCopper,
  EscapePadShape,
  GridEscapePassContext,
  GridEscapePoint,
  NetMemberId,
  PadDrop,
  Segment,
} from "./grid-escape-types"
import { isOnLayer } from "./is-on-layer"
import { isOwnCopper } from "./is-own-copper"
import { isPadCopper } from "./is-pad-copper"
import { isVia } from "./is-via"
import { isViaInsidePad } from "./is-via-inside-pad"
import { isWithinBoundsOrOutlined } from "./is-within-bounds-or-outlined"
import { PAD_DROP_REACH_MM } from "./pad-drop-reach-mm"
import { pointToCopperDistance } from "./point-to-copper-distance"
import { segmentToCopperDistance } from "./segment-to-copper-distance"
import { STRAIGHT_MOVES } from "./straight-moves"

/** Side of the tiles copper near a point is looked up by, in mm. */
const TILE_MM = 0.5

/** Slack, in mm, on the reach of a tile's copper lookup. */
const TILE_SLACK_MM = 0.02

/** A point with no pad under it counts as on its pad this close, in mm. */
const BARE_POINT_RADIUS_MM = 0.05

const TOLERANCE_MM = 1e-6

/** Cells of the fine grid from its centre to each side. */
const REACH_CELLS = Math.round(PAD_DROP_REACH_MM / FINE_STEP_MM)

/** Cells of the fine grid along one side. */
const GRID_WIDTH = 2 * REACH_CELLS + 1

interface DropTile {
  /** Copper of other nets. */
  others: number[]
  /** Vias whose holes a new via keeps its distance from. */
  vias: number[]
  /** Pads of the drop's own net. */
  ownPads: number[]
}

/** What a pad's drop starts from: the point on the pad, the pad, and the
 * ids of its net. */
interface PadDropSearchParams {
  point: GridEscapePoint
  pad: EscapePadShape
  own: ReadonlySet<NetMemberId>
}

/** Index of the cell `i` columns and `j` rows from the centre of the grid. */
function getCellIndex(i: number, j: number): number {
  return (j + REACH_CELLS) * GRID_WIDTH + (i + REACH_CELLS)
}

/**
 * A pad's way to a through via: along its own layer on a fine grid to the
 * nearest spot where a via fits, or to a via its net already has. A new via
 * stays off the pads of its own net, or, on a board that drills its pads,
 * sits wholly inside one. `null` when no such spot lies within reach.
 */
export function searchPadDrop(
  ctx: GridEscapePassContext,
  params: PadDropSearchParams,
): PadDrop | null {
  return new PadDropSearch(ctx, params).run()
}

/** One drop search: the copper around the pad, looked up by tile. */
class PadDropSearch {
  private readonly items: EscapeCopper[]
  private readonly traceReach: number
  private readonly viaReach: number
  private readonly margin: number
  private readonly tiles = new Map<number, DropTile>()
  /** Vias of the drop's own net within reach. */
  private readonly ownVias: number[]
  /** The copper of the pad the drop starts on, if any. */
  private readonly padCopper: EscapeCopper | undefined
  /** The fine-grid point under test. One object serves every test, so that
   * the search allocates none. */
  private readonly probe: Point2D = { x: 0, y: 0 }
  /** A via land at the point a fit is tested at; one object for every test. */
  private readonly viaProbe: { center: Point2D; radius: number }

  constructor(
    private readonly ctx: GridEscapePassContext,
    private readonly params: PadDropSearchParams,
  ) {
    const { copper, rules } = ctx
    const { point, pad } = params
    const items = copper.items
    const layer = point.layer
    this.items = items
    this.traceReach = rules.halfTraceWidth + rules.clearance - TOLERANCE_MM
    this.viaReach = rules.viaRadius + rules.clearance - TOLERANCE_MM
    const candidates = copper.near({
      minX: point.x - PAD_DROP_REACH_MM - 1,
      minY: point.y - PAD_DROP_REACH_MM - 1,
      maxX: point.x + PAD_DROP_REACH_MM + 1,
      maxY: point.y + PAD_DROP_REACH_MM + 1,
    })
    this.margin =
      Math.max(rules.viaRadius + rules.clearance, rules.viaHoleSpacing) +
      TILE_SLACK_MM
    this.ownVias = candidates.filter(
      (index) =>
        !items[index]!.held &&
        isVia(items[index]!) &&
        isOwnCopper(items[index]!, params.own),
    )
    this.padCopper = items.find(
      (o) =>
        o.kind !== "seg" &&
        Math.abs(o.cx - pad.center.x) < TOLERANCE_MM &&
        Math.abs(o.cy - pad.center.y) < TOLERANCE_MM &&
        isOnLayer(o, layer),
    )
    this.viaProbe = { center: this.probe, radius: rules.viaRadius }
  }

  private isOther(index: number): boolean {
    return !isOwnCopper(this.items[index]!, this.params.own)
  }

  private tileAt(point: Point2D): DropTile {
    const a = Math.floor(point.x / TILE_MM)
    const b = Math.floor(point.y / TILE_MM)
    const key = a * 100003 + b
    let tile = this.tiles.get(key)
    if (!tile) {
      const items = this.items
      const list = this.ctx.copper.near({
        minX: a * TILE_MM - this.margin,
        minY: b * TILE_MM - this.margin,
        maxX: (a + 1) * TILE_MM + this.margin,
        maxY: (b + 1) * TILE_MM + this.margin,
      })
      tile = {
        others: list.filter((index) => this.isOther(index)),
        // A via held for this net is the spot itself, not a neighbour.
        vias: list.filter(
          (index) =>
            isVia(items[index]!) &&
            !(items[index]!.held && !this.isOther(index)),
        ),
        ownPads: list.filter(
          (index) => isPadCopper(items[index]!) && !this.isOther(index),
        ),
      }
      this.tiles.set(key, tile)
    }
    return tile
  }

  private isInPad(point: Point2D): boolean {
    if (this.padCopper) return pointToCopperDistance(point, this.padCopper) <= 0
    const start = this.params.point
    return (
      Math.hypot(point.x - start.x, point.y - start.y) < BARE_POINT_RADIUS_MM
    )
  }

  private isFree(point: Point2D): boolean {
    const items = this.items
    const layer = this.params.point.layer
    return (
      this.isInPad(point) ||
      (isWithinBoundsOrOutlined(this.ctx, point) &&
        this.tileAt(point).others.every(
          (index) =>
            !isOnLayer(items[index]!, layer) ||
            pointToCopperDistance(point, items[index]!) >= this.traceReach,
        ))
    )
  }

  private viaFits(point: Point2D): boolean {
    const { rules, input } = this.ctx
    const items = this.items
    if (
      this.padCopper &&
      pointToCopperDistance(point, this.padCopper) < rules.viaRadius
    )
      return false
    const tile = this.tileAt(point)
    const via = this.viaProbe
    via.center = point
    return (
      tile.ownPads.every(
        (index) =>
          pointToCopperDistance(point, items[index]!) >= rules.viaRadius ||
          (input.allowViaInPad === true && isViaInsidePad(via, items[index]!)),
      ) &&
      tile.others.every(
        (index) => pointToCopperDistance(point, items[index]!) >= this.viaReach,
      ) &&
      tile.vias.every(
        (index) =>
          Math.hypot(items[index]!.cx - point.x, items[index]!.cy - point.y) >=
          rules.viaHoleSpacing,
      )
    )
  }

  private findOwnViaAt(point: Point2D): number | undefined {
    const items = this.items
    const { halfTraceWidth } = this.ctx.rules
    return this.ownVias.find(
      (index) =>
        Math.hypot(items[index]!.cx - point.x, items[index]!.cy - point.y) <=
        items[index]!.r - halfTraceWidth,
    )
  }

  /** Whether a straight run between two cells clears other nets' copper. */
  private isClear(segment: Segment): boolean {
    const items = this.items
    const layer = this.params.point.layer
    return this.ctx.copper
      .nearSegment(segment, this.margin)
      .every(
        (index) =>
          !this.isOther(index) ||
          !isOnLayer(items[index]!, layer) ||
          segmentToCopperDistance(segment, items[index]!) >= this.traceReach,
      )
  }

  run(): PadDrop | null {
    const { point } = this.params
    const items = this.items
    const probe = this.probe
    // Breadth-first over the fine grid, pad centre first.
    const N = REACH_CELLS
    const W = GRID_WIDTH
    const parent = new Int32Array(W * W).fill(-1)
    const queue = [getCellIndex(0, 0)]
    parent[getCellIndex(0, 0)] = getCellIndex(0, 0)
    let goal = -1
    let goalVia: number | undefined
    let goalNew = false
    for (let head = 0; head < queue.length && goal < 0; head++) {
      const cell = queue[head]!
      const i = (cell % W) - N
      const j = Math.floor(cell / W) - N
      probe.x = point.x + i * FINE_STEP_MM
      probe.y = point.y + j * FINE_STEP_MM
      const ownVia = this.findOwnViaAt(probe)
      if (ownVia !== undefined) {
        goal = cell
        goalVia = ownVia
        break
      }
      if (!this.isInPad(probe) && this.viaFits(probe)) {
        goal = cell
        goalNew = true
        break
      }
      for (const [di, dj] of STRAIGHT_MOVES) {
        const ni = i + di
        const nj = j + dj
        if (Math.abs(ni) > N || Math.abs(nj) > N) continue
        const next = getCellIndex(ni, nj)
        if (parent[next] !== -1) continue
        probe.x = point.x + ni * FINE_STEP_MM
        probe.y = point.y + nj * FINE_STEP_MM
        if (!this.isFree(probe)) {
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
    const pts: Point2D[] = [{ x: point.x, y: point.y }]
    let at = 0
    while (at < cells.length - 1) {
      let next = at + 1
      for (let k = cells.length - 1; k > at + 1; k--)
        if (this.isClear({ a: cells[at]!, b: cells[k]! })) {
          next = k
          break
        }
      pts.push(cells[next]!)
      at = next
    }
    const last = pts.at(-1)!
    let end = last
    if (goalVia !== undefined)
      end = { x: items[goalVia]!.cx, y: items[goalVia]!.cy }
    // The last stretch to an existing via's centre stays inside its land;
    // moving the last corner instead would swing the checked segment before it.
    if (goalVia !== undefined && (last.x !== end.x || last.y !== end.y))
      pts.push(end)
    return { pts, end, goalNew }
  }
}
