import type {
  GridEscapePassContext,
  LayerName,
  NetMemberId,
  PadDrop,
} from "./grid-escape-types"

/** Adds a drop's segments, and its via when new, to the copper. `held` marks
 * a way out that is only kept free. */
export function layDropCopper(
  ctx: GridEscapePassContext,
  params: {
    drop: PadDrop
    layer: LayerName
    ids: NetMemberId[]
    held: boolean
  },
): void {
  const { drop, layer, ids, held } = params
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
