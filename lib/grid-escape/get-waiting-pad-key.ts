import type { GridEscapePad, WaitingPadKey } from "./grid-escape-types"

export function getWaitingPadKey(pad: GridEscapePad): WaitingPadKey {
  return `${pad.connectedTo?.[0]}@${pad.center.x.toFixed(3)},${pad.center.y.toFixed(3)},${pad.layers[0]}`
}
