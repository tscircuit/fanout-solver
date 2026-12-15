import type { EscapeCopper } from "./grid-escape-types"

/** A via: round copper on every layer. */
export function isVia(o: EscapeCopper): boolean {
  return o.kind === "circle" && o.layers === null
}
