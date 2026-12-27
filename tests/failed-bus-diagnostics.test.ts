import { expect, test } from "bun:test"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { FanoutSolver, type FanoutSolverOptions } from "lib"

test("a failed crossing identifies the bus already using the channel", async () => {
  const signals = [
    {
      id: "data",
      layer: "top",
      x: -2,
      y: 0,
      direction: "right",
      toX: 5,
      toY: 0,
    },
    { id: "clock", layer: "top", x: 0, y: -2, direction: "up", toX: 0, toY: 5 },
    {
      id: "enable",
      layer: "bottom",
      x: 1.1,
      y: -2,
      direction: "up",
      toX: 1.1,
      toY: 5,
    },
  ] as const
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    bounds: { minX: -3, maxX: 3, minY: -3, maxY: 3 },
    obstacles: signals.map(({ id, layer, x, y }) => ({
      type: "rect",
      componentId: "U1",
      center: { x, y },
      width: 0.3,
      height: 0.3,
      layers: [layer],
      connectedTo: [id],
    })),
    connections: signals.map(({ id, layer, x, y, toX, toY }) => ({
      name: id,
      pointsToConnect: [
        { x, y, layer },
        { x: toX, y: toY, layer: "top" },
      ],
    })),
  }
  const buses = signals.map(({ id, direction }) => ({
    busId: id,
    connectionNames: [id],
    direction,
  }))
  // Only enable may switch layers. Replaying the failed data/clock
  // prefix for its second layer must preserve the original blocker.
  const options: FanoutSolverOptions = {
    buses: buses.map((bus) =>
      bus.busId === "enable" ? bus : { ...bus, allowedLayers: ["top"] },
    ),
    sourceComponentId: "U1",
    sharedBoundary: input.bounds,
    escapeLayers: ["top", "bottom"],
    clearance: 0.1,
    maxLayerCombinations: 4,
  }
  const solver = new FanoutSolver(input, options)
  expect(solver.getFailedBusDiagnostics()).toEqual([])
  solver.solve()
  expect(solver.failed).toBe(true)
  const attempts = structuredClone(solver.attempts)
  expect(attempts.map((a) => a.failedBusIds)).toEqual([
    ["clock", "enable"],
    ["clock"],
  ])
  const report = solver.getFailedBusDiagnostics()
  expect(report).toEqual([
    {
      assignmentIndex: 1,
      busId: "clock",
      targetLayer: "top",
      connectionNames: ["clock"],
      reason: "copper-conflict",
      isolatedLayers: ["top"],
      blockers: [{ busId: "data", count: expect.any(Number) }],
      validationCodes: [],
    },
  ])
  expect(report[0]!.blockers[0]!.count).toBeGreaterThan(0)
  const original = structuredClone(report)
  report[0]!.blockers[0]!.count = 0
  report[0]!.connectionNames.pop()
  report[0]!.isolatedLayers!.push("bottom")
  expect(solver.getFailedBusDiagnostics()).toEqual(original)
  expect(solver.attempts).toEqual(attempts)
  expect(() => solver.getOutput()).toThrow("before a complete fanout")

  // A joint failure has no per-bus blocker evidence.
  const joint = new FanoutSolver(input, {
    ...options,
    escapeLayers: ["top"],
    singleLayerPushAndShove: true,
  })
  joint.solve()
  expect(joint.getFailedBusDiagnostics().map((entry) => entry.reason)).toEqual([
    "joint-search",
    "joint-search",
    "joint-search",
  ])

  const flexible = new FanoutSolver(input, { ...options, buses })
  flexible.solve()
  expect(flexible.solved).toBe(true)
  expect(flexible.getFailedBusDiagnostics()).toEqual([])

  const diagram = solver.visualize()
  const failure = original[0]!
  diagram.texts = [
    {
      x: -2,
      y: 5.7,
      fontSize: 0.24,
      anchorSide: "center_left",
      color: "#17202a",
      text: `${failure.busId} blocked by ${failure.blockers[0]!.busId} on ${failure.targetLayer}`,
    },
  ]
  await expect(
    getSvgFromGraphicsObject(diagram, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
})
