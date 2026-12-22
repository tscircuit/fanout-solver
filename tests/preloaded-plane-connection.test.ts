import { expect, test } from "bun:test"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { connectionsShareElectricalNet } from "lib/net-identity"

test("a finished plane drop and the next request share a plane without merging other copper", () => {
  const srj: SimpleRouteJson = {
    bounds: { minX: -4, maxX: 4, minY: -4, maxY: 4 },
    minTraceWidth: 0.1,
    layerCount: 4,
    connections: [
      { name: "drop", pointsToConnect: [{ x: 1, y: 1, layer: "top" }] },
    ],
    obstacles: [
      {
        type: "rect",
        center: { x: 0, y: 0 },
        width: 6,
        height: 6,
        layers: ["inner1"],
        isCopperPour: true,
        connectedTo: ["drop", "prior"],
      },
    ],
    traces: ["prior", "signal"].map((name, x) => ({
      type: "pcb_trace",
      pcb_trace_id: name,
      connection_name: name,
      route: [
        { x, y: 1, route_type: "wire", width: 0.1, layer: "bottom" },
        { x, y: 0, route_type: "wire", width: 0.1, layer: "bottom" },
      ],
    })),
  }
  expect(connectionsShareElectricalNet(srj, "drop", "prior")).toBe(true)
  expect(connectionsShareElectricalNet(srj, "drop", "signal")).toBe(false)
})
