import type { Bounds, Point2D } from "../types"
import type {
  BallGrid,
  EscapeBall,
  GridEscapePassContext,
  GridEscapePoint,
  LayerName,
  LayerSegment,
  NetMemberId,
} from "./grid-escape-types"
import { isOnBoard } from "./is-on-board"
import { isOnLayer } from "./is-on-layer"
import { isOwnCopper } from "./is-own-copper"
import { isVia } from "./is-via"
import { pointToCopperDistance } from "./point-to-copper-distance"
import { segmentToCopperDistance } from "./segment-to-copper-distance"
import { SITE_MOVES } from "./site-moves"

/** Rings of sites around the field of a grid that is not the main one. */
const LOCAL_LATTICE_RINGS = 3

/** Farthest a pad of another part may be from a site it starts or ends on,
 * in pitches: past the nearest site, which may be taken or off the board, to
 * the sites around it. */
const OFF_GRID_STUB_REACH_PITCHES = 1.5

/** How many sites each way from the nearest one lie within that reach. */
const OFF_GRID_SITE_SPAN = Math.ceil(OFF_GRID_STUB_REACH_PITCHES + 0.5)

/** How far around a site or move copper is looked up, in mm. */
const LOOKUP_MM = 1

const TOLERANCE_MM = 1e-6

/** Blocker list of a site off the board. */
const OFF_BOARD = [-1]

/** Offsets of the four sites diagonal to a ball from the site below and left
 * of it, in the order its stub tries them. */
const STUB_SITE_OFFSETS: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
]

/** The box a lattice spans: the board outline's, or the request's bounds
 * when it has no outline. */
function getBoardBox(ctx: GridEscapePassContext): Bounds {
  const outline = ctx.outline
  if (!outline) return ctx.input.bounds
  return {
    minX: Math.min(...outline.map((q) => q.x)),
    maxX: Math.max(...outline.map((q) => q.x)),
    minY: Math.min(...outline.map((q) => q.y)),
    maxY: Math.max(...outline.map((q) => q.y)),
  }
}

/**
 * The via sites of a ball grid: the points midway between four neighbouring
 * balls, continued at the same pitch for `rings` sites beyond the field. A
 * node is a site; a state is a site on a layer. Copper is given by its index
 * in the pass's copper; `-1` in a blocker list blocks every net.
 */
export class SiteLattice {
  readonly pitch: number
  /** Farthest a pad of another part may be from a site it starts or ends
   * on, in mm. */
  readonly offGridStubReach: number
  /** Rings of sites beyond the ball field. */
  readonly rings: number
  /** Signals with points beyond the lattice leave it from this ring on. */
  readonly exitRing: number
  readonly nx: number
  readonly ny: number
  readonly layerCount: number
  readonly layerIndexByName: Map<LayerName, number>
  readonly escapeLayerIndexes: number[]
  readonly isEscapeLayer: boolean[]
  /** Copper within trace clearance of each site, per layer. */
  readonly traceBlockers: number[][][] = []
  /** Copper a via at each site would be too close to. */
  readonly viaBlockers: number[][] = []
  private readonly moveBlockerCache = new Map<number, number[]>()
  private readonly traceReach: number
  private readonly ctx: GridEscapePassContext
  readonly grid: BallGrid

  constructor(params: {
    ctx: GridEscapePassContext
    grid: BallGrid
    isMainGrid: boolean
  }) {
    const { ctx, grid, isMainGrid } = params
    this.ctx = ctx
    this.grid = grid
    const { rules, layers, copper } = ctx
    const p = grid.pitch
    this.pitch = p
    this.offGridStubReach = OFF_GRID_STUB_REACH_PITCHES * p
    this.traceReach = rules.halfTraceWidth + rules.clearance - TOLERANCE_MM
    const fieldMaxX = grid.x0 + (grid.nx - 1) * p
    const fieldMaxY = grid.y0 + (grid.ny - 1) * p
    const box = getBoardBox(ctx)
    // The main grid's lattice covers the whole board.
    this.rings = LOCAL_LATTICE_RINGS
    if (isMainGrid)
      this.rings =
        Math.ceil(
          Math.max(
            grid.x0 - box.minX,
            box.maxX - fieldMaxX,
            grid.y0 - box.minY,
            box.maxY - fieldMaxY,
          ) / p,
        ) + 1
    this.exitRing = this.rings - 1
    this.nx = grid.nx + 1 + 2 * this.rings
    this.ny = grid.ny + 1 + 2 * this.rings
    this.layerCount = layers.length
    this.layerIndexByName = new Map(layers.map((layer, k) => [layer, k]))
    this.escapeLayerIndexes = ctx.escapeLayers.map(
      (layer) => this.layerIndexByName.get(layer)!,
    )
    this.isEscapeLayer = new Array<boolean>(layers.length).fill(false)
    for (const k of this.escapeLayerIndexes) this.isEscapeLayer[k] = true

    const viaReach = rules.viaRadius + rules.clearance - TOLERANCE_MM
    for (let j = 0; j < this.ny; j++)
      for (let i = 0; i < this.nx; i++) {
        const site = { x: this.siteX(i), y: this.siteY(j) }
        const n = this.nodeIndex(i, j)
        if (!isOnBoard(ctx, site)) {
          this.traceBlockers[n] = layers.map(() => OFF_BOARD)
          this.viaBlockers[n] = OFF_BOARD
          continue
        }
        const perLayer: number[][] = layers.map(() => [])
        const viaList: number[] = []
        for (const index of copper.nearPoint(site, LOOKUP_MM)) {
          const o = copper.items[index]!
          const d = pointToCopperDistance(site, o)
          if (d < viaReach) viaList.push(index)
          // Without via in pad a via land may not overlap a pad of any
          // net, its own included.
          if (
            o.isComponentPad &&
            ctx.input.allowViaInPad !== true &&
            d < rules.viaRadius - TOLERANCE_MM
          )
            viaList.push(-1)
          // A second hole beside a via already there is too close for any
          // net; the via's own spot may be shared.
          if (isVia(o) && !o.held) {
            const apart = Math.hypot(o.cx - site.x, o.cy - site.y)
            if (
              apart > TOLERANCE_MM &&
              apart < rules.viaHoleSpacing - TOLERANCE_MM
            )
              viaList.push(-1)
          }
          for (let k = 0; k < layers.length; k++)
            if (isOnLayer(o, layers[k]!) && d < this.traceReach)
              perLayer[k]!.push(index)
        }
        this.traceBlockers[n] = perLayer
        this.viaBlockers[n] = viaList
      }
  }

  siteX(i: number): number {
    return this.grid.x0 - this.pitch / 2 + (i - this.rings) * this.pitch
  }

  siteY(j: number): number {
    return this.grid.y0 - this.pitch / 2 + (j - this.rings) * this.pitch
  }

  nodeIndex(i: number, j: number): number {
    return j * this.nx + i
  }

  nodeXY(n: number): Point2D {
    return {
      x: this.siteX(n % this.nx),
      y: this.siteY(Math.floor(n / this.nx)),
    }
  }

  /** How many rings a site lies beyond the ball field; 0 inside it. */
  ringOf(i: number, j: number): number {
    return Math.max(
      this.rings - i,
      i - (this.nx - 1 - this.rings),
      this.rings - j,
      j - (this.ny - 1 - this.rings),
      0,
    )
  }

  /** Whether a point can be reached from a site: inside the lattice and on
   * an escape layer. */
  contains(point: GridEscapePoint): boolean {
    return (
      point.x > this.siteX(1) &&
      point.x < this.siteX(this.nx - 2) &&
      point.y > this.siteY(1) &&
      point.y < this.siteY(this.ny - 2) &&
      this.ctx.escapeLayers.includes(point.layer)
    )
  }

  /** True when some blocker is not of the net `ownMask` marks. */
  isBlocked(blockers: number[], ownMask: Uint8Array): boolean {
    return blockers.some((index) => index < 0 || !ownMask[index])
  }

  /** Copper within trace clearance of the move in direction `d` from a
   * state, the site `n` on layer `k` given as `n * layerCount + k`. */
  moveBlockers(state: number, d: number): number[] {
    const n = Math.floor(state / this.layerCount)
    const k = state % this.layerCount
    const key = (n * 8 + d) * this.layerCount + k
    const cached = this.moveBlockerCache.get(key)
    if (cached) return cached
    const i = n % this.nx
    const j = Math.floor(n / this.nx)
    const move = SITE_MOVES[d]!
    const segment = {
      a: { x: this.siteX(i), y: this.siteY(j) },
      b: { x: this.siteX(i + move[0]), y: this.siteY(j + move[1]) },
    }
    const layer = this.ctx.layers[k]!
    const list: number[] = []
    for (const index of this.ctx.copper.nearSegment(segment, LOOKUP_MM)) {
      const o = this.ctx.copper.items[index]!
      if (!isOnLayer(o, layer)) continue
      if (segmentToCopperDistance(segment, o) < this.traceReach)
        list.push(index)
    }
    this.moveBlockerCache.set(key, list)
    return list
  }

  /** Whether a trace along the segment clears all copper that `ownMask` does
   * not mark. */
  isSegmentClear(segment: LayerSegment, ownMask: Uint8Array): boolean {
    for (const index of this.ctx.copper.nearSegment(segment, LOOKUP_MM)) {
      const o = this.ctx.copper.items[index]!
      if (ownMask[index] || !isOnLayer(o, segment.layer)) continue
      if (segmentToCopperDistance(segment, o) < this.traceReach) return false
    }
    return true
  }

  /** Whether a trace along the segment clears the copper added from index
   * `first` on that is on none of the `own` nets. */
  isSegmentClearOfCopperFrom(params: {
    segment: LayerSegment
    first: number
    own: ReadonlySet<NetMemberId>
  }): boolean {
    const { segment, first, own } = params
    for (const index of this.ctx.copper.nearSegment(segment, LOOKUP_MM)) {
      if (index < first) continue
      const o = this.ctx.copper.items[index]!
      if (!isOnLayer(o, segment.layer) || isOwnCopper(o, own)) continue
      if (segmentToCopperDistance(segment, o) < this.traceReach) return false
    }
    return true
  }

  /** The sites a ball's stub can end on: its four diagonal neighbours, or,
   * for a pad of another part, every site within reach. */
  stubSites(ball: EscapeBall, ownMask: Uint8Array): number[] {
    const k = this.layerIndexByName.get(ball.point.layer)
    const out: number[] = []
    if (ball.offGrid) {
      if (k === undefined) return []
      const ci = Math.round((ball.point.x - this.siteX(0)) / this.pitch)
      const cj = Math.round((ball.point.y - this.siteY(0)) / this.pitch)
      for (let i = ci - OFF_GRID_SITE_SPAN; i <= ci + OFF_GRID_SITE_SPAN; i++)
        for (
          let j = cj - OFF_GRID_SITE_SPAN;
          j <= cj + OFF_GRID_SITE_SPAN;
          j++
        ) {
          if (i < 0 || j < 0 || i >= this.nx || j >= this.ny) continue
          const n = this.nodeIndex(i, j)
          const site = { x: this.siteX(i), y: this.siteY(j) }
          if (
            Math.hypot(site.x - ball.point.x, site.y - ball.point.y) >
            this.offGridStubReach
          )
            continue
          if (this.isBlocked(this.traceBlockers[n]![k]!, ownMask)) continue
          if (
            !this.isSegmentClear(
              {
                a: { x: ball.point.x, y: ball.point.y },
                b: site,
                layer: ball.point.layer,
              },
              ownMask,
            )
          )
            continue
          out.push(n)
        }
      return out
    }
    const i =
      Math.round((ball.pad.center.x - this.grid.x0) / this.pitch) + this.rings
    const j =
      Math.round((ball.pad.center.y - this.grid.y0) / this.pitch) + this.rings
    for (const [di, dj] of STUB_SITE_OFFSETS) {
      const n = this.nodeIndex(i + di, j + dj)
      if (this.isBlocked(this.traceBlockers[n]![k!]!, ownMask)) continue
      if (
        !this.isSegmentClear(
          {
            a: { x: ball.pad.center.x, y: ball.pad.center.y },
            b: { x: this.siteX(i + di), y: this.siteY(j + dj) },
            layer: ball.point.layer,
          },
          ownMask,
        )
      )
        continue
      out.push(n)
    }
    return out
  }
}
