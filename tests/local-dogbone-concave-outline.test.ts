import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { routeLocalSignalDogbones } from "../lib/route-local-signal-dogbones"
import { validateRoutedCopperDrc } from "../lib"

test("local dogbone lands and stubs clear the inside edge of a concave board", async () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    bounds: { minX: -3, maxX: 3, minY: -4, maxY: 4 },
    outline: [
      { x: 3, y: -4 },
      { x: 3, y: 4 },
      { x: -3, y: 4 },
      { x: -3, y: -4 },
      { x: -1, y: -4 },
      { x: -1, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: -4 },
    ],
    connections: [
      {
        name: "SIGNAL",
        pointsToConnect: [
          { x: -1.6, y: -1.6, layer: "top" },
          { x: -1.6, y: 2.4, layer: "top" },
        ],
      },
    ],
    obstacles: [
      [-2.4, -1.6],
      [2.4, 3.2],
    ].flatMap((ys, i) =>
      [-2.4, -1.6].flatMap((x) =>
        ys.map((y) => ({
          type: "rect",
          shape: "circle" as const,
          componentId: `U${i}`,
          center: { x, y },
          width: 0.4,
          height: 0.4,
          layers: ["top"],
          connectedTo: x === -1.6 && y === (i ? 2.4 : -1.6) ? ["SIGNAL"] : [],
        })),
      ),
    ),
  }
  const before = structuredClone(input)
  const result = routeLocalSignalDogbones(input, {
    targetLayers: new Map([["SIGNAL", "inner1"]]),
    viaDiameter: 0.3,
    viaHoleDiameter: 0.1,
    traceWidth: 0.1,
    clearance: 0.1,
    boardEdgeClearance: 0.15,
  })
  expect(result.traces).toHaveLength(2)
  const source = result.traces.find(
    (t) => "y" in t.route[0] && t.route[0].y < 0,
  )!
  const sourceVia = source.route.find((p) => p.route_type === "via")!
  expect(sourceVia.x).toBeLessThanOrEqual(-1.3 + 1e-9)
  expect(source.route.every((p) => "x" in p && p.x <= -1.2 + 1e-9)).toBe(true)
  for (const trace of result.traces) {
    const via = trace.route.find((p) => p.route_type === "via")!
    expect(via.layers).toEqual(["top", "inner1", "inner2", "bottom"])
    expect(via.x).toBeGreaterThanOrEqual(-2.7 - 1e-9)
    expect(via.x).toBeLessThanOrEqual(2.7 + 1e-9)
    expect(via.y).toBeGreaterThanOrEqual(-3.7 - 1e-9)
    expect(via.y).toBeLessThanOrEqual(3.7 + 1e-9)
  }
  expect(
    validateRoutedCopperDrc({
      inputSrj: input,
      routedSrj: { ...input, traces: result.traces },
      clearance: 0.1,
      allowBlindAndBuriedVias: false,
    }).valid,
  ).toBe(true)
  expect(input).toEqual(before)
  const graphics = {
    title: "2/2 local escapes; via lands clear the concave edge",
    circles: [
      ...input.obstacles.map((o) => ({
        center: o.center,
        radius: o.width / 2,
        fill: "#c44",
        stroke: "#c44",
      })),
      ...result.traces.map((t) => ({
        center: t.route.find((p) => p.route_type === "via")!,
        radius: 0.15,
        fill: "#45d",
        stroke: "#45d",
      })),
    ],
    lines: [
      {
        points: [...input.outline!, input.outline![0]],
        strokeColor: "#777",
        strokeWidth: 0.04,
      },
      ...result.traces.map((t) => ({
        points: t.route.flatMap((p) => ("x" in p ? [{ x: p.x, y: p.y }] : [])),
        strokeColor: "#e90",
        strokeWidth: 0.1,
      })),
    ],
  }
  await expect(getSvgFromGraphicsObject(graphics)).toMatchSvgSnapshot(
    import.meta.path,
  )
})
