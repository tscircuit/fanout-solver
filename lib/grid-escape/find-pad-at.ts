import type {
  ComponentId,
  GridEscapePad,
  GridEscapePassContext,
  GridEscapePoint,
} from "./grid-escape-types"

/** Positions closer than this, in mm, are the same. */
const SAME_POSITION_MM = 1e-6

/** The component pad centred on a point, on the point's layer. */
export function findPadAt(
  ctx: GridEscapePassContext,
  point: GridEscapePoint,
): { componentId: ComponentId; pad: GridEscapePad } | null {
  for (const [componentId, pads] of ctx.padsByComponentId)
    for (const pad of pads)
      if (
        pad.layers.includes(point.layer) &&
        Math.hypot(pad.center.x - point.x, pad.center.y - point.y) <
          SAME_POSITION_MM
      )
        return { componentId, pad }
  return null
}
