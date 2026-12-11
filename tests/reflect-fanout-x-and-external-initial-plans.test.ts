import { expect, test } from "bun:test"
import type { Obstacle, SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { reflectFanoutX } from "lib/reflect-fanout-x"
import { routeReservedSourceBusesSteps } from "lib/route-reserved-source-buses"
import type { FanoutRoutePlan, PreparedBus } from "lib/types"

test("reflectFanoutX mirrors requestedDirection, offCenterX, Set/Map obstacle identity, and routeReservedSourceBusesSteps preserves external initialPlans", () => {
  const pad0: Obstacle & { offCenterX?: number } = {
    type: "rect",
    center: { x: 0, y: 2 },
    offCenterX: 0.15,
    width: 0.3,
    height: 0.3,
    layers: ["top"],
    componentId: "U1",
    connectedTo: ["prior"],
  }
  const pad1: Obstacle = {
    type: "rect",
    center: { x: -1, y: 0 },
    width: 0.3,
    height: 0.3,
    layers: ["top"],
    componentId: "U1",
    connectedTo: ["left-sig"],
  }
  const reflectedInput: {
    pad: Obstacle & { offCenterX?: number }
    padSet: Set<Obstacle & { offCenterX?: number }>
    padMap: Map<Obstacle & { offCenterX?: number }, number>
    requestedDirection?: PreparedBus["requestedDirection"]
  } = {
    pad: pad0,
    padSet: new Set([pad0]),
    padMap: new Map([[pad0, 1]]),
    requestedDirection: "left",
  }
  const reflected = reflectFanoutX(reflectedInput)
  expect(reflected.requestedDirection).toBe("right")
  expect(reflected.pad.offCenterX).toBe(-0.15)
  expect(reflected.padSet.has(reflected.pad)).toBe(true)
  expect(reflected.padMap.get(reflected.pad)).toBe(1)

  const boundary = { minX: -4, maxX: 4, minY: -4, maxY: 4 }
  const priorSource = { x: 0, y: 2, layer: "top" }
  const priorTarget = { x: 0, y: 4, layer: "inner1" }
  const leftSource = { x: -1, y: 0, layer: "top" }
  const leftTarget = { x: -4, y: 0, layer: "inner2" }
  const leftConnection = {
    name: "left-sig",
    pointsToConnect: [leftSource, leftTarget],
  }
  const srj: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    bounds: boundary,
    obstacles: [pad0, pad1],
    connections: [
      {
        name: "prior",
        pointsToConnect: [priorSource, priorTarget],
      },
      leftConnection,
    ],
  }
  const initialPlan: FanoutRoutePlan = {
    busId: "TOP_BUS",
    connectionName: "prior",
    connectionIndex: 0,
    sourcePointIndex: 0,
    sourcePoint: priorSource,
    sourceObstacle: pad0,
    sourceLayer: "top",
    targetPoint: priorTarget,
    targetLayer: "inner1",
    termination: { type: "boundary" },
    direction: "up",
    exitEdge: "top",
    exitPoint: { x: 0, y: 4 },
    trace: {
      type: "pcb_trace",
      pcb_trace_id: "prior_trace",
      connection_name: "prior",
      route: [
        { route_type: "wire", x: 0, y: 2, width: 0.1, layer: "top" },
        {
          route_type: "via",
          x: 0,
          y: 2.5,
          from_layer: "top",
          to_layer: "inner1",
        },
        { route_type: "wire", x: 0, y: 2.5, width: 0.1, layer: "inner1" },
        { route_type: "wire", x: 0, y: 4, width: 0.1, layer: "inner1" },
      ],
    },
    segments: [
      {
        start: { x: 0, y: 2 },
        end: { x: 0, y: 2.5 },
        width: 0.1,
        layer: "top",
      },
      {
        start: { x: 0, y: 2.5 },
        end: { x: 0, y: 4 },
        width: 0.1,
        layer: "inner1",
      },
    ],
    via: {
      center: { x: 0, y: 2.5 },
      diameter: 0.25,
      holeDiameter: 0.12,
      fromLayer: "top",
      toLayer: "inner1",
      spanLayers: ["top", "inner1", "inner2", "bottom"],
    },
    length: 2,
  }
  const leftBus: PreparedBus = {
    busId: "LEFT_BUS",
    componentId: "U1",
    componentObstacles: [pad0, pad1],
    componentBounds: { minX: -1.15, maxX: 0.15, minY: -0.15, maxY: 2.15 },
    sharedBoundary: boundary,
    xCoordinates: [-1],
    yCoordinates: [0],
    pitchX: 0.65,
    pitchY: 0.65,
    direction: "left",
    requestedDirection: "left",
    exitEdge: "left",
    preferredExit: "left",
    allowedLayers: ["top", "inner2"],
    termination: { type: "boundary" },
    connections: [
      {
        connection: leftConnection,
        connectionIndex: 1,
        sourcePointIndex: 0,
        sourcePoint: leftSource,
        sourceLayer: "top",
        sourceObstacle: pad1,
        targetPoint: leftTarget,
      },
    ],
  }
  const steps = routeReservedSourceBusesSteps({
    srj,
    buses: [leftBus],
    initialPlans: [initialPlan],
    sourceEscapes: [
      {
        connectionIndex: 1,
        connectionName: "left-sig",
        segments: [
          {
            start: { x: -1, y: 0 },
            end: { x: -1.4, y: 0 },
            width: 0.1,
            layer: "top",
          },
        ],
        via: {
          center: { x: -1.4, y: 0 },
          diameter: 0.25,
          holeDiameter: 0.12,
          fromLayer: "top",
          toLayer: "inner2",
          spanLayers: ["top", "inner1", "inner2", "bottom"],
        },
      },
    ],
    targetLayerByBusId: new Map([["LEFT_BUS", "inner2"]]),
    layerNames: ["top", "inner1", "inner2", "bottom"],
    traceWidth: 0.1,
    viaDiameter: 0.25,
    viaHoleDiameter: 0.12,
    clearance: 0.1,
    compactBusTracks: false,
    allowBlindAndBuriedVias: false,
  })
  let step = steps.next()
  while (!step.done) step = steps.next()

  expect(step.value).toHaveLength(2)
  expect(step.value?.[0]).toBe(initialPlan)
  expect(step.value?.[1]?.sourceObstacle).toBe(pad1)
})
