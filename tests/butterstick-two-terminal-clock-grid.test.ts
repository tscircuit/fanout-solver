import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { routeLocalSignalDogbones } from "lib/route-local-signal-dogbones"
import { validateRoutedCopperDrc } from "lib/validate-routed-copper-drc"
import { visualizeSimpleRouteJson } from "lib/visualize-simple-route-json"

test("ButterStick clock pads can use farther native grid sites", async () => {
  const captured = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "./fixtures/butterstick-native-local-branches/input.json.gz",
          import.meta.url,
        ),
      ),
    ).toString(),
  )
  const input: SimpleRouteJson = {
    ...captured.input,
    connections: captured.input.connections.filter(
      (connection: SimpleRouteJson["connections"][number]) =>
        ["source_trace_159", "source_trace_160"].includes(connection.name),
    ),
  }
  const before = JSON.stringify(input)
  let traces: ReturnType<typeof routeLocalSignalDogbones>["traces"] = []
  try {
    traces = routeLocalSignalDogbones(input, {
      ...captured.options,
      allowNonAdjacentBoundarySites: true,
      targetLayers: new Map(
        input.connections.map((connection) => [connection.name, "inner2"]),
      ),
    }).traces
  } catch (error) {
    expect(String(error)).toContain(
      "No collision-free local dogbone assignment",
    )
  }
  expect(JSON.stringify(input)).toBe(before)
  if (traces.length) {
    expect(traces).toHaveLength(4)
    expect(
      validateRoutedCopperDrc({
        inputSrj: input,
        routedSrj: { ...input, traces },
        clearance: captured.options.clearance,
      }).issues,
    ).toEqual([])
  }
  let status = "0/4 clock pad escapes: no local grid assignment"
  if (traces.length) status = "4/4 clock pad escapes; physical DRC clean"
  const graphics = visualizeSimpleRouteJson({ ...input, traces })
  graphics.points = []
  const x = Math.min(
    ...input.obstacles.map((pad) => pad.center.x - pad.width / 2),
  )
  const y = Math.max(
    ...input.obstacles.map((pad) => pad.center.y + pad.height / 2),
  )
  graphics.texts = [
    {
      x,
      y: y + 3,
      text: "ButterStick U12 clock: native inner2 via sites",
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
