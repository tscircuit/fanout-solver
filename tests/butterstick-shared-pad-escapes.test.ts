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

test("ButterStick DQS paths share their physical controller pad escapes", async () => {
  const captured = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "./fixtures/butterstick-shared-pad-escapes/input.json.gz",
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
  const before = JSON.stringify(captured.input)
  const { traces } = routeLocalSignalDogbones(captured.input, {
    ...captured.options,
    targetLayers: new Map(captured.options.targetLayers),
  })
  expect(traces).toHaveLength(16)
  expect(JSON.stringify(captured.input)).toBe(before)
  expect(
    validateRoutedCopperDrc({
      inputSrj: captured.input,
      routedSrj: { ...captured.input, traces },
      clearance: captured.options.clearance,
    }).issues,
  ).toEqual([])
  const viaSites = new Set(
    traces.flatMap((trace) =>
      trace.route
        .filter((point) => point.route_type === "via")
        .map((point) => `${point.x},${point.y}`),
    ),
  )
  expect(viaSites.size).toBe(12)
  const graphics = visualizeSimpleRouteJson({ ...captured.input, traces })
  graphics.points = []
  graphics.texts = [
    {
      x: -10,
      y: 24,
      text: "ButterStick: two memory paths share four controller pads",
      fontSize: 0.7,
      color: "#152d4a",
      anchorSide: "bottom_left",
    },
    {
      x: -10,
      y: 22.5,
      text: `${traces.length}/16 path escapes; 12 physical pad sites`,
      fontSize: 0.7,
      color: "#152d4a",
      anchorSide: "bottom_left",
    },
  ]
  await expect(
    getSvgFromGraphicsObject(graphics, { includeTextLabels: false }),
  ).toMatchSvgSnapshot(import.meta.path)
})
