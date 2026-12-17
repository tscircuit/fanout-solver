import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { buildOutputSimpleRouteJson } from "lib/build-output"
import { fanoutPlansAreClear } from "lib/route-bus"
import { validateRoutedCopperDrc } from "lib/validate-routed-copper-drc"
import { visualizeSimpleRouteJson } from "lib/visualize-simple-route-json"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import type { AssignmentAttempt } from "lib/types"
import { prepareFanoutBuses } from "lib/prepare-buses"
import { routeBus } from "lib/route-bus"
import { routeRemainingPlaneBuses } from "lib/route-remaining-plane-buses"
test("plane repair rechecks cached clearance when same-net merging becomes allowed", async (): Promise<void> => {
  const srj: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaEdgeToPadEdgeClearance: 0.1,
    bounds: { minX: -1.5, maxX: 1.5, minY: -1.5, maxY: 1.5 },
    connections: [
      {
        name: "PWR_A",
        netConnectionName: "VCC",
        pointsToConnect: [{ x: 0, y: 0, layer: "top", pointId: "source" }],
      },
    ],
    obstacles: [
      {
        type: "rect",
        componentId: "U1",
        center: { x: 0, y: 0 },
        width: 0.2,
        height: 0.2,
        layers: ["top"],
        connectedTo: ["PWR_A", "source"],
      },
      {
        type: "rect",
        componentId: "U2",
        center: { x: 0, y: 0 },
        width: 3,
        height: 3,
        layers: ["bottom"],
        connectedTo: ["VCC", "bottom_pad"],
      },
    ],
  }
  const bus = prepareFanoutBuses(srj, {
    buses: [
      {
        busId: "POWER",
        sourceComponentId: "U1",
        connectionNames: ["PWR_A"],
        direction: "right",
        termination: { type: "plane", layer: "bottom" },
      },
    ],
    sharedBoundary: srj.bounds,
  })[0]!
  const params = {
    srj,
    bus,
    targetLayer: "bottom",
    acceptedPlans: [],
    layerNames: ["top", "bottom"],
    traceWidth: 0.1,
    viaDiameter: 0.3,
    viaHoleDiameter: 0.1,
    clearance: 0.1,
    compactBusTracks: true,
    allowBlindAndBuriedVias: false,
    staticClearanceCache: new Map(),
  }
  const ordinary = routeBus(params)
  expect(ordinary).toBeNull()
  expect([...params.staticClearanceCache.values()]).toContain(false)
  const attempt: AssignmentAttempt = {
    plans: [],
    summary: {
      assignmentIndex: 0,
      busLayerAssignments: { POWER: "bottom" },
      routedBusCount: 0,
      routedConnectionCount: 0,
      failedBusIds: ["POWER"],
      score: 1100000,
    },
    outputSrj: srj,
  }
  const warm = routeRemainingPlaneBuses({ ...params, buses: [bus], attempt })
  const cold = routeRemainingPlaneBuses({
    ...params,
    buses: [bus],
    attempt,
    staticClearanceCache: new Map(),
  })
  expect(cold.summary.routedConnectionCount).toBe(1)
  expect(warm.plans).toEqual(cold.plans)
  expect(warm.summary.failedBusIds).toEqual([])
  expect(
    fanoutPlansAreClear({
      plans: warm.plans,
      srj,
      sharedBoundary: srj.bounds,
      clearance: 0.1,
      allowBlindAndBuriedVias: false,
      allowSameNetMerges: true,
      allowSameNetPlaneMerges: true,
    }),
  ).toBe(true)
  const output = buildOutputSimpleRouteJson({
    inputSrj: srj,
    plans: warm.plans,
    layerNames: params.layerNames,
  })
  expect(
    validateRoutedCopperDrc({
      inputSrj: srj,
      routedSrj: output,
      clearance: 0.1,
    }).valid,
  ).toBe(true)
  await expect(
    getSvgFromGraphicsObject(visualizeSimpleRouteJson(output)),
  ).toMatchSvgSnapshot(import.meta.path)
})
