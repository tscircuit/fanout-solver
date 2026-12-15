import type { Point2D } from "../types"
import { findPadAt } from "./find-pad-at"
import { FINE_STEP_MM } from "./fine-step-mm"
import type {
  BucketKey,
  EscapeCopper,
  GridEscapeConnection,
  GridEscapePassContext,
  GridEscapePoint,
  GridEscapeRoutePoint,
  GridEscapeTrace,
  LayerName,
  LayerSegment,
  NetMemberId,
} from "./grid-escape-types"
import { isOnLayer } from "./is-on-layer"
import { isOwnCopper } from "./is-own-copper"
import { isPadCopper } from "./is-pad-copper"
import { isVia } from "./is-via"
import { isWithinBoundsOrOutlined } from "./is-within-bounds-or-outlined"
import { pointToCopperDistance } from "./point-to-copper-distance"
import { segmentToCopperDistance } from "./segment-to-copper-distance"
import { STRAIGHT_MOVES } from "./straight-moves"

/** Farthest the search leads from the pad, in mm. */
const JOIN_REACH_MM = 4

/** Cost of a layer change, in fine-grid steps. */
const VIA_COST_STEPS = 20

/** Side of the tiles copper near a point is looked up by, in mm. */
const TILE_MM = 0.5

/** Slack, in mm, on the reach of a tile's copper lookup. */
const TILE_SLACK_MM = 0.02

const TOLERANCE_MM = 1e-6

/** Cells of the fine grid from its centre to each side. */
const REACH_CELLS = Math.round(JOIN_REACH_MM / FINE_STEP_MM)

/** Cells of the fine grid along one side. */
const GRID_WIDTH = 2 * REACH_CELLS + 1

/** Cells of the fine grid on one layer. */
const LAYER_CELL_COUNT = GRID_WIDTH * GRID_WIDTH

/** A cell of the fine grid on an escape layer, by index. */
interface JoinCell extends Point2D {
  l: number
}

/** A pad already reached, with the centre of the pad under it. */
interface ReachedCenter {
  q: GridEscapePoint
  c: Point2D
}

interface JoinSignalPadParams {
  connection: GridEscapeConnection
  point: GridEscapePoint
  ownIds: ReadonlySet<NetMemberId>
  reachedPoints: readonly GridEscapePoint[]
  /** Suffix of the trace id. */
  tag: string
}

/** Index of the cell `i` columns and `j` rows from the centre of a layer. */
function getCellIndex(i: number, j: number): number {
  return (j + REACH_CELLS) * GRID_WIDTH + (i + REACH_CELLS)
}

/** Whether the copper is a land centred on the point. */
function isCentredAt(o: EscapeCopper, q: Point2D): boolean {
  return (
    o.kind !== "seg" &&
    Math.abs(o.cx - q.x) < TOLERANCE_MM &&
    Math.abs(o.cy - q.y) < TOLERANCE_MM
  )
}

/**
 * Joins a signal pad the site lattice could not reach to copper its net
 * already has: this connection's own traces and vias, or a pad already
 * reached. Searches the escape layers on a fine grid, changing layer where a
 * through via fits. Adds the trace and returns true, or returns false when
 * nothing of the net lies within reach.
 */
export function joinSignalPad(
  ctx: GridEscapePassContext,
  params: JoinSignalPadParams,
): boolean {
  return new SignalPadJoin(ctx, params).run()
}

/** One join: the copper around the pad, looked up by tile, and the search
 * over the fine grid. */
class SignalPadJoin {
  private readonly items: EscapeCopper[]
  private readonly traceReach: number
  /** Ids of the net: the connection's and those of the pad under the point. */
  private readonly own: Set<NetMemberId>
  /** The copper of the pad the join starts on, if any. */
  private readonly startPad: EscapeCopper | undefined
  private readonly reachedCenters: ReachedCenter[]
  private readonly margin: number
  private readonly tiles = new Map<BucketKey, number[]>()
  /** Parent of each state; the start is its own, -1 unseen, -2 blocked. */
  private readonly parent: Int32Array
  /** States by step count. */
  private readonly buckets: number[][] = []
  /** State whose neighbours the search enqueues. */
  private expanding = -1
  /** The fine-grid point under test. One object serves every test, so that
   * the search allocates none. */
  private readonly probe: Point2D = { x: 0, y: 0 }

  constructor(
    private readonly ctx: GridEscapePassContext,
    private readonly params: JoinSignalPadParams,
  ) {
    const { point, reachedPoints } = params
    const { copper, rules } = ctx
    const items = copper.items
    this.items = items
    this.traceReach = rules.halfTraceWidth + rules.clearance - TOLERANCE_MM
    const startFound = findPadAt(ctx, point)
    this.own = new Set([
      ...params.ownIds,
      ...(startFound?.pad.connectedTo ?? []),
    ])
    const startCenter = startFound?.pad.center ?? point
    this.startPad = items.find(
      (o) =>
        isCentredAt(o, startCenter) &&
        isOnLayer(o, point.layer) &&
        o.layers !== null,
    )
    this.reachedCenters = reachedPoints.map((q) => ({
      q,
      c: findPadAt(ctx, q)?.pad.center ?? q,
    }))
    this.margin = rules.viaRadius + rules.clearance + TILE_SLACK_MM
    this.parent = new Int32Array(
      LAYER_CELL_COUNT * ctx.escapeLayers.length,
    ).fill(-1)
  }

  private isGoal(o: EscapeCopper): boolean {
    if (o.held || o === this.startPad || !isOwnCopper(o, this.own)) return false
    if (isPadCopper(o))
      return this.reachedCenters.some(
        ({ q, c }) => isCentredAt(o, c) && isOnLayer(o, q.layer),
      )
    return o.ids.includes(this.params.connection.name)
  }

  private tileAt(point: Point2D): number[] {
    const a = Math.floor(point.x / TILE_MM)
    const b = Math.floor(point.y / TILE_MM)
    const key = `${a},${b}`
    let list = this.tiles.get(key)
    if (!list) {
      list = this.ctx.copper.near({
        minX: a * TILE_MM - this.margin,
        minY: b * TILE_MM - this.margin,
        maxX: (a + 1) * TILE_MM + this.margin,
        maxY: (b + 1) * TILE_MM + this.margin,
      })
      this.tiles.set(key, list)
    }
    return list
  }

  private isFree(point: Point2D, layer: LayerName): boolean {
    const items = this.items
    const own = this.own
    const list = this.tileAt(point)
    const isInOwnPad = list.some((index) => {
      const o = items[index]!
      return (
        isPadCopper(o) &&
        isOwnCopper(o, own) &&
        isOnLayer(o, layer) &&
        pointToCopperDistance(point, o) <= 0
      )
    })
    return (
      isInOwnPad ||
      (isWithinBoundsOrOutlined(this.ctx, point) &&
        list.every((index) => {
          const o = items[index]!
          return (
            isOwnCopper(o, own) ||
            !isOnLayer(o, layer) ||
            pointToCopperDistance(point, o) >= this.traceReach
          )
        }))
    )
  }

  private viaFits(point: Point2D): boolean {
    const { rules } = this.ctx
    const items = this.items
    return this.tileAt(point).every((index) => {
      const o = items[index]!
      if (
        isVia(o) &&
        Math.hypot(o.cx - point.x, o.cy - point.y) < rules.viaHoleSpacing
      )
        return false
      if (isOwnCopper(o, this.own))
        return (
          !isPadCopper(o) || pointToCopperDistance(point, o) >= rules.viaRadius
        )
      return (
        pointToCopperDistance(point, o) >=
        rules.viaRadius + rules.clearance - TOLERANCE_MM
      )
    })
  }

  /** How close to the copper's edge a cell must come to meet it: on a pad,
   * within half a trace of a trace's centre line. The search steps from the
   * pad, so its cells need not lie on the centre line of a trace it meets:
   * the nearest cell is within half a step of it. */
  private goalReach(o: EscapeCopper): number {
    if (isPadCopper(o)) return 0
    let reach = -Math.min(this.ctx.rules.halfTraceWidth, o.r)
    if (o.kind === "seg") reach += FINE_STEP_MM / 2
    return reach + TOLERANCE_MM
  }

  /** The goal copper a cell on a layer meets, if any. */
  private findGoalAt(point: Point2D, layer: LayerName): number | undefined {
    const items = this.items
    return this.tileAt(point).find((index) => {
      const o = items[index]!
      return (
        this.isGoal(o) &&
        isOnLayer(o, layer) &&
        pointToCopperDistance(point, o) <= this.goalReach(o)
      )
    })
  }

  /** Puts a state into the bucket of its step count, reached from the state
   * being expanded, unless it was reached before. */
  private enqueue(next: number, distance: number): void {
    if (this.parent[next] !== -1) return
    this.parent[next] = this.expanding
    const target = this.buckets[distance]
    if (target) target.push(next)
    else this.buckets[distance] = [next]
  }

  /** Whether a straight run on a layer clears other nets' copper. */
  private isClear(segment: LayerSegment): boolean {
    const items = this.items
    return this.ctx.copper.nearSegment(segment, this.margin).every((index) => {
      const o = items[index]!
      return (
        isOwnCopper(o, this.own) ||
        !isOnLayer(o, segment.layer) ||
        segmentToCopperDistance(segment, o) >= this.traceReach
      )
    })
  }

  /** Shortest path over (cell, layer) states, bucketed by step count. The
   * goal state and the copper it meets, or `null` when none is in reach. */
  private search(): { goal: number; goalCopper: number } | null {
    const { point } = this.params
    const { escapeLayers } = this.ctx
    const N = REACH_CELLS
    const W = GRID_WIDTH
    const L = escapeLayers.length
    const startLayer = escapeLayers.indexOf(point.layer)
    if (startLayer < 0) return null
    const parent = this.parent
    const buckets = this.buckets
    const probe = this.probe
    const start = startLayer * LAYER_CELL_COUNT + getCellIndex(0, 0)
    buckets.push([start])
    parent[start] = start
    const settled = new Uint8Array(W * W * L)
    for (let d = 0; d < buckets.length; d++) {
      const bucket = buckets[d]
      if (!bucket) continue
      for (let b = 0; b < bucket.length; b++) {
        const state = bucket[b]!
        if (settled[state]) continue
        settled[state] = 1
        const l = Math.floor(state / (W * W))
        const rest = state % (W * W)
        const i = (rest % W) - N
        const j = Math.floor(rest / W) - N
        const x = point.x + i * FINE_STEP_MM
        const y = point.y + j * FINE_STEP_MM
        const layer = escapeLayers[l]!
        probe.x = x
        probe.y = y
        const found = this.findGoalAt(probe, layer)
        if (found !== undefined) return { goal: state, goalCopper: found }
        this.expanding = state
        for (const [di, dj] of STRAIGHT_MOVES) {
          const ni = i + di
          const nj = j + dj
          if (Math.abs(ni) > N || Math.abs(nj) > N) continue
          const next = l * LAYER_CELL_COUNT + getCellIndex(ni, nj)
          if (parent[next] !== -1) continue
          probe.x = point.x + ni * FINE_STEP_MM
          probe.y = point.y + nj * FINE_STEP_MM
          if (!this.isFree(probe, layer)) {
            parent[next] = -2
            continue
          }
          this.enqueue(next, d + 1)
        }
        probe.x = x
        probe.y = y
        if (this.viaFits(probe))
          for (let nl = 0; nl < L; nl++)
            if (nl !== l && this.isFree(probe, escapeLayers[nl]!))
              this.enqueue(
                nl * LAYER_CELL_COUNT + getCellIndex(i, j),
                d + VIA_COST_STEPS,
              )
      }
    }
    return null
  }

  /** The cells from the start to the goal state. */
  private getCells(goal: number): JoinCell[] {
    const { point } = this.params
    const N = REACH_CELLS
    const W = GRID_WIDTH
    const parent = this.parent
    const cells: JoinCell[] = []
    for (let state = goal; ; state = parent[state]!) {
      const l = Math.floor(state / (W * W))
      const rest = state % (W * W)
      cells.push({
        x: point.x + ((rest % W) - N) * FINE_STEP_MM,
        y: point.y + (Math.floor(rest / W) - N) * FINE_STEP_MM,
        l,
      })
      if (parent[state] === state) break
    }
    cells.reverse()
    return cells
  }

  run(): boolean {
    const found = this.search()
    if (!found) return false
    const { connection, point } = this.params
    const { copper, rules, escapeLayers } = this.ctx
    const cells = this.getCells(found.goal)
    const route: GridEscapeRoutePoint[] = []
    let lastLayer = point.layer
    let at = 0
    while (at < cells.length) {
      // One run per layer, straightened to the farthest cell in clear sight.
      let end = at
      while (end + 1 < cells.length && cells[end + 1]!.l === cells[at]!.l) end++
      const layer = escapeLayers[cells[at]!.l]!
      lastLayer = layer
      route.push({
        route_type: "wire",
        x: cells[at]!.x,
        y: cells[at]!.y,
        width: rules.traceWidth,
        layer,
        ...(at === 0 ? { start_pcb_port_id: point.pcb_port_id } : {}),
      })
      let k = at
      while (k < end) {
        let next = k + 1
        for (let m = end; m > k + 1; m--)
          if (this.isClear({ a: cells[k]!, b: cells[m]!, layer })) {
            next = m
            break
          }
        route.push({
          route_type: "wire",
          x: cells[next]!.x,
          y: cells[next]!.y,
          width: rules.traceWidth,
          layer,
        })
        k = next
      }
      if (end + 1 < cells.length)
        route.push({
          route_type: "via",
          x: cells[end]!.x,
          y: cells[end]!.y,
          from_layer: layer,
          to_layer: escapeLayers[cells[end + 1]!.l]!,
          via_diameter: rules.viaDiameter,
          via_hole_diameter: rules.viaHoleDiameter,
          layers: this.ctx.layers,
        })
      at = end + 1
    }
    const hit = this.items[found.goalCopper]!
    let reachedPad: ReachedCenter | undefined
    if (isPadCopper(hit))
      reachedPad = this.reachedCenters.find(({ c }) => isCentredAt(hit, c))
    if (hit.kind === "seg") {
      // End on the centre line of the trace that was met.
      const { a, b } = hit
      const last = cells.at(-1)!
      const along =
        ((last.x - a.x) * (b.x - a.x) + (last.y - a.y) * (b.y - a.y)) /
        ((b.x - a.x) ** 2 + (b.y - a.y) ** 2)
      const t = Math.min(1, Math.max(0, along))
      const onLine = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }
      if (Math.hypot(onLine.x - last.x, onLine.y - last.y) > TOLERANCE_MM)
        route.push({
          route_type: "wire",
          ...onLine,
          width: rules.traceWidth,
          layer: lastLayer,
        })
    }
    if (reachedPad)
      route.push({
        route_type: "wire",
        x: reachedPad.c.x,
        y: reachedPad.c.y,
        width: rules.traceWidth,
        layer: lastLayer,
        end_pcb_port_id: reachedPad.q.pcb_port_id,
      })
    const trace: GridEscapeTrace = {
      type: "pcb_trace",
      pcb_trace_id: `escape:${connection.name}:${this.params.tag}`,
      connection_name: connection.name,
      source_trace_id: connection.source_trace_id,
      connectsTo: [point.pcb_port_id, reachedPad?.q.pcb_port_id].filter(
        (id): id is string => Boolean(id),
      ),
      route,
    }
    this.ctx.fanoutTraces.push(trace)
    copper.addTraces([trace], rules)
    return true
  }
}
