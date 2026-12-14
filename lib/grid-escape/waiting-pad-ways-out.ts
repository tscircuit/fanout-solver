import {
  hasSourceNet,
  isPadUnderInputCopper,
} from "./create-grid-escape-pass-context"
import {
  isOnLayer,
  isVia,
  pointToCopperDistance,
  segmentToCopperDistance,
} from "./escape-copper-geometry"
import type {
  EscapeCopper,
  GridEscapePad,
  GridEscapePassContext,
  PadDrop,
} from "./grid-escape-types"
import { searchPadDrop } from "./search-pad-drop"

const TOLERANCE_MM = 1e-6

/** How far around a way out's segment and via copper is looked up, in mm. */
const SEGMENT_LOOKUP_MM = 0.3
const VIA_LOOKUP_MM = 0.5

/**
 * Pads that wait for a later request: single-layer pads on an escape layer
 * with a net, that are not a point of this request and not yet under copper.
 * Pads of a planned ball grid are kept open by the lattice plan itself.
 */
export function getWaitingPads(ctx: GridEscapePassContext): GridEscapePad[] {
  if (ctx.waitingPads) return ctx.waitingPads
  const requestPoints = new Set(
    ctx.connections.flatMap((connection) =>
      connection.pointsToConnect.map(
        (point) => `${point.x.toFixed(4)},${point.y.toFixed(4)},${point.layer}`,
      ),
    ),
  )
  ctx.waitingPads = (ctx.input.obstacles as GridEscapePad[]).filter((pad) => {
    if (
      !pad.componentId ||
      ctx.grids.has(pad.componentId) ||
      pad.layers.length !== 1 ||
      !ctx.escapeLayers.includes(pad.layers[0]!) ||
      pad.isFanoutSourceKeepout
    )
      return false
    if (!hasSourceNet(pad)) return false
    if (
      requestPoints.has(
        `${pad.center.x.toFixed(4)},${pad.center.y.toFixed(4)},${pad.layers[0]}`,
      )
    )
      return false
    return !isPadUnderInputCopper(ctx, pad)
  })
  return ctx.waitingPads
}

export function getWaitingPadKey(pad: GridEscapePad): string {
  return `${pad.connectedTo?.[0]}@${pad.center.x.toFixed(3)},${pad.center.y.toFixed(3)},${pad.layers[0]}`
}

/** The nearest way out of a waiting pad as the copper stands. */
export function findWayOut(
  ctx: GridEscapePassContext,
  pad: GridEscapePad,
): PadDrop | null {
  return searchPadDrop(
    ctx,
    { x: pad.center.x, y: pad.center.y, layer: pad.layers[0]! },
    pad,
    new Set(pad.connectedTo ?? []),
  )
}

/** Whether a way out found earlier is still clear of other nets' copper. */
export function isWayOutOpen(
  ctx: GridEscapePassContext,
  pad: GridEscapePad,
  way: PadDrop,
): boolean {
  const { copper, rules } = ctx
  const own = new Set(pad.connectedTo ?? [])
  const layer = pad.layers[0]!
  const isOther = (o: EscapeCopper) => !o.ids.some((id) => own.has(id))
  const traceReach = rules.halfTraceWidth + rules.clearance - TOLERANCE_MM
  for (let k = 0; k + 1 < way.pts.length; k++) {
    const a = way.pts[k]!
    const b = way.pts[k + 1]!
    const list = copper.near(
      Math.min(a.x, b.x) - SEGMENT_LOOKUP_MM,
      Math.min(a.y, b.y) - SEGMENT_LOOKUP_MM,
      Math.max(a.x, b.x) + SEGMENT_LOOKUP_MM,
      Math.max(a.y, b.y) + SEGMENT_LOOKUP_MM,
    )
    if (
      list.some((index) => {
        const o = copper.items[index]!
        return (
          isOther(o) &&
          isOnLayer(o, layer) &&
          segmentToCopperDistance(a, b, o) < traceReach
        )
      })
    )
      return false
  }
  if (!way.goalNew) return true
  const { end } = way
  return copper
    .near(
      end.x - VIA_LOOKUP_MM,
      end.y - VIA_LOOKUP_MM,
      end.x + VIA_LOOKUP_MM,
      end.y + VIA_LOOKUP_MM,
    )
    .every((index) => {
      const o = copper.items[index]!
      const isHoleTooClose =
        isVia(o) &&
        Math.hypot(o.cx - end.x, o.cy - end.y) < rules.viaHoleSpacing
      // The pad's own held via is the spot itself.
      if (!isOther(o)) return !(isHoleTooClose && !o.held)
      if (isHoleTooClose) return false
      return (
        pointToCopperDistance(end.x, end.y, o) >=
        rules.viaRadius + rules.clearance - TOLERANCE_MM
      )
    })
}

/** Adds a drop's segments, and its via when new, to the copper. `held` marks
 * a way out that is only kept free. */
export function layDropCopper(
  ctx: GridEscapePassContext,
  drop: PadDrop,
  layer: string,
  ids: string[],
  held: boolean,
): void {
  for (let k = 0; k + 1 < drop.pts.length; k++) {
    const a = drop.pts[k]!
    const b = drop.pts[k + 1]!
    if (a.x !== b.x || a.y !== b.y)
      ctx.copper.add({
        kind: "seg",
        held,
        layers: new Set([layer]),
        ids,
        cx: (a.x + b.x) / 2,
        cy: (a.y + b.y) / 2,
        w: 0,
        h: 0,
        r: ctx.rules.halfTraceWidth,
        a: { x: a.x, y: a.y },
        b: { x: b.x, y: b.y },
      })
  }
  if (drop.goalNew)
    ctx.copper.add({
      kind: "circle",
      held,
      layers: null,
      ids,
      cx: drop.end.x,
      cy: drop.end.y,
      w: 0,
      h: 0,
      r: ctx.rules.viaRadius,
    })
}

/** Holds the first way out of every pad in `ctx.keepOpen` before anything is
 * laid. */
export function holdRequestedWaysOut(ctx: GridEscapePassContext): void {
  if (!ctx.keepOpen.size) return
  for (const pad of getWaitingPads(ctx)) {
    if (!ctx.keepOpen.has(getWaitingPadKey(pad))) continue
    const way = findWayOut(ctx, pad)
    ctx.wayOutByPad.set(pad, way)
    if (way)
      layDropCopper(ctx, way, pad.layers[0]!, pad.connectedTo ?? [], true)
  }
}
