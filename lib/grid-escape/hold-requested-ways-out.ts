import { findWayOut } from "./find-way-out"
import { getWaitingPadKey } from "./get-waiting-pad-key"
import { getWaitingPads } from "./get-waiting-pads"
import type { GridEscapePassContext } from "./grid-escape-types"
import { layDropCopper } from "./lay-drop-copper"

/** Holds the first way out of every pad in `ctx.keepOpen` before anything is
 * laid. */
export function holdRequestedWaysOut(ctx: GridEscapePassContext): void {
  if (!ctx.keepOpen.size) return
  for (const pad of getWaitingPads(ctx)) {
    if (!ctx.keepOpen.has(getWaitingPadKey(pad))) continue
    const way = findWayOut(ctx, pad)
    ctx.wayOutByPad.set(pad, way)
    if (way)
      layDropCopper(ctx, {
        drop: way,
        layer: pad.layers[0]!,
        ids: pad.connectedTo ?? [],
        held: true,
      })
  }
}
