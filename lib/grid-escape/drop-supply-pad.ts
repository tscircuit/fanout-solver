import { findWayOut } from "./find-way-out"
import { getWaitingPadKey } from "./get-waiting-pad-key"
import { getWaitingPads } from "./get-waiting-pads"
import type {
  GridEscapePad,
  GridEscapePassContext,
  GridEscapeRoutePoint,
  GridEscapeTrace,
  NetMemberId,
  PadDrop,
  SupplyDropJob,
} from "./grid-escape-types"
import { isWayOutOpen } from "./is-way-out-open"
import { layDropCopper } from "./lay-drop-copper"
import { PAD_DROP_REACH_MM } from "./pad-drop-reach-mm"
import { searchPadDrop } from "./search-pad-drop"

/**
 * Drops a supply pad to a through via on its plane: the nearest spot where a
 * via fits, or a via its net already has. A pad that waits for a later
 * request keeps its own way out: a drop that closes the last one is laid
 * again around it, and stands as it was where no other fits (the pad is then
 * recorded in `ctx.closedWaitingPadKeys`). A held way out stays held, so
 * the drop is laid again at most once per waiting pad. False when the pad
 * has no drop.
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
  let drop = searchPadDrop(ctx, { point, pad: ball.pad, own })
  if (!drop) return false
  const ids = [
    job.connection.name,
    point.pcb_port_id,
    job.connection.source_trace_id,
  ].filter((id): id is NetMemberId => Boolean(id))

  while (true) {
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
    layDropCopper(ctx, { drop, layer, ids, held: false })
    const walled: GridEscapePad[] = []
    for (const pad of nearPads) {
      const way = ctx.wayOutByPad.get(pad)
      if (!way || isWayOutOpen(ctx, { pad, way })) continue
      const other = findWayOut(ctx, pad)
      if (other) ctx.wayOutByPad.set(pad, other)
      else walled.push(pad)
    }
    copper.removeFrom(mark)
    if (!walled.length) break
    // Hold the ways out of the walled pads and search again around them.
    for (const pad of walled) {
      const before: PadDrop = ctx.wayOutByPad.get(pad)!
      let way: PadDrop | null = before
      if (!isWayOutOpen(ctx, { pad, way: before })) way = findWayOut(ctx, pad)
      ctx.wayOutByPad.set(pad, way)
      if (way)
        layDropCopper(ctx, {
          drop: way,
          layer: pad.layers[0]!,
          ids: pad.connectedTo ?? [],
          held: true,
        })
    }
    const again = searchPadDrop(ctx, { point, pad: ball.pad, own })
    if (!again) {
      copper.removeFrom(mark)
      for (const pad of walled) {
        ctx.wayOutByPad.set(pad, null)
        ctx.closedWaitingPadKeys.add(getWaitingPadKey(pad))
      }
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
