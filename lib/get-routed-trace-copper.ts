import type {
  SimpleRouteJson,
  SimplifiedPcbTrace,
} from "@tscircuit/capacity-autorouter"
import { getCopperLayerNames, getRouteViaSpanLayers } from "./layer-names"
import { getCopperReach } from "./get-copper-reach"
import type { Bounds, Point2D, RoutedSegment } from "./types"

export interface RoutedTraceVia {
  center: Point2D
  diameter: number
  spanLayers: string[]
}

export interface RoutedTraceCopper {
  trace: SimplifiedPcbTrace
  connectionName: string
  segments: RoutedSegment[]
  vias: RoutedTraceVia[]
}

export function getRoutedTraceCopper(
  srj: SimpleRouteJson,
  trace: SimplifiedPcbTrace,
  allowBlindAndBuriedVias = true,
): RoutedTraceCopper {
  const layerNames = getCopperLayerNames(srj.layerCount)
  const segments: RoutedSegment[] = []
  const vias: RoutedTraceVia[] = []
  let previousWire:
    | Extract<SimplifiedPcbTrace["route"][number], { route_type: "wire" }>
    | undefined

  for (const routePoint of trace.route) {
    if (routePoint.route_type === "via") {
      vias.push({
        center: { x: routePoint.x, y: routePoint.y },
        diameter:
          routePoint.via_diameter ??
          srj.minViaPadDiameter ??
          srj.min_via_pad_diameter ??
          srj.minViaDiameter ??
          srj.minTraceWidth,
        spanLayers: getRouteViaSpanLayers({
          fromLayer: routePoint.from_layer,
          toLayer: routePoint.to_layer,
          layers:
            "layers" in routePoint && Array.isArray(routePoint.layers)
              ? (routePoint.layers as string[])
              : undefined,
          layerNames,
          allowBlindAndBuriedVias,
        }),
      })
      previousWire = undefined
      continue
    }

    if (routePoint.route_type !== "wire") {
      previousWire = undefined
      continue
    }

    if (
      previousWire?.layer === routePoint.layer &&
      (previousWire.x !== routePoint.x || previousWire.y !== routePoint.y)
    ) {
      segments.push({
        start: { x: previousWire.x, y: previousWire.y },
        end: { x: routePoint.x, y: routePoint.y },
        width: Math.max(previousWire.width, routePoint.width),
        layer: routePoint.layer,
      })
    }
    previousWire = routePoint
  }

  return {
    trace,
    connectionName: trace.connection_name,
    segments,
    vias,
  }
}

const suppliedCopperCache = new WeakMap<
  SimpleRouteJson,
  {
    traces: SimpleRouteJson["traces"]
    byViaRule: Map<boolean, readonly RoutedTraceCopper[]>
  }
>()

/**
 * The copper of a request's supplied traces. Clearance checks read it for
 * every candidate plan, so it is extracted once and kept until the request's
 * trace list is replaced.
 */
export function getSuppliedTraceCopper(
  srj: SimpleRouteJson,
  allowBlindAndBuriedVias: boolean,
): readonly RoutedTraceCopper[] {
  let cached = suppliedCopperCache.get(srj)
  if (!cached || cached.traces !== srj.traces) {
    cached = { traces: srj.traces, byViaRule: new Map() }
    suppliedCopperCache.set(srj, cached)
  }
  let copper = cached.byViaRule.get(allowBlindAndBuriedVias)
  if (!copper) {
    copper = getAllRoutedTraceCopper(srj, allowBlindAndBuriedVias)
    cached.byViaRule.set(allowBlindAndBuriedVias, copper)
  }
  return copper
}

const traceCopperReachCache = new WeakMap<
  RoutedTraceCopper,
  Bounds | undefined
>()

/** The reach of one trace's copper, computed on its first read. */
export function getRoutedTraceCopperReach(
  copper: RoutedTraceCopper,
): Bounds | undefined {
  if (!traceCopperReachCache.has(copper)) {
    traceCopperReachCache.set(
      copper,
      getCopperReach(copper.segments, copper.vias),
    )
  }
  return traceCopperReachCache.get(copper)
}

export function getAllRoutedTraceCopper(
  srj: SimpleRouteJson,
  allowBlindAndBuriedVias = true,
): RoutedTraceCopper[] {
  return (srj.traces ?? []).map((trace) =>
    getRoutedTraceCopper(srj, trace, allowBlindAndBuriedVias),
  )
}
