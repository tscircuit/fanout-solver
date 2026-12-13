import { expect, test } from "bun:test"
import { routeLocalSignalDogbones } from "lib/route-local-signal-dogbones"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"

test("coincident terminals with different port identities cannot share an escape", () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    bounds: { minX: -3, maxX: 3, minY: -3, maxY: 3 },
    connections: [
      {
        name: "first",
        pointsToConnect: [
          { x: 0, y: 0, layer: "top", pcb_port_id: "pad_first" },
          { x: -2, y: 0, layer: "inner1" },
        ],
      },
      {
        name: "second",
        pointsToConnect: [
          { x: 0, y: 0, layer: "top", pcb_port_id: "pad_second" },
          { x: 2, y: 0, layer: "inner1" },
        ],
      },
    ],
    obstacles: [
      {
        type: "rect",
        shape: "rect",
        componentId: "U1",
        center: { x: 0, y: 0 },
        width: 0.4,
        height: 0.4,
        layers: ["top"],
        connectedTo: ["pad_first", "pad_second", "first", "second"],
      },
    ],
  }
  expect(() =>
    routeLocalSignalDogbones(input, {
      targetLayers: new Map([
        ["first", "inner1"],
        ["second", "inner1"],
      ]),
      viaDiameter: 0.3,
      viaHoleDiameter: 0.15,
      traceWidth: 0.1,
      clearance: 0.1,
    }),
  ).toThrow("No collision-free local dogbone assignment")
})
