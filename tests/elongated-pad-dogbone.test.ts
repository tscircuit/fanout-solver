import { expect, test } from "bun:test"
import type { Obstacle } from "@tscircuit/capacity-autorouter"
import { getSvgFromGraphicsObject, type GraphicsObject } from "graphics-debug"
import { distancePointToObstacle } from "lib/geometry"
import { matchComponentDogboneViaSites } from "lib/match-component-dogbone-via-sites"
import type { PreparedBus } from "lib/types"

test("plane dogbones escape elongated perimeter pads without relaxing clearance", async () => {
  const pads: Obstacle[] = [
    { x: 0, y: 0, width: 0.7, height: 0.22 },
    { x: 0, y: -0.4, width: 0.7, height: 0.22 },
    { x: 0, y: 0.4, width: 0.7, height: 0.22 },
    { x: 0.85, y: 1.6, width: 0.22, height: 0.7 },
    { x: 1.25, y: 1.6, width: 0.22, height: 0.7 },
    { x: 1.7, y: 0, width: 0.8, height: 2 },
  ].map(({ x, y, width, height }, index) => ({
    obstacleId: `pad-${index}`,
    componentId: "U1",
    type: "rect",
    center: { x, y },
    width,
    height,
    layers: ["top"],
    connectedTo: [`signal-${index}`],
  }))
  const source = { x: 0, y: 0, layer: "top", pcb_port_id: "port-0" }
  const target = { x: -2, y: 0, layer: "inner1" }
  const buses: PreparedBus[] = [{
    busId: "POWER",
    direction: "left",
    termination: { type: "plane", layer: "inner1" },
    componentId: "U1",
    componentObstacles: pads,
    componentBounds: { minX: -0.35, maxX: 2.1, minY: -1, maxY: 1.95 },
    sharedBoundary: { minX: -3, maxX: 3, minY: -3, maxY: 3 },
    xCoordinates: [0, 0.85, 1.25, 1.7],
    yCoordinates: [-0.4, 0, 0.4, 1.6],
    pitchX: 0.4,
    pitchY: 0.4,
    connections: [{
      connection: { name: "signal-0", pointsToConnect: [source, target] },
      connectionIndex: 0,
      sourcePoint: source,
      sourcePointIndex: 0,
      sourceLayer: "top",
      sourceObstacle: pads[0]!,
      targetPoint: target,
    }],
  }]
  const rules = {
    viaDiameter: 0.35,
    viaHoleDiameter: 0.15,
    traceWidth: 0.08,
    clearance: 0.1,
  }
  const matching = matchComponentDogboneViaSites(buses, rules)
  expect(matching?.size).toBe(1)
  const via = matching!.get(0)!
  expect(matchComponentDogboneViaSites(buses, rules)).toEqual(matching)
  for (const pad of pads) {
    expect(distancePointToObstacle(via, pad)).toBeGreaterThanOrEqual(0.275 - 1e-9)
  }
  // A through-via still has to clear physical obstacles on other layers.
  expect(matchComponentDogboneViaSites(buses, {
    ...rules,
    additionalObstacles: [{
      type: "rect", center: { x: 0, y: 0 }, width: 10, height: 10,
      layers: ["bottom"], connectedTo: ["foreign"],
    }],
  })).toBeNull()
  const graphics: GraphicsObject = {
    title: "Elongated perimeter pad: legal plane dogbone",
    coordinateSystem: "cartesian",
    rects: pads.map((pad, index) => ({
      center: pad.center, width: pad.width, height: pad.height,
      fill: index === 0 ? "#16a34a" : "#94a3b8",
    })),
    lines: [{ points: [source, via], strokeWidth: rules.traceWidth, strokeColor: "#16a34a" }],
    circles: [
      { center: via, radius: 0.175, fill: "#2563eb" },
      { center: via, radius: 0.075, fill: "white" },
    ],
  }
  await expect(getSvgFromGraphicsObject(graphics, {
    backgroundColor: "white", svgWidth: 1000, svgHeight: 650,
  })).toMatchSvgSnapshot(import.meta.path)
})
