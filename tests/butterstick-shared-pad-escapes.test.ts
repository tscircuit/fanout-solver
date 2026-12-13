import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import {
  routeLocalSignalDogbones,
  type LocalSignalDogboneOptions,
} from "lib/route-local-signal-dogbones"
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
  let traces: ReturnType<typeof routeLocalSignalDogbones>["traces"] = []
  try {
    traces = routeLocalSignalDogbones(captured.input, {
      ...captured.options,
      targetLayers: new Map(captured.options.targetLayers),
    }).traces
  } catch (error) {
    expect(String(error)).toContain(
      "No collision-free local dogbone assignment",
    )
  }
  const graphics = visualizeSimpleRouteJson({ ...captured.input, traces })
  graphics.points = []
  graphics.texts = [
    {
      x: -10,
      y: 14,
      text: "ButterStick: two memory paths share four controller pads",
      fontSize: 0.7,
      color: "#152d4a",
      anchorSide: "bottom_left",
    },
    {
      x: -10,
      y: 12.5,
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
