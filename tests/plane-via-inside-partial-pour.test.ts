import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { solvePlaneDropBesidePour } from "./fixtures/plane-drop-beside-pour"

test("a plane via lands whole on a pour that ends beside its pad", async (): Promise<void> => {
  const pourBounds = { minX: -2, maxX: 2, minY: -2, maxY: 2 }
  const { via, graphics } = solvePlaneDropBesidePour({ pourBounds })

  expect(via.center.x + via.diameter / 2).toBeLessThanOrEqual(pourBounds.maxX)
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
})
