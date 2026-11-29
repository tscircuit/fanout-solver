import { expect, test } from "bun:test"
import { sourceOriginRouteIsSelfClear } from "lib/source-origin-route-self-clear"
import type {
  FanoutSimplifiedPcbTrace,
  SimpleRouteJsonWithFanoutPlanes,
} from "lib/types"
import { validateRoutedCopperDrc } from "lib/validate-routed-copper-drc"

test("rejects distinct inner-layer runs that cross or violate clearance on their own net", () => {
  const rules = {
    topZ: 0,
    traceWidth: 0.1,
    viaDiameter: 0.3,
    clearance: 0.1,
  }
  const toPoints = (coordinates: Array<[number, number, number]>) =>
    coordinates.map(([x, y, z]) => ({ x, y, z }))

  const innerCrossing = toPoints([
    [-2, 0, 0],
    [-1.5, 0, 0],
    [-1.5, 0, 1],
    [0, 0, 1],
    [0, 0, 2],
    [0.5, 0.5, 2],
    [0.5, 1, 2],
    [0, 1.5, 2],
    [-0.5, 1.5, 2],
    [-1, 1, 2],
    [-1, 1, 1],
    [-1, -1, 1],
    [-1, -1, 0],
    [2, -1, 0],
  ])

  const layerNames = ["top", "inner1", "inner2", "bottom"]
  const route: FanoutSimplifiedPcbTrace["route"] = []
  for (const [index, point] of innerCrossing.entries()) {
    const previous = innerCrossing[index - 1]
    const fromLayer = previous ? layerNames[previous.z] : undefined
    const currentLayer = layerNames[point.z] ?? "top"
    if (previous && fromLayer && previous.z !== point.z) {
      route.push({
        route_type: "via",
        x: point.x,
        y: point.y,
        from_layer: fromLayer,
        to_layer: currentLayer,
        via_diameter: rules.viaDiameter,
        via_hole_diameter: 0.15,
      })
    }
    route.push({
      route_type: "wire",
      x: point.x,
      y: point.y,
      layer: currentLayer,
      width: rules.traceWidth,
    })
  }

  const srj: SimpleRouteJsonWithFanoutPlanes = {
    bounds: { minX: -3, maxX: 3, minY: -3, maxY: 3 },
    layerCount: 4,
    minTraceWidth: rules.traceWidth,
    obstacles: [],
    connections: [
      {
        name: "signal",
        pointsToConnect: [
          { x: -2, y: 0, layer: "top" },
          { x: 2, y: -1, layer: "top" },
        ],
      },
    ],
  }

  expect(
    validateRoutedCopperDrc({
      inputSrj: srj,
      routedSrj: {
        ...srj,
        traces: [
          {
            type: "pcb_trace",
            pcb_trace_id: "signal",
            connection_name: "signal",
            route,
          },
        ],
      },
      clearance: rules.clearance,
      allowBlindAndBuriedVias: false,
    }),
  ).toMatchObject({ valid: true, checkedViaCount: 4, issues: [] })

  expect(
    sourceOriginRouteIsSelfClear({ ...rules, points: innerCrossing }),
  ).toBe(false)

  const innerClearanceViolation = toPoints([
    [-2, 0, 0],
    [-1.5, 0, 0],
    [-1.5, 0, 1],
    [0, 0, 1],
    [0, 0, 2],
    [0, 2, 2],
    [-1, 2, 2],
    [-1, 1, 2],
    [-1, 1, 1],
    [-1, 0.15, 1],
    [-0.5, 0.15, 1],
    [-0.5, 1, 1],
    [-0.5, 1, 0],
    [2, 1, 0],
  ])
  expect(
    sourceOriginRouteIsSelfClear({ ...rules, points: innerClearanceViolation }),
  ).toBe(false)

  const innerClear = toPoints([
    [-2, 0, 0],
    [-1.5, 0, 0],
    [-1.5, 0, 1],
    [-0.5, 0, 1],
    [-0.5, 0, 2],
    [0.5, 0, 2],
    [0.5, 0, 1],
    [1.5, 0, 1],
    [1.5, 0, 0],
    [2.5, 0, 0],
  ])
  expect(sourceOriginRouteIsSelfClear({ ...rules, points: innerClear })).toBe(
    true,
  )
})
