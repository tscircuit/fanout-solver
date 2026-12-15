import { expect, spyOn, test } from "bun:test"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { FanoutSolver } from "lib/fanout-solver"
import type { RouteBusStaticClearanceCache } from "lib/route-bus"
import { validateRoutedCopperDrc } from "lib/validate-routed-copper-drc"

test("failed i.MX6 layer choices repeat routing work after enclosed pads", async () => {
  // Captured U10 pad size, pitch and rules in a 5x3 field in board-world mm.
  // A1 is a routable edge control; the B2 and B4 pads are enclosed.
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.119,
    bounds: { minX: -1.4, maxX: 2.4, minY: -1.1, maxY: 1.1 },
    obstacles: [-0.5, 0, 0.5, 1, 1.5].flatMap((x, column) =>
      [0.5, 0, -0.5].map((y, row) => ({
        type: "rect" as const,
        shape: "circle" as const,
        center: { x, y },
        width: 0.25,
        height: 0.25,
        layers: ["top"],
        componentId: "U10",
        connectedTo: [`${"ABC"[row]}${column + 1}`],
      })),
    ),
    connections: [
      {
        name: "B2",
        pointsToConnect: [
          { x: 0, y: 0, layer: "top", pcb_port_id: "B2" },
          { x: 2.4, y: 0, layer: "bottom" },
        ],
      },
      {
        name: "B4",
        pointsToConnect: [
          { x: 1, y: 0, layer: "top", pcb_port_id: "B4" },
          { x: 2.4, y: 0, layer: "bottom" },
        ],
      },
      {
        name: "A1",
        pointsToConnect: [
          { x: -0.5, y: 0.5, layer: "top", pcb_port_id: "A1" },
          { x: -1.4, y: 0.5, layer: "bottom" },
        ],
      },
    ],
  }
  const solver = new FanoutSolver(input, {
    clearance: 0.119,
    viaDiameter: 0.4,
    viaHoleDiameter: 0.2,
    allowBlindAndBuriedVias: false,
    sharedBoundary: input.bounds,
  })
  const clearanceCache = Reflect.get(
    solver,
    "routeStaticClearanceCache",
  ) as RouteBusStaticClearanceCache
  const clearanceLookups = spyOn(clearanceCache, "get")
  expect(solver.getPartialOutput()).toBeNull()
  solver.solve()
  const lookupCount = clearanceLookups.mock.calls.length
  clearanceLookups.mockRestore()
  expect(solver.failed).toBe(true)
  expect(() => solver.getOutput()).toThrow()
  const partial = solver.getPartialOutput()!
  expect(partial.routedConnectionNames).toEqual(["A1"])
  expect([...partial.failedBusIds].sort()).toEqual([
    "connection:B2",
    "connection:B4",
  ])
  expect(partial.validation.valid).toBe(false)
  expect(
    partial.validation.issues.filter((issue) => issue.code === "missing-plan"),
  ).toHaveLength(2)
  expect(
    partial.simpleRouteJson.connections.find((c) => c.name === "B2"),
  ).toEqual(input.connections[0])
  expect(
    validateRoutedCopperDrc({
      inputSrj: input,
      routedSrj: partial.simpleRouteJson,
      clearance: solver.config.clearance,
      allowBlindAndBuriedVias: false,
    }),
  ).toMatchObject({ valid: true, issues: [] })
  partial.simpleRouteJson.connections.length = 0
  expect(solver.getPartialOutput()!.simpleRouteJson.connections).toHaveLength(3)
  const routed = partial.routedConnectionNames.length
  const graphics = solver.visualize()
  graphics.texts = [
    {
      x: -1.4,
      y: 1.35,
      text: `i.MX6 U10: ${routed}/${input.connections.length} escapes; failed`,
      fontSize: 0.11,
      color: "#0f172a",
      anchorSide: "center_left",
    },
    {
      x: -1.4,
      y: 1.15,
      text: `${lookupCount} clearance lookups | ${solver.attempts.length} assignments`,
      fontSize: 0.08,
      color: "#475569",
      anchorSide: "center_left",
    },
  ]
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
})
