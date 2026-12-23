import type { Obstacle } from "@tscircuit/capacity-autorouter"
import type { GraphicsObject } from "graphics-debug"
import { FanoutSolver } from "lib/fanout-solver"
import type { Bounds, RoutedVia } from "lib/types"
import { visualizeSimpleRouteJson } from "lib/visualize-simple-route-json"

type Pad = Pick<Obstacle, "center" | "width" | "height">

/** Drops one ground pad of a component to a pour that ends beside it. */
export function solvePlaneDropBesidePour({
  pourBounds,
  groundPad = { center: { x: 3, y: 0 }, width: 1, height: 0.6 },
  signalPads = [],
  bounds = { minX: -1, maxX: 5, minY: -3, maxY: 3 },
}: {
  pourBounds: Bounds
  groundPad?: Pad
  signalPads?: Pad[]
  bounds?: Bounds
}): {
  via: RoutedVia
  graphics: GraphicsObject
} {
  // Core describes a pour as 0.5 mm strips, so the via spans two of them.
  const stripHeight = 0.5
  const pour = Array.from(
    { length: (pourBounds.maxY - pourBounds.minY) / stripHeight },
    (_, index): Obstacle => ({
      type: "rect",
      isCopperPour: true,
      layers: ["inner1"],
      center: {
        x: (pourBounds.minX + pourBounds.maxX) / 2,
        y: pourBounds.minY + (index + 0.5) * stripHeight,
      },
      width: pourBounds.maxX - pourBounds.minX,
      height: stripHeight,
      connectedTo: ["GND"],
    }),
  )
  const input = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.4,
    minViaHoleDiameter: 0.2,
    minTraceToPadEdgeClearance: 0.1,
    minViaEdgeToPadEdgeClearance: 0.1,
    bounds,
    connections: [
      {
        name: "GND",
        pointsToConnect: [
          { ...groundPad.center, layer: "top", pointId: "U1.1" },
        ],
      },
    ],
    obstacles: [
      ...[groundPad, ...signalPads].map((pad, index) => ({
        ...pad,
        type: "rect" as const,
        componentId: "U1",
        layers: ["top"],
        connectedTo: [...(index === 0 ? ["GND"] : []), `U1.${index + 1}`],
      })),
      ...pour,
    ],
  }
  const solver = new FanoutSolver(input, {
    buses: [
      {
        busId: "ground",
        connectionNames: ["GND"],
        direction: "left",
        termination: { type: "plane", layer: "inner1" },
      },
    ],
    sharedBoundary: input.bounds,
    allowBlindAndBuriedVias: false,
  })
  solver.solve()
  if (solver.error) throw new Error(solver.error)

  const { planeTerminations, fanoutTraces } = solver.getOutput()
  const graphics = visualizeSimpleRouteJson({ ...input, traces: fanoutTraces })
  graphics.rects = [
    ...pour.map(({ center, width, height }) => ({
      center,
      width,
      height,
      fill: "rgba(34,139,34,0.25)",
      stroke: "rgba(34,139,34,0.5)",
    })),
    ...(graphics.rects ?? []),
  ]
  return { via: planeTerminations[0]!.via!, graphics }
}
