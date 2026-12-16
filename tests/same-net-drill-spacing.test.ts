import { expect, test } from "bun:test"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import type { FanoutRoutePlan } from "lib/types"
import { planIsStaticallyClear } from "lib/route-bus/plan-static-clearance"
import { planIsClearOfPlans } from "lib/route-bus/plan-mutual-clearance"
import { getRoutedTraceCopper } from "lib/get-routed-trace-copper"

test("same-net copper merging preserves drill clearance and exact barrel reuse", () => {
  const sourcePoint = { x: 0, y: 0, layer: "top", pointId: "ground_pad" }
  const sourceObstacle = {
    type: "rect" as const,
    center: { x: 0, y: 0 },
    width: 0.6,
    height: 0.6,
    layers: ["top"],
    connectedTo: ["GND_A", "GND"],
  }
  const via = {
    center: { x: 0, y: 0 },
    diameter: 0.3,
    holeDiameter: 0.1,
    fromLayer: "top",
    toLayer: "inner1",
    spanLayers: ["top", "inner1", "inner2", "bottom"],
  }
  const plan: FanoutRoutePlan = {
    busId: "ground",
    connectionName: "GND_A",
    connectionIndex: 0,
    sourcePointIndex: 0,
    sourcePoint,
    sourceObstacle,
    sourceLayer: "top",
    targetPoint: { x: 0, y: 0, layer: "inner1" },
    targetLayer: "inner1",
    termination: { type: "plane", layer: "inner1" },
    direction: "right",
    exitPoint: { x: 0, y: 0 },
    trace: {
      type: "pcb_trace",
      pcb_trace_id: "new_ground",
      connection_name: "GND_A",
      route: [],
    },
    segments: [],
    via,
    length: 0,
  }
  const input: SimpleRouteJson & { allowViaInPad: boolean } = {
    layerCount: 4,
    minTraceWidth: 0.1,
    allowViaInPad: true,
    minViaHoleEdgeToViaHoleEdgeClearance: 0.2,
    bounds: { minX: -1, maxX: 1, minY: -1, maxY: 1 },
    obstacles: [sourceObstacle],
    connections: [
      {
        name: "GND_A",
        netConnectionName: "GND",
        pointsToConnect: [sourcePoint],
      },
      {
        name: "GND_B",
        netConnectionName: "GND",
        pointsToConnect: [{ x: 0.25, y: 0, layer: "bottom" }],
      },
    ],
    traces: [
      {
        type: "pcb_trace",
        pcb_trace_id: "supplied_ground",
        connection_name: "GND_B",
        route: [
          {
            route_type: "via",
            x: 0.25,
            y: 0,
            from_layer: "top",
            to_layer: "bottom",
            via_diameter: 0.3,
            via_hole_diameter: 0.1,
          },
        ],
      },
    ],
  }
  const staticParams = {
    plan,
    srj: input,
    sharedBoundary: input.bounds,
    clearance: 0.1,
    allowBlindAndBuriedVias: false,
    allowSameNetMerges: true,
  }
  expect(planIsStaticallyClear(staticParams)).toBe(false)
  const otherPlan = {
    ...plan,
    connectionName: "GND_B",
    via: { ...via, center: { x: 0.25, y: 0 } },
  }
  const mutualParams = {
    plan,
    otherPlans: [otherPlan],
    srj: input,
    clearance: 0.1,
    allowSameNetMerges: true,
  }
  expect(planIsClearOfPlans(mutualParams)).toBe(false)
  const fixedVia = input.traces![0]!.route[0]!
  if (fixedVia.route_type !== "via") throw new Error("Expected supplied via")
  fixedVia.x = 0
  expect(planIsStaticallyClear(staticParams)).toBe(true)
  otherPlan.via.center.x = 0
  expect(planIsClearOfPlans(mutualParams)).toBe(true)
  // Core represents standalone plated vias as multilayer circular obstacles.
  // Their same-net copper must not permit another drill through the annulus.
  const standaloneBarrelInput = {
    ...input,
    traces: [],
    obstacles: [
      sourceObstacle,
      {
        type: "rect" as const,
        shape: "circle" as const,
        center: { x: 0.25, y: 0 },
        width: 0.3,
        height: 0.3,
        layers: ["top", "inner1", "inner2", "bottom"],
        connectedTo: ["GND"],
      },
    ],
  }
  expect(
    planIsStaticallyClear({ ...staticParams, srj: standaloneBarrelInput }),
  ).toBe(false)
  standaloneBarrelInput.obstacles[1]!.center.x = 0.4
  expect(
    planIsStaticallyClear({ ...staticParams, srj: standaloneBarrelInput }),
  ).toBe(true)
  const defaultHoleTrace = structuredClone(input.traces![0]!)
  const defaultHoleVia = defaultHoleTrace.route[0]!
  if (defaultHoleVia.route_type !== "via") throw new Error("Expected via")
  delete defaultHoleVia.via_hole_diameter
  expect(
    getRoutedTraceCopper(input, defaultHoleTrace).vias[0]!.holeDiameter,
  ).toBe(0.15)
})
