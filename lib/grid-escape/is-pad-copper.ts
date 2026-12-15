import type { EscapeCopper } from "./grid-escape-types"

/** Whether the copper is a pad: a land on some layers only. */
export function isPadCopper(o: EscapeCopper): boolean {
  return o.kind !== "seg" && o.layers !== null
}
