import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import {
  routeLocalSignalDogbones,
  type LocalSignalDogboneOptions,
} from "lib/route-local-signal-dogbones"
import { validateRoutedCopperDrc } from "lib/validate-routed-copper-drc"
import { visualizeSimpleRouteJson } from "lib/visualize-simple-route-json"

test("A13 paired signals escape rotated resistor and controller pads together", async () => {
  const captured = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "./fixtures/a13-pair-pad-escapes/input.json.gz",
          import.meta.url,
        ),
      ),
    ).toString(),
  ) as {
    input: SimpleRouteJson
    options: Omit<LocalSignalDogboneOptions, "targetLayers"> & {
      targetLayers: [string, string][]
    }
  }
  const original = JSON.stringify(captured.input)
  const { traces } = routeLocalSignalDogbones(captured.input, {
    ...captured.options,
    targetLayers: new Map(captured.options.targetLayers),
  })
  expect(traces).toHaveLength(24)
  expect(JSON.stringify(captured.input)).toBe(original)
  expect(
    validateRoutedCopperDrc({
      inputSrj: captured.input,
      routedSrj: { ...captured.input, traces },
      clearance: captured.options.clearance,
    }).issues,
  ).toEqual([])
  const graphics = visualizeSimpleRouteJson({ ...captured.input, traces })
  graphics.points = []
  graphics.texts = [
    {
      x: -12,
      y: 19,
      text: "A13: all 24 paired pad escapes clear the rotated pads",
      fontSize: 0.55,
      color: "#152d4a",
      anchorSide: "bottom_left",
    },
  ]
  await expect(
    getSvgFromGraphicsObject(graphics, { includeTextLabels: false }),
  ).toMatchSvgSnapshot(import.meta.path)
})
