import { expect, test } from "bun:test"
import type { Obstacle, SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { buildOutputSimpleRouteJson } from "lib/build-output"
import {
  connectionsShareElectricalNet,
  obstacleSharesElectricalNet,
} from "lib/net-identity"

test("propagates electrical net identity across supplied bridge traces and plane-terminated output traces", () => {
  const bridgedVia: Obstacle = {
    obstacleId: "via-on-bridge-trace",
    type: "rect",
    center: { x: 1, y: 0 },
    width: 0.3,
    height: 0.3,
    layers: ["top", "bottom"],
    connectedTo: ["bridge_trace_ab"],
  }
  const padB: Obstacle = {
    obstacleId: "pad-b1",
    type: "rect",
    center: { x: 2, y: 0 },
    width: 0.3,
    height: 0.3,
    layers: ["top"],
    connectedTo: ["conn_b", "pt_b1"],
  }
  const bridgedSrj: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    bounds: { minX: -5, maxX: 5, minY: -5, maxY: 5 },
    obstacles: [bridgedVia, padB],
    connections: [
      {
        name: "conn_a",
        pointsToConnect: [
          { x: 0, y: 0, layer: "top", pointId: "pt_a1" },
          { x: 0, y: 1, layer: "top", pointId: "pt_a2" },
        ],
      },
      {
        name: "conn_b",
        pointsToConnect: [
          { x: 2, y: 0, layer: "top", pointId: "pt_b1" },
          { x: 2, y: 1, layer: "top", pointId: "pt_b2" },
        ],
      },
    ],
    traces: [
      {
        type: "pcb_trace",
        pcb_trace_id: "bridge_trace_ab",
        connection_name: "conn_a",
        connectsTo: ["pt_b1"],
        route: [
          { route_type: "wire", x: 0, y: 0, width: 0.1, layer: "top" },
          { route_type: "wire", x: 2, y: 0, width: 0.1, layer: "top" },
        ],
      },
    ],
  }

  expect(connectionsShareElectricalNet(bridgedSrj, "conn_a", "conn_b")).toBe(
    true,
  )
  expect(obstacleSharesElectricalNet(bridgedSrj, padB, "conn_a")).toBe(true)
  expect(obstacleSharesElectricalNet(bridgedSrj, bridgedVia, "conn_b")).toBe(
    true,
  )

  const gndPadA: Obstacle = {
    obstacleId: "gnd-pad-a",
    type: "rect",
    center: { x: -1, y: 0 },
    width: 0.3,
    height: 0.3,
    layers: ["top"],
    connectedTo: ["GND_A", "subcircuit_connectivity_map_key_gnd"],
  }
  const gndPadB: Obstacle = {
    obstacleId: "gnd-pad-b",
    type: "rect",
    center: { x: 1, y: 0 },
    width: 0.3,
    height: 0.3,
    layers: ["top"],
    connectedTo: ["GND_B", "subcircuit_connectivity_map_key_gnd"],
  }
  const gndSourcePoint = { x: -1, y: 0, layer: "top", pointId: "gnd_pt_a" }
  const gndTargetPoint = {
    x: -1,
    y: 0,
    layer: "inner1",
    pointId: "gnd_plane_a",
  }
  const outputSrj = buildOutputSimpleRouteJson({
    inputSrj: {
      layerCount: 4,
      minTraceWidth: 0.1,
      bounds: { minX: -5, maxX: 5, minY: -5, maxY: 5 },
      obstacles: [gndPadA, gndPadB],
      connections: [
        {
          name: "GND_A",
          netConnectionName: "GND",
          pointsToConnect: [gndSourcePoint, gndTargetPoint],
        },
        {
          name: "GND_B",
          netConnectionName: "GND",
          pointsToConnect: [
            { x: 1, y: 0, layer: "top", pointId: "gnd_pt_b1" },
            { x: 3, y: 0, layer: "top", pointId: "gnd_pt_b2" },
          ],
        },
      ],
    },
    layerNames: ["top", "inner1", "inner2", "bottom"],
    plans: [
      {
        busId: "bus-gnd",
        connectionName: "GND_A",
        connectionIndex: 0,
        sourcePointIndex: 0,
        sourcePoint: gndSourcePoint,
        sourceObstacle: gndPadA,
        sourceLayer: "top",
        targetPoint: gndTargetPoint,
        targetLayer: "inner1",
        direction: "left",
        exitPoint: { x: -1.3, y: 0 },
        termination: { type: "plane", layer: "inner1" },
        segments: [
          {
            start: { x: -1, y: 0 },
            end: { x: -1.3, y: 0 },
            width: 0.1,
            layer: "top",
          },
        ],
        via: {
          center: { x: -1.3, y: 0 },
          diameter: 0.3,
          holeDiameter: 0.15,
          fromLayer: "top",
          toLayer: "inner1",
          spanLayers: ["top", "inner1"],
        },
        trace: {
          type: "pcb_trace",
          pcb_trace_id: "fanout_trace_GND_A",
          connection_name: "GND_A",
          route: [
            { route_type: "wire", x: -1, y: 0, width: 0.1, layer: "top" },
            {
              route_type: "via",
              x: -1.3,
              y: 0,
              from_layer: "top",
              to_layer: "inner1",
            },
            { route_type: "wire", x: -1.3, y: 0, width: 0.1, layer: "inner1" },
          ],
        },
        length: 0.3,
      },
    ],
  })

  expect(connectionsShareElectricalNet(outputSrj, "GND_A", "GND_B")).toBe(true)
  expect(obstacleSharesElectricalNet(outputSrj, gndPadB, "GND_A")).toBe(true)
})
