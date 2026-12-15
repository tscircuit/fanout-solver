import type {
  GridEscapePad,
  GridEscapePassContext,
  PadDrop,
} from "./grid-escape-types"
import { searchPadDrop } from "./search-pad-drop"

/** The nearest way out of a waiting pad as the copper stands. */
export function findWayOut(
  ctx: GridEscapePassContext,
  pad: GridEscapePad,
): PadDrop | null {
  return searchPadDrop(ctx, {
    point: { x: pad.center.x, y: pad.center.y, layer: pad.layers[0]! },
    pad,
    own: new Set(pad.connectedTo ?? []),
  })
}
