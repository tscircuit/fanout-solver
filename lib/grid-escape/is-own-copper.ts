import type { EscapeCopper, NetMemberId } from "./grid-escape-types"

/** Whether the copper names one of the `own` ids, so that it is on that net. */
export function isOwnCopper(
  o: EscapeCopper,
  own: ReadonlySet<NetMemberId>,
): boolean {
  return o.ids.some((id) => own.has(id))
}
