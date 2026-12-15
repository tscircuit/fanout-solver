import type { Point2D } from "../types"
import { isOnLayer, pointToCopperDistance } from "./escape-copper-geometry"
import { EscapeCopperIndex } from "./escape-copper-index"
import { findBallGrids } from "./find-ball-grids"
import type {
  EscapeCopper,
  EscapeRules,
  GridEscapeConnection,
  GridEscapeInput,
  GridEscapePad,
  GridEscapePassContext,
  GridEscapePoint,
  GridEscapeTrace,
} from "./grid-escape-types"
import { PadNetIndex } from "./pad-net-index"

/** Rules, in mm, for a request that sets none. */
const DEFAULT_TRACE_WIDTH_MM = 0.1
const DEFAULT_CLEARANCE_MM = 0.1
const DEFAULT_VIA_DIAMETER_MM = 0.3
const DEFAULT_VIA_HOLE_DIAMETER_MM = 0.15
const DEFAULT_VIA_HOLE_GAP_MM = 0.1

/** Positions closer than this, in mm, are the same. */
const SAME_POSITION_MM = 1e-6

export function getEscapeRules(input: GridEscapeInput): EscapeRules {
  const traceWidth = input.minTraceWidth ?? DEFAULT_TRACE_WIDTH_MM
  const viaDiameter =
    input.minViaPadDiameter ?? input.minViaDiameter ?? DEFAULT_VIA_DIAMETER_MM
  const viaHoleDiameter =
    input.minViaHoleDiameter ?? DEFAULT_VIA_HOLE_DIAMETER_MM
  return {
    traceWidth,
    halfTraceWidth: traceWidth / 2,
    clearance: input.minTraceToPadEdgeClearance ?? DEFAULT_CLEARANCE_MM,
    viaDiameter,
    viaRadius: viaDiameter / 2,
    viaHoleDiameter,
    viaHoleSpacing:
      viaHoleDiameter +
      (input.minViaHoleEdgeToViaHoleEdgeClearance ?? DEFAULT_VIA_HOLE_GAP_MM),
  }
}

/** A pad as escape copper. A quarter turn swaps its sides; another angle
 * keeps the exact shape beside its bounding box. An unplated hole is grown by
 * what copper must keep from a hole beyond the plain clearance. */
function padCopper(
  pad: GridEscapePad,
  input: GridEscapeInput,
  rules: EscapeRules,
): EscapeCopper {
  const isCircle = pad.shape === "circle"
  const turnDegrees =
    (((pad.ccwRotationDegrees ?? pad.rotation ?? 0) % 180) + 180) % 180
  let w = pad.width
  let h = pad.height
  let turn: EscapeCopper["turn"]
  if (Math.abs(turnDegrees - 90) < 1e-6) {
    w = pad.height
    h = pad.width
  } else if (turnDegrees > 1e-6) {
    const angle = (turnDegrees * Math.PI) / 180
    w =
      Math.abs(pad.width * Math.cos(angle)) +
      Math.abs(pad.height * Math.sin(angle))
    h =
      Math.abs(pad.width * Math.sin(angle)) +
      Math.abs(pad.height * Math.cos(angle))
    if (!isCircle)
      turn = {
        cos: Math.cos(angle),
        sin: Math.sin(angle),
        w: pad.width,
        h: pad.height,
      }
  }
  const holeExtra = pad.isNonPlatedHole
    ? Math.max(
        0,
        (input.minTraceToHoleEdgeClearance ?? rules.clearance) -
          rules.clearance,
      )
    : 0
  const shared = {
    kind: isCircle ? ("circle" as const) : ("rect" as const),
    isComponentPad: Boolean(pad.componentId),
    layers: new Set(pad.layers),
    ids: pad.connectedTo ?? [],
    cx: pad.center.x,
    cy: pad.center.y,
  }
  if (holeExtra > 0)
    return {
      ...shared,
      w: w + 2 * holeExtra,
      h: h + 2 * holeExtra,
      r: isCircle ? pad.width / 2 + holeExtra : 0,
    }
  return { ...shared, w, h, r: isCircle ? pad.width / 2 : 0, turn }
}

export function createGridEscapePassContext(params: {
  input: GridEscapeInput
  escapeLayers: readonly string[]
  planeLayerByConnection: ReadonlyMap<string, string>
  preDrop: ReadonlySet<string>
  keepOpen: ReadonlySet<string>
}): GridEscapePassContext {
  const { input } = params
  const rules = getEscapeRules(input)
  const layers = [
    "top",
    ...Array.from({ length: input.layerCount - 2 }, (_, i) => `inner${i + 1}`),
    "bottom",
  ]
  const inputPads = input.obstacles as GridEscapePad[]
  const inputTraces = (input.traces ?? []) as GridEscapeTrace[]

  const padsByComponentId = new Map<string, GridEscapePad[]>()
  for (const pad of inputPads) {
    if (!pad.componentId || pad.isFanoutSourceKeepout) continue
    const pads = padsByComponentId.get(pad.componentId)
    if (pads) pads.push(pad)
    else padsByComponentId.set(pad.componentId, [pad])
  }
  const grids = findBallGrids(padsByComponentId)

  const copper = new EscapeCopperIndex()
  for (const pad of inputPads)
    if (!pad.isFanoutSourceKeepout) copper.add(padCopper(pad, input, rules))
  copper.addTraces(inputTraces, rules)
  // A point to connect with no copper under it is where a trace of its net
  // will end: other nets keep their distance from that end.
  for (const connection of input.connections as GridEscapeConnection[])
    for (const point of connection.pointsToConnect) {
      const hasCopper = copper
        .near(point.x, point.y, point.x, point.y)
        .some((index) => {
          const o = copper.items[index]!
          return (
            isOnLayer(o, point.layer) &&
            pointToCopperDistance(point.x, point.y, o) <= 0
          )
        })
      if (hasCopper) continue
      copper.add({
        kind: "circle",
        layers: new Set([point.layer]),
        ids: [connection.name, connection.source_trace_id].filter(
          (id): id is string => Boolean(id),
        ),
        cx: point.x,
        cy: point.y,
        w: 0,
        h: 0,
        r: rules.halfTraceWidth,
      })
    }
  // The board edge: a segment whose half width makes the trace clearance
  // equal the edge clearance.
  const edgeExtra = Math.max(
    0,
    (input.minBoardEdgeClearance ?? rules.clearance) - rules.clearance,
  )
  const outline: Point2D[] | undefined = input.outline?.length
    ? input.outline
    : undefined
  if (outline)
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i]!
      const b = outline[(i + 1) % outline.length]!
      copper.add({
        kind: "seg",
        layers: null,
        ids: [],
        cx: (a.x + b.x) / 2,
        cy: (a.y + b.y) / 2,
        w: 0,
        h: 0,
        r: edgeExtra,
        a,
        b,
      })
    }

  return {
    input,
    connections: input.connections as GridEscapeConnection[],
    inputTraces,
    rules,
    layers,
    escapeLayers: params.escapeLayers.filter((layer) => layers.includes(layer)),
    planeLayerByConnection: params.planeLayerByConnection,
    preDrop: params.preDrop,
    keepOpen: params.keepOpen,
    copper,
    padNets: new PadNetIndex({
      obstacles: inputPads,
      connections: input.connections as GridEscapeConnection[],
    }),
    padsByComponentId,
    grids,
    mainGridId: [...grids.entries()].sort(
      (a, b) => b[1].pads.length - a[1].pads.length,
    )[0]?.[0],
    outline,
    fanoutTraces: [],
    traceCountByJobKey: new Map(),
    handledKeys: new Set(),
    unplannedJobs: [],
    outOfRoundsComponentIds: [],
    doneConnectionNames: new Set(),
    jobConnectionNames: new Set(),
    supplyJoins: [],
    pendingJoins: [],
    leftoverPoints: new Map(),
    waitingPads: undefined,
    wayOutByPad: new Map(),
    closedWaitingPadKeys: new Set(),
  }
}

/** The component pad centred on a point, on the point's layer. */
export function findPadAt(
  ctx: GridEscapePassContext,
  point: GridEscapePoint,
): { componentId: string; pad: GridEscapePad } | null {
  for (const [componentId, pads] of ctx.padsByComponentId)
    for (const pad of pads)
      if (
        pad.layers.includes(point.layer) &&
        Math.hypot(pad.center.x - point.x, pad.center.y - point.y) <
          SAME_POSITION_MM
      )
        return { componentId, pad }
  return null
}

/**
 * Whether a search on the fine grid may step on a point. The outline of a
 * board is copper in the index, which those searches keep away from; a
 * request without one is held inside its bounds.
 */
export function isWithinBoundsOrOutlined(
  ctx: GridEscapePassContext,
  x: number,
  y: number,
): boolean {
  if (ctx.outline) return true
  const { minX, maxX, minY, maxY } = ctx.input.bounds
  return x >= minX && x <= maxX && y >= minY && y <= maxY
}

/** Whether a point is on the board: inside its outline, or inside the
 * bounds of a request that has none. */
export function isOnBoard(
  ctx: GridEscapePassContext,
  x: number,
  y: number,
): boolean {
  const outline = ctx.outline
  if (!outline) return isWithinBoundsOrOutlined(ctx, x, y)
  let inside = false
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i]!
    const b = outline[j]!
    if (
      a.y > y !== b.y > y &&
      x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside
  }
  return inside
}

/** True when routed copper of the request already sits on the pad. */
export function isPadUnderInputCopper(
  ctx: GridEscapePassContext,
  pad: GridEscapePad,
): boolean {
  return ctx.inputTraces.some((trace) =>
    (trace.route ?? []).some(
      (point) =>
        point.route_type !== "jumper" &&
        point.route_type !== "through_obstacle" &&
        ((point.route_type === "wire" && point.layer === pad.layers[0]) ||
          point.route_type === "via") &&
        Math.abs(point.x - pad.center.x) <= pad.width / 2 + 1e-6 &&
        Math.abs(point.y - pad.center.y) <= pad.height / 2 + 1e-6,
    ),
  )
}
