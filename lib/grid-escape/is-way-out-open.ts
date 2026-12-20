import type {
  GridEscapePad,
  GridEscapePassContext,
  PadDrop,
} from "./grid-escape-types"
import { isOnLayer } from "./is-on-layer"
import { isOwnCopper } from "./is-own-copper"
import { isVia } from "./is-via"
import { pointToCopperDistance } from "./point-to-copper-distance"
import { segmentToCopperDistance } from "./segment-to-copper-distance"

const TOLERANCE_MM = 1e-6

/** How far around a way out's segment and via copper is looked up, in mm. */
const SEGMENT_LOOKUP_MM = 0.3
const VIA_LOOKUP_MM = 0.5

/** Whether a way out found earlier is still clear of other nets' copper. */
export function isWayOutOpen(
  ctx: GridEscapePassContext,
  params: { pad: GridEscapePad; way: PadDrop },
): boolean {
  const { pad, way } = params
  const { copper, rules } = ctx
  const own = new Set(pad.connectedTo ?? [])
  const layer = pad.layers[0]!
  const traceReach = rules.halfTraceWidth + rules.clearance - TOLERANCE_MM
  for (let k = 0; k + 1 < way.pts.length; k++) {
    const segment = { a: way.pts[k]!, b: way.pts[k + 1]! }
    const list = copper.nearSegment(segment, SEGMENT_LOOKUP_MM)
    if (
      list.some((index) => {
        const o = copper.items[index]!
        return (
          !isOwnCopper(o, own) &&
          isOnLayer(o, layer) &&
          segmentToCopperDistance(segment, o) < traceReach
        )
      })
    )
      return false
  }
  if (!way.goalNew) return true
  const { end } = way
  return copper.nearPoint(end, VIA_LOOKUP_MM).every((index) => {
    const o = copper.items[index]!
    const isHoleTooClose =
      isVia(o) && Math.hypot(o.cx - end.x, o.cy - end.y) < rules.viaHoleSpacing
    // The pad's own held via is the spot itself.
    if (isOwnCopper(o, own)) return !(isHoleTooClose && !o.held)
    if (isHoleTooClose) return false
    return (
      pointToCopperDistance(end, o) >=
      rules.viaRadius + rules.clearance - TOLERANCE_MM
    )
  })
}
