import { expect, test } from "bun:test"
import { viaTouchesPlane } from "lib/route-bus/via-touches-plane"
import type { FanoutBusTermination, RoutedVia } from "lib/types"

test("a plane connection requires copper in the via annulus", () => {
  const via: RoutedVia = {
    center: { x: 0, y: 0 },
    diameter: 0.45,
    holeDiameter: 0.2,
    fromLayer: "top",
    toLayer: "inner2",
    spanLayers: ["top", "inner1", "inner2", "bottom"],
  }
  const plane = (
    minX: number,
    maxX: number,
  ): Extract<FanoutBusTermination, { type: "plane" }> => ({
    type: "plane",
    layer: "inner2",
    outlines: [
      [
        { x: minX, y: -0.025 },
        { x: maxX, y: -0.025 },
        { x: maxX, y: 0.025 },
        { x: minX, y: 0.025 },
      ],
    ],
  })

  expect(viaTouchesPlane(via, plane(0.2, 0.3))).toBe(true)
  expect(viaTouchesPlane(via, plane(-0.025, 0.025))).toBe(false)
  expect(viaTouchesPlane(via, plane(0.225, 0.3))).toBe(false)
})
