import { expect, test } from "bun:test"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { NoLocalDogboneAssignmentError, routeLocalSignalDogbones } from "lib"

// A 2x2 pad group whose one signal must change layers, on a board whose
// bottom layer is covered, so that no through via fits anywhere. The failure
// is a NoLocalDogboneAssignmentError, which a caller can tell from every
// other failure without reading the message.
test("a component without a free via site throws NoLocalDogboneAssignmentError", () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    bounds: { minX: -3, maxX: 3, minY: -3, maxY: 3 },
    obstacles: [
      {
        type: "rect",
        componentId: "U1",
        layers: ["top"],
        center: { x: -0.4, y: -0.4 },
        width: 0.4,
        height: 0.4,
        connectedTo: ["signal"],
      },
      {
        type: "rect",
        componentId: "U1",
        layers: ["top"],
        center: { x: 0.4, y: -0.4 },
        width: 0.4,
        height: 0.4,
        connectedTo: [],
      },
      {
        type: "rect",
        componentId: "U1",
        layers: ["top"],
        center: { x: -0.4, y: 0.4 },
        width: 0.4,
        height: 0.4,
        connectedTo: [],
      },
      {
        type: "rect",
        componentId: "U1",
        layers: ["top"],
        center: { x: 0.4, y: 0.4 },
        width: 0.4,
        height: 0.4,
        connectedTo: [],
      },
      {
        type: "rect",
        center: { x: 0, y: 0 },
        width: 5,
        height: 5,
        layers: ["bottom"],
        connectedTo: [],
      },
    ],
    connections: [
      {
        name: "signal",
        pointsToConnect: [
          { x: -0.4, y: -0.4, layer: "top" },
          { x: 2, y: 2, layer: "inner1" },
        ],
      },
    ],
  }
  const options = {
    targetLayers: new Map([["signal", "inner1"]]),
    viaDiameter: 0.3,
    viaHoleDiameter: 0.15,
    traceWidth: 0.1,
    clearance: 0.1,
  }
  expect(() => routeLocalSignalDogbones(input, options)).toThrow(
    NoLocalDogboneAssignmentError,
  )
  expect(() =>
    routeLocalSignalDogbones(input, options),
  ).toThrowErrorMatchingInlineSnapshot(
    `"No collision-free local dogbone assignment"`,
  )
})
