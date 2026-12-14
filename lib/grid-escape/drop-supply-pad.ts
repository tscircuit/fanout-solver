import type {
  GridEscapePad,
  GridEscapePassContext,
  GridEscapeRoutePoint,
  GridEscapeTrace,
  PadDrop,
  SupplyDropJob,
} from "./grid-escape-types"
import { PAD_DROP_REACH_MM, searchPadDrop } from "./search-pad-drop"
import {
  findWayOut,
  getWaitingPadKey,
  getWaitingPads,
  isWayOutOpen,
  layDropCopper,
} from "./waiting-pad-ways-out"

/** How often a drop is laid again around the ways out it closed. */
const WAY_OUT_ROUNDS = 3

/**
 * Drops a supply pad to a through via on its plane: the nearest spot where a
 * via fits, or a via its net already has. A pad that waits for a later
 * request keeps its own way out: a drop that closes the last one is laid
 * again around it, and stands as it was where no other fits (the pad is then
 * recorded in `ctx.closedWaitingPadKeys`). False when the pad has no drop.
 */
export function dropSupplyPad(
  ctx: GridEscapePassContext,
  supply: SupplyDropJob,
): boolean {
  const { copper, rules } = ctx
  const { job } = supply
  const ball = job.balls[0]!
  const point = ball.point
  const layer = point.layer
  const own = new Set([...supply.own, ...(ball.pad.connectedTo ?? [])])
  let drop = searchPadDrop(ctx, point, ball.pad, own)
  if (!drop) return false
  const ids = [
    job.connection.name,
    point.pcb_port_id,
    job.connection.source_trace_id,
  ].filter((id): id is string => Boolean(id))

  for (let round = 0; ; round++) {
    const xs = drop.pts.map((q) => q.x)
    const ys = drop.pts.map((q) => q.y)
    const minX = Math.min(...xs) - PAD_DROP_REACH_MM
    const maxX = Math.max(...xs) + PAD_DROP_REACH_MM
    const minY = Math.min(...ys) - PAD_DROP_REACH_MM
    const maxY = Math.max(...ys) + PAD_DROP_REACH_MM
    const nearPads = getWaitingPads(ctx).filter(
      (pad) =>
        pad.center.x >= minX &&
        pad.center.x <= maxX &&
        pad.center.y >= minY &&
        pad.center.y <= maxY &&
        !(pad.connectedTo ?? []).some((id) => own.has(id)),
    )
    for (const pad of nearPads)
      if (!ctx.wayOutByPad.has(pad))
        ctx.wayOutByPad.set(pad, findWayOut(ctx, pad))
    // Lay the drop on trial and see whose last way out it closes.
    const mark = copper.items.length
    layDropCopper(ctx, drop, layer, ids, false)
    const walled: GridEscapePad[] = []
    for (const pad of nearPads) {
      const way = ctx.wayOutByPad.get(pad)
      if (!way || isWayOutOpen(ctx, pad, way)) continue
      const other = findWayOut(ctx, pad)
      if (other) ctx.wayOutByPad.set(pad, other)
      else walled.push(pad)
    }
    copper.removeFrom(mark)
    if (!walled.length) break
    const giveUp = (pads: GridEscapePad[]) => {
      for (const pad of pads) {
        ctx.wayOutByPad.set(pad, null)
        ctx.closedWaitingPadKeys.add(getWaitingPadKey(pad))
      }
    }
    if (round === WAY_OUT_ROUNDS) {
      giveUp(walled)
      break
    }
    // Hold the ways out of the walled pads and search again around them.
    for (const pad of walled) {
      const before: PadDrop = ctx.wayOutByPad.get(pad)!
      const way = isWayOutOpen(ctx, pad, before) ? before : findWayOut(ctx, pad)
      ctx.wayOutByPad.set(pad, way)
      if (way)
        layDropCopper(ctx, way, pad.layers[0]!, pad.connectedTo ?? [], true)
    }
    const again = searchPadDrop(ctx, point, ball.pad, own)
    if (!again) {
      copper.removeFrom(mark)
      giveUp(walled)
      break
    }
    drop = again
  }

  const { pts, end, goalNew } = drop
  const route: GridEscapeRoutePoint[] = pts.map((q, k) => ({
    route_type: "wire",
    x: q.x,
    y: q.y,
    width: rules.traceWidth,
    layer,
    ...(k === 0 ? { start_pcb_port_id: point.pcb_port_id } : {}),
  }))
  if (goalNew) {
    route.push({
      route_type: "via",
      x: end.x,
      y: end.y,
      from_layer: layer,
      to_layer: job.plane!,
      via_diameter: rules.viaDiameter,
      via_hole_diameter: rules.viaHoleDiameter,
      layers: ctx.layers,
    })
    route.push({
      route_type: "wire",
      x: end.x,
      y: end.y,
      width: rules.traceWidth,
      layer: job.plane!,
    })
  }
  const trace: GridEscapeTrace = {
    type: "pcb_trace",
    pcb_trace_id: `escape:${job.key}:drop`,
    connection_name: job.connection.name,
    source_trace_id: job.connection.source_trace_id,
    connectsTo: [point.pcb_port_id].filter((id): id is string => Boolean(id)),
    route,
  }
  ctx.fanoutTraces.push(trace)
  copper.addTraces([trace], rules)
  ctx.handledKeys.add(job.key)
  return true
}
