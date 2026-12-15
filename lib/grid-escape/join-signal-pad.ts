import type { Point2D } from "../types"
import {
  findPadAt,
  isWithinBoundsOrOutlined,
} from "./create-grid-escape-pass-context"
import {
  isOnLayer,
  isVia,
  pointToCopperDistance,
  segmentToCopperDistance,
} from "./escape-copper-geometry"
import type {
  EscapeCopper,
  GridEscapeConnection,
  GridEscapePassContext,
  GridEscapePoint,
  GridEscapeRoutePoint,
  GridEscapeTrace,
} from "./grid-escape-types"
import { FINE_STEP_MM } from "./search-pad-drop"

/** Farthest the search leads from the pad, in mm. */
const JOIN_REACH_MM = 4

/** Cost of a layer change, in fine-grid steps. */
const VIA_COST_STEPS = 20

/** Side of the tiles copper near a point is looked up by, in mm. */
const TILE_MM = 0.5

/** Slack, in mm, on the reach of a tile's copper lookup. */
const TILE_SLACK_MM = 0.02

const TOLERANCE_MM = 1e-6

/**
 * Joins a signal pad the site lattice could not reach to copper its net
 * already has: this connection's own traces and vias, or a pad already
 * reached. Searches the escape layers on a fine grid, changing layer where a
 * through via fits. Adds the trace and returns true, or returns false when
 * nothing of the net lies within reach.
 */
export function joinSignalPad(
  ctx: GridEscapePassContext,
  params: {
    connection: GridEscapeConnection
    point: GridEscapePoint
    ownIds: ReadonlySet<string>
    reachedPoints: readonly GridEscapePoint[]
    /** Suffix of the trace id. */
    tag: string
  },
): boolean {
  const { connection, point, reachedPoints } = params
  const { copper, rules, escapeLayers } = ctx
  const items = copper.items
  const traceReach = rules.halfTraceWidth + rules.clearance - TOLERANCE_MM
  const startFound = findPadAt(ctx, point)
  const own = new Set([
    ...params.ownIds,
    ...(startFound?.pad.connectedTo ?? []),
  ])
  const isOwn = (o: EscapeCopper) => o.ids.some((id) => own.has(id))
  const isAt = (o: EscapeCopper, q: Point2D) =>
    o.kind !== "seg" &&
    Math.abs(o.cx - q.x) < TOLERANCE_MM &&
    Math.abs(o.cy - q.y) < TOLERANCE_MM
  const isPad = (o: EscapeCopper) => o.kind !== "seg" && o.layers !== null
  const startCenter = startFound?.pad.center ?? point
  const startPad = items.find(
    (o) =>
      isAt(o, startCenter) && isOnLayer(o, point.layer) && o.layers !== null,
  )
  const reachedCenters = reachedPoints.map((q) => ({
    q,
    c: findPadAt(ctx, q)?.pad.center ?? q,
  }))
  const isGoal = (o: EscapeCopper) =>
    !o.held &&
    o !== startPad &&
    isOwn(o) &&
    (isPad(o)
      ? reachedCenters.some(({ q, c }) => isAt(o, c) && isOnLayer(o, q.layer))
      : o.ids.includes(connection.name))

  const margin = rules.viaRadius + rules.clearance + TILE_SLACK_MM
  const tiles = new Map<string, number[]>()
  const tileAt = (x: number, y: number) => {
    const a = Math.floor(x / TILE_MM)
    const b = Math.floor(y / TILE_MM)
    const key = `${a},${b}`
    let list = tiles.get(key)
    if (!list) {
      list = copper.near(
        a * TILE_MM - margin,
        b * TILE_MM - margin,
        (a + 1) * TILE_MM + margin,
        (b + 1) * TILE_MM + margin,
      )
      tiles.set(key, list)
    }
    return list
  }
  const isInOwnPad = (x: number, y: number, layer: string, list: number[]) =>
    list.some((index) => {
      const o = items[index]!
      return (
        isPad(o) &&
        isOwn(o) &&
        isOnLayer(o, layer) &&
        pointToCopperDistance(x, y, o) <= 0
      )
    })
  const isFree = (x: number, y: number, layer: string) => {
    const list = tileAt(x, y)
    return (
      isInOwnPad(x, y, layer, list) ||
      (isWithinBoundsOrOutlined(ctx, x, y) &&
        list.every((index) => {
          const o = items[index]!
          return (
            isOwn(o) ||
            !isOnLayer(o, layer) ||
            pointToCopperDistance(x, y, o) >= traceReach
          )
        }))
    )
  }
  const viaFits = (x: number, y: number) =>
    tileAt(x, y).every((index) => {
      const o = items[index]!
      if (isVia(o) && Math.hypot(o.cx - x, o.cy - y) < rules.viaHoleSpacing)
        return false
      if (isOwn(o))
        return !isPad(o) || pointToCopperDistance(x, y, o) >= rules.viaRadius
      return (
        pointToCopperDistance(x, y, o) >=
        rules.viaRadius + rules.clearance - TOLERANCE_MM
      )
    })
  // The search steps from the pad, so its cells need not lie on the centre
  // line of a trace it meets: the nearest cell is within half a step of it.
  const goalAt = (x: number, y: number, layer: string) =>
    tileAt(x, y).find((index) => {
      const o = items[index]!
      return (
        isGoal(o) &&
        isOnLayer(o, layer) &&
        pointToCopperDistance(x, y, o) <=
          (isPad(o)
            ? 0
            : -Math.min(rules.halfTraceWidth, o.r) +
              (o.kind === "seg" ? FINE_STEP_MM / 2 : 0) +
              TOLERANCE_MM)
      )
    })

  // Shortest path over (cell, layer) states, bucketed by step count.
  const N = Math.round(JOIN_REACH_MM / FINE_STEP_MM)
  const W = 2 * N + 1
  const L = escapeLayers.length
  const startLayer = escapeLayers.indexOf(point.layer)
  if (startLayer < 0) return false
  const parent = new Int32Array(W * W * L).fill(-1)
  const stateIndex = (i: number, j: number, l: number) =>
    (l * W + (j + N)) * W + (i + N)
  const start = stateIndex(0, 0, startLayer)
  const buckets: number[][] = [[start]]
  parent[start] = start
  const settled = new Uint8Array(W * W * L)
  let goal = -1
  let goalCopper: number | undefined
  search: for (let d = 0; d < buckets.length; d++) {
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
      const found = goalAt(x, y, layer)
      if (found !== undefined) {
        goal = state
        goalCopper = found
        break search
      }
      const push = (next: number, distance: number) => {
        if (parent[next] !== -1) return
        parent[next] = state
        const target = buckets[distance]
        if (target) target.push(next)
        else buckets[distance] = [next]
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
        const next = stateIndex(ni, nj, l)
        if (parent[next] !== -1) continue
        if (
          !isFree(
            point.x + ni * FINE_STEP_MM,
            point.y + nj * FINE_STEP_MM,
            layer,
          )
        ) {
          parent[next] = -2
          continue
        }
        push(next, d + 1)
      }
      if (viaFits(x, y))
        for (let nl = 0; nl < L; nl++)
          if (nl !== l && isFree(x, y, escapeLayers[nl]!))
            push(stateIndex(i, j, nl), d + VIA_COST_STEPS)
    }
  }
  if (goal < 0) return false

  const cells: { x: number; y: number; l: number }[] = []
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
  const isClear = (a: Point2D, b: Point2D, layer: string) =>
    copper
      .near(
        Math.min(a.x, b.x) - margin,
        Math.min(a.y, b.y) - margin,
        Math.max(a.x, b.x) + margin,
        Math.max(a.y, b.y) + margin,
      )
      .every((index) => {
        const o = items[index]!
        return (
          isOwn(o) ||
          !isOnLayer(o, layer) ||
          segmentToCopperDistance(a, b, o) >= traceReach
        )
      })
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
        if (isClear(cells[k]!, cells[m]!, layer)) {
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
        layers: ctx.layers,
      })
    at = end + 1
  }
  const hit = items[goalCopper!]!
  const reachedPad = isPad(hit)
    ? reachedCenters.find(({ c }) => isAt(hit, c))
    : undefined
  if (hit.kind === "seg") {
    // End on the centre line of the trace that was met.
    const a = hit.a!
    const b = hit.b!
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
    pcb_trace_id: `escape:${connection.name}:${params.tag}`,
    connection_name: connection.name,
    source_trace_id: connection.source_trace_id,
    connectsTo: [point.pcb_port_id, reachedPad?.q.pcb_port_id].filter(
      (id): id is string => Boolean(id),
    ),
    route,
  }
  ctx.fanoutTraces.push(trace)
  copper.addTraces([trace], rules)
  return true
}
