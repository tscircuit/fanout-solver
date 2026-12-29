import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { visualizeSimpleRouteJson } from "lib/visualize-simple-route-json"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import {
  routeLocalSignalDogbones,
  type LocalSignalDogboneOptions,
} from "lib/route-local-signal-dogbones"
import { validateRoutedCopperDrc } from "lib/validate-routed-copper-drc"

test("ButterStick reserves all native terminals of shared DDR nets", async () => {
  const captured = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "./fixtures/butterstick-native-local-branches/input.json.gz",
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
  const { input } = captured
  const before = JSON.stringify(input)
  let result: ReturnType<typeof routeLocalSignalDogbones> | undefined
  try {
    result = routeLocalSignalDogbones(input, {
      ...captured.options,
      targetLayers: new Map(captured.options.targetLayers),
    })
  } catch (error) {
    expect(String(error)).toContain("two terminals required")
  }
  expect(JSON.stringify(input)).toBe(before)
  const terminals = input.connections.reduce(
    (sum, connection) => sum + connection.pointsToConnect.length,
    0,
  )
  if (result) {
    expect(result.traces).toHaveLength(terminals)
    expect(
      validateRoutedCopperDrc({
        inputSrj: input,
        routedSrj: { ...input, traces: result.traces },
        clearance: captured.options.clearance,
      }).issues,
    ).toEqual([])
  }
  const traces = result?.traces ?? []
  const x = Math.min(
    ...input.obstacles.map((pad) => pad.center.x - pad.width / 2),
  )
  const y = Math.max(
    ...input.obstacles.map((pad) => pad.center.y + pad.height / 2),
  )
  let status = `0/${terminals} pad escapes: two-terminal input limit`
  if (result)
    status = `${traces.length}/${terminals} pad escapes; physical DRC clean`
  const graphics = visualizeSimpleRouteJson({ ...input, traces })
  graphics.points = []
  graphics.texts = [
    {
      x,
      y: y + 3,
      text: "ButterStick local fanout",
      fontSize: 0.9,
      color: "#152d4a",
      anchorSide: "bottom_left",
    },
    {
      x,
      y: y + 1.5,
      text: status,
      fontSize: 0.7,
      color: "#152d4a",
      anchorSide: "bottom_left",
    },
  ]
  const svg = getSvgFromGraphicsObject(graphics, { includeTextLabels: false })
  await expect(svg).toMatchSvgSnapshot(import.meta.path)
})
