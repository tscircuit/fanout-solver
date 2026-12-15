import type {
  Obstacle,
  SimpleRouteConnection,
  SimpleRouteJson,
} from "@tscircuit/capacity-autorouter"
import type { FanoutBusSpec, FanoutSimplifiedPcbTrace, Point2D } from "../types"
import type { EscapeCopperIndex } from "./escape-copper-index"
import type { PadNetIndex } from "./pad-net-index"

/** Name of a connection of the request. */
export type ConnectionName = string

/** Id of the component a pad belongs to. */
export type ComponentId = string

/** Name of a copper layer: `top`, `inner1` and on, `bottom`. */
export type LayerName = string

/** An id a net goes by: a connection name, a source trace or a port. */
export type NetMemberId = string

/** The name the pad net index gives a net. */
export type NetName = string

/** Key of an escape job. */
export type JobKey = string

/** Key of a pad that waits for a later request. */
export type WaitingPadKey = string

/** A position written out as text, with its layer where that matters. */
export type PositionKey = string

/** Column and row of a square cell of a spatial lookup, as `column,row`. */
export type BucketKey = string

/** Board rules the escape reads beyond the shared SimpleRouteJson fields. */
export type GridEscapeInput = SimpleRouteJson & {
  allowViaInPad?: boolean
  minTraceToHoleEdgeClearance?: number
  minBoardEdgeClearance?: number
}

/** A request obstacle with the shape facts Core attaches to pads. */
export type GridEscapePad = Obstacle & {
  shape?: string
  rotation?: number
  isFanoutSourceKeepout?: boolean
  isNonPlatedHole?: boolean
}

/** The part of a pad the escape needs; also stands in for a point with no
 * pad under it. Board mm, +X right, +Y up. */
export type EscapePadShape = Pick<
  GridEscapePad,
  "center" | "width" | "height" | "connectedTo" | "layers"
>

/**
 * A point of a connection on one layer. A multi-layer point carries no
 * `layer`; it matches no pad and no escape layer here, so it is left to the
 * downstream router.
 */
export interface GridEscapePoint extends Point2D {
  layer: LayerName
  pointId?: string
  pcb_port_id?: string
}

export type GridEscapeConnection = Omit<
  SimpleRouteConnection,
  "pointsToConnect"
> & {
  pointsToConnect: GridEscapePoint[]
  source_trace_id?: string
}

export type GridEscapeTrace = FanoutSimplifiedPcbTrace & {
  source_trace_id?: string
}

export type GridEscapeRoutePoint = GridEscapeTrace["route"][number]

export interface GridEscapeSolverOptions {
  /** Layers escape copper may run on. Defaults to top and bottom. */
  escapeLayers?: readonly LayerName[]
  /**
   * Buses of the request. A bus that terminates on a plane names the plane
   * layer its connections drop to; every other field is ignored.
   */
  buses?: readonly Pick<FanoutBusSpec, "connectionNames" | "termination">[]
}

export interface GridEscapeSolverOutput {
  /** The request for the downstream router: the connections still open and
   * every trace, the escape traces included. */
  simpleRouteJson: GridEscapeInput
  fanoutTraces: GridEscapeTrace[]
  /** Keys of the jobs the site lattice found no path for, or only part of
   * one. */
  unplannedKeys: JobKey[]
  /** Keys of the supply pads left without a via of their own. */
  walledSupplyKeys: JobKey[]
  /** Pads waiting for a later request whose last way out this escape took. */
  closedWaitingPadKeys: WaitingPadKey[]
}

/** A straight centre line from `a` to `b`, in mm. */
export interface Segment {
  a: Point2D
  b: Point2D
}

/** A centre line on one layer. */
export interface LayerSegment extends Segment {
  layer: LayerName
}

interface EscapeCopperBase {
  /** Kept free for a pad that waits for a later request; not real copper. */
  held?: boolean
  /** A pad of a component, which a via may only sit on where the board
   * allows via in pad. */
  isComponentPad?: boolean
  /** Layers it is on; `null` for copper on every layer (a via, the edge). */
  layers: Set<LayerName> | null
  /** Ids of its net: connection names, source traces, ports. */
  ids: NetMemberId[]
  cx: number
  cy: number
  /** Bounding box of a rect, in mm. */
  w: number
  h: number
  /** Radius of a circle, half width of a segment, in mm. */
  r: number
}

/** A pad or a via. */
export interface EscapeLandCopper extends EscapeCopperBase {
  kind: "rect" | "circle"
  /** A rect turned by another angle than a quarter turn: its own frame. */
  turn?: { cos: number; sin: number; w: number; h: number }
}

/** A trace segment, or a stretch of the board edge. */
interface EscapeSegmentCopper extends EscapeCopperBase, Segment {
  kind: "seg"
}

/** Copper the escape keeps clear of: a pad, a trace segment or a via. */
export type EscapeCopper = EscapeLandCopper | EscapeSegmentCopper

/** Geometry rules of one request, in mm. */
export interface EscapeRules {
  traceWidth: number
  halfTraceWidth: number
  clearance: number
  viaDiameter: number
  viaRadius: number
  viaHoleDiameter: number
  /** Least centre distance of two via holes. */
  viaHoleSpacing: number
}

/** A package whose single-layer pads sit on one square lattice. */
export interface BallGrid {
  pads: GridEscapePad[]
  pitch: number
  x0: number
  y0: number
  nx: number
  ny: number
}

/** A pad's run on its own layer to a through via. */
export interface PadDrop {
  /** Centre line, pad centre first. */
  pts: Point2D[]
  /** Where the via is. */
  end: Point2D
  /** Whether the via is new, as opposed to one the net already has. */
  goalNew: boolean
}

export interface EscapeBall {
  point: GridEscapePoint
  pad: EscapePadShape
  /** Not a ball of the planned grid: a pad of another part. */
  offGrid?: boolean
}

interface EscapeJobBase {
  key: JobKey
  balls: EscapeBall[]
  others: GridEscapePoint[]
  /** Plane layer of a supply pad. */
  plane: LayerName | null
  /** Ids of the job's own net. */
  own: Set<NetMemberId>
  net: NetName
}

/** A job for a connection of the request. */
export interface ConnectionEscapeJob extends EscapeJobBase {
  /**
   * `signal`: a connection joined over the lattice. `plane`: a supply pad
   * that ends in a via.
   */
  kind: "signal" | "plane"
  connection: GridEscapeConnection
}

/** A job for a pad that waits for a later request. */
interface WaitingEscapeJob extends EscapeJobBase {
  /**
   * `reserve`: a ball of the grid that waits for a later request and keeps a
   * via site. `door`: a waiting pad of another part that keeps a short way
   * out.
   */
  kind: "reserve" | "door"
  connection: null
}

export type EscapeJob = ConnectionEscapeJob | WaitingEscapeJob

/** A job the site lattice found no path for, or only part of one. */
interface UnplannedJob {
  key: JobKey
  kind: EscapeJob["kind"]
  isPartlyPlanned: boolean
}

/** A supply pad on its way to a via of its plane. */
export interface SupplyDropJob {
  job: ConnectionEscapeJob
  net: NetName
  own: Set<NetMemberId>
}

interface PendingSignalJoin {
  job: ConnectionEscapeJob
  stillOpen: GridEscapePoint[]
  reached: GridEscapePoint[]
}

/** What one pass over the request shares between its steps. */
export interface GridEscapePassContext {
  input: GridEscapeInput
  /** The obstacles of the request. */
  inputPads: GridEscapePad[]
  connections: GridEscapeConnection[]
  inputTraces: GridEscapeTrace[]
  rules: EscapeRules
  /** Every copper layer, top first. */
  layers: LayerName[]
  escapeLayers: LayerName[]
  planeLayerByConnection: ReadonlyMap<ConnectionName, LayerName>
  /** Keys of the supply pads that take their via before anything else. */
  preDrop: ReadonlySet<JobKey>
  /** Waiting pads whose first way out is held before anything is laid. */
  keepOpen: ReadonlySet<WaitingPadKey>
  copper: EscapeCopperIndex
  padNets: PadNetIndex
  padsByComponentId: Map<ComponentId, GridEscapePad[]>
  grids: Map<ComponentId, BallGrid>
  /** The grid with the most pads; its lattice spans the whole board. */
  mainGridId: ComponentId | undefined
  outline: Point2D[] | undefined

  fanoutTraces: GridEscapeTrace[]
  /** How many traces each job key has, so that a signal two grids plan in
   * turn numbers its traces on. */
  traceCountByJobKey: Map<JobKey, number>
  /** Supply pad keys that got their via. */
  handledKeys: Set<JobKey>
  unplannedJobs: UnplannedJob[]
  /** Ball grids whose negotiation ran out of rounds. */
  outOfRoundsComponentIds: ComponentId[]
  doneConnectionNames: Set<ConnectionName>
  /** Connections some job already covers. */
  jobConnectionNames: Set<ConnectionName>
  supplyJoins: SupplyDropJob[]
  pendingJoins: PendingSignalJoin[]
  /** Points the downstream router still joins, per connection. */
  leftoverPoints: Map<ConnectionName, GridEscapePoint[]>

  waitingPads: GridEscapePad[] | undefined
  wayOutByPad: Map<GridEscapePad, PadDrop | null>
  closedWaitingPadKeys: Set<WaitingPadKey>
}
