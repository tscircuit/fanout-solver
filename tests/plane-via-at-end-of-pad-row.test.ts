import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { solvePlaneDropBesidePour } from "./fixtures/plane-drop-beside-pour"

test("a plane via goes around a pad row whose pour ends just outside it", async (): Promise<void> => {
  // A 16-pin QFN. Beside its left row, only the row ends leave room for a via
  // that is whole on the pour.
  const groundPad = { center: { x: -1.75, y: 0.25 }, width: 0.7, height: 0.25 }
  const signalPads = [{ center: { x: 0, y: 0 }, width: 1.7, height: 1.7 }]
  for (const row of [-1.75, 1.75]) {
    for (const offset of [-0.75, -0.25, 0.25, 0.75]) {
      signalPads.push({
        center: { x: offset, y: row },
        width: 0.25,
        height: 0.7,
      })
      if (row === groundPad.center.x && offset === groundPad.center.y) continue
      signalPads.push({
        center: { x: row, y: offset },
        width: 0.7,
        height: 0.25,
      })
    }
  }
  const pourBounds = { minX: -2.5, maxX: 0.5, minY: -1, maxY: 2 }
  const { via, graphics } = solvePlaneDropBesidePour({
    pourBounds,
    groundPad,
    signalPads,
    bounds: { minX: -3, maxX: 3, minY: -3, maxY: 3 },
  })

  const viaRadius = via.diameter / 2
  expect(via.center.x - viaRadius).toBeGreaterThanOrEqual(pourBounds.minX)
  expect(via.center.y + viaRadius).toBeLessThanOrEqual(pourBounds.maxY)
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
})
