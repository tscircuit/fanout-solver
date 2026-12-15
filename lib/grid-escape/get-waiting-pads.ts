import type {
  GridEscapePad,
  GridEscapePassContext,
  PositionKey,
} from "./grid-escape-types"
import { isPadUnderInputCopper } from "./is-pad-under-input-copper"

/**
 * Pads that wait for a later request: single-layer pads on an escape layer
 * with a net, that are not a point of this request and not yet under copper.
 * Pads of a planned ball grid are kept open by the lattice plan itself.
 */
export function getWaitingPads(ctx: GridEscapePassContext): GridEscapePad[] {
  if (ctx.waitingPads) return ctx.waitingPads
  const requestPoints = new Set<PositionKey>(
    ctx.connections.flatMap((connection) =>
      connection.pointsToConnect.map(
        (point) => `${point.x.toFixed(4)},${point.y.toFixed(4)},${point.layer}`,
      ),
    ),
  )
  ctx.waitingPads = ctx.inputPads.filter((pad) => {
    if (
      !pad.componentId ||
      ctx.grids.has(pad.componentId) ||
      pad.layers.length !== 1 ||
      !ctx.escapeLayers.includes(pad.layers[0]!) ||
      pad.isFanoutSourceKeepout
    )
      return false
    if (!ctx.padNets.hasNetToJoin(pad)) return false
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
