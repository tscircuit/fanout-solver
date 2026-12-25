import type { GridEscapePad, GridEscapePassContext } from "./grid-escape-types"

/** True when routed copper of the request already sits on the pad. */
export function isPadUnderInputCopper(
  ctx: GridEscapePassContext,
  pad: GridEscapePad,
): boolean {
  return ctx.inputTraces.some((trace) =>
    (trace.route ?? []).some(
      (point) =>
        point.route_type !== "jumper" &&
        point.route_type !== "through_obstacle" &&
        ((point.route_type === "wire" && point.layer === pad.layers[0]) ||
          point.route_type === "via") &&
        Math.abs(point.x - pad.center.x) <= pad.width / 2 + 1e-6 &&
        Math.abs(point.y - pad.center.y) <= pad.height / 2 + 1e-6,
    ),
  )
}
