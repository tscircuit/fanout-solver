import type { Point2D } from "../types"
import { EscapeCopperIndex } from "./escape-copper-index"
import { findBallGrids } from "./find-ball-grids"
import type {
  ComponentId,
  ConnectionName,
  EscapeLandCopper,
  EscapeRules,
  GridEscapeConnection,
  GridEscapeInput,
  GridEscapePad,
  GridEscapePassContext,
  GridEscapeTrace,
  JobKey,
  LayerName,
  NetMemberId,
  WaitingPadKey,
} from "./grid-escape-types"
import { isOnLayer } from "./is-on-layer"
import { PadNetIndex } from "./pad-net-index"
import { pointToCopperDistance } from "./point-to-copper-distance"

/** Rules, in mm, for a request that sets none. */
const DEFAULT_TRACE_WIDTH_MM = 0.1
const DEFAULT_CLEARANCE_MM = 0.1
const DEFAULT_VIA_DIAMETER_MM = 0.3
const DEFAULT_VIA_HOLE_DIAMETER_MM = 0.15
const DEFAULT_VIA_HOLE_GAP_MM = 0.1

function getEscapeRules(input: GridEscapeInput): EscapeRules {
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
 * `unplatedHoleExtra`: what copper must keep from a hole beyond the plain
 * clearance. */
function padCopper(
  pad: GridEscapePad,
  unplatedHoleExtra: number,
): EscapeLandCopper {
  const isCircle = pad.shape === "circle"
  const turnDegrees =
    (((pad.ccwRotationDegrees ?? pad.rotation ?? 0) % 180) + 180) % 180
  let w = pad.width
  let h = pad.height
  let turn: EscapeLandCopper["turn"]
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
  const holeExtra = pad.isNonPlatedHole ? unplatedHoleExtra : 0
  const kind: EscapeLandCopper["kind"] = isCircle ? "circle" : "rect"
  const shared = {
    kind,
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

/** The outline of the board; undefined for a request that gives none. */
function getOutline(input: GridEscapeInput): Point2D[] | undefined {
  if (input.outline?.length) return input.outline
  return undefined
}

export function createGridEscapePassContext(params: {
  input: GridEscapeInput
  escapeLayers: readonly LayerName[]
  planeLayerByConnection: ReadonlyMap<ConnectionName, LayerName>
  preDrop: ReadonlySet<JobKey>
  keepOpen: ReadonlySet<WaitingPadKey>
}): GridEscapePassContext {
  const { input } = params
  const rules = getEscapeRules(input)
  const layers = [
    "top",
    ...Array.from({ length: input.layerCount - 2 }, (_, i) => `inner${i + 1}`),
    "bottom",
  ]
  const inputPads: GridEscapePad[] = input.obstacles
  const inputTraces: GridEscapeTrace[] = input.traces ?? []
  // Needed: a multi-layer point has no `layer` and matches no layer here.
  const connections = input.connections as GridEscapeConnection[]

  const padsByComponentId = new Map<ComponentId, GridEscapePad[]>()
  for (const pad of inputPads) {
    if (!pad.componentId || pad.isFanoutSourceKeepout) continue
    const pads = padsByComponentId.get(pad.componentId)
    if (pads) pads.push(pad)
    else padsByComponentId.set(pad.componentId, [pad])
  }
  const grids = findBallGrids(padsByComponentId)

  const copper = new EscapeCopperIndex()
  const unplatedHoleExtra = Math.max(
    0,
    (input.minTraceToHoleEdgeClearance ?? rules.clearance) - rules.clearance,
  )
  for (const pad of inputPads)
    if (!pad.isFanoutSourceKeepout)
      copper.add(padCopper(pad, unplatedHoleExtra))
  copper.addTraces(inputTraces, rules)
  // A point to connect with no copper under it is where a trace of its net
  // will end: other nets keep their distance from that end.
  for (const connection of connections)
    for (const point of connection.pointsToConnect) {
      const hasCopper = copper.nearPoint(point, 0).some((index) => {
        const o = copper.items[index]!
        return isOnLayer(o, point.layer) && pointToCopperDistance(point, o) <= 0
      })
      if (hasCopper) continue
      copper.add({
        kind: "circle",
        layers: new Set([point.layer]),
        ids: [connection.name, connection.source_trace_id].filter(
          (id): id is NetMemberId => Boolean(id),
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
  const outline = getOutline(input)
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
    inputPads,
    connections,
    inputTraces,
    rules,
    layers,
    escapeLayers: params.escapeLayers.filter((layer) => layers.includes(layer)),
    planeLayerByConnection: params.planeLayerByConnection,
    preDrop: params.preDrop,
    keepOpen: params.keepOpen,
    copper,
    padNets: new PadNetIndex({ obstacles: inputPads, connections }),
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
