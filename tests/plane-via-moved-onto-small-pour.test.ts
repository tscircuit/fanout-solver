import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { solvePlaneDropBesidePour } from "./fixtures/plane-drop-beside-pour"

test("a plane via moves onto a small pour that every grid site hangs over", async (): Promise<void> => {
  const pourBounds = { minX: 1.05, maxX: 2.35, minY: -1, maxY: 1 }
  const { via, graphics } = solvePlaneDropBesidePour({ pourBounds })

  const viaRadius = via.diameter / 2
  expect(via.center.x - viaRadius).toBeGreaterThanOrEqual(pourBounds.minX)
  expect(via.center.x + viaRadius).toBeLessThanOrEqual(pourBounds.maxX)
  expect(Math.abs(via.center.y) + viaRadius).toBeLessThanOrEqual(
    pourBounds.maxY,
  )
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
})
