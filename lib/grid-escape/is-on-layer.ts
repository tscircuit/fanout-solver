import type { EscapeCopper, LayerName } from "./grid-escape-types"

export function isOnLayer(o: EscapeCopper, layer: LayerName): boolean {
  return o.layers === null || o.layers.has(layer)
}
