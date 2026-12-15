import type {
  Obstacle,
  SimpleRouteConnection,
  SimpleRouteJson,
} from "@tscircuit/capacity-autorouter"
import type { FanoutBusSpec, FanoutSimplifiedPcbTrace, Point2D } from "../types"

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
  layer: string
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
  escapeLayers?: readonly string[]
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
  unplannedKeys: string[]
  /** Keys of the supply pads left without a via of their own. */
  walledSupplyKeys: string[]
  /** Pads waiting for a later request whose last way out this escape took. */
  closedWaitingPadKeys: string[]
}

/** Copper the escape keeps clear of: a pad, a trace segment or a via. */
export interface EscapeCopper {
  kind: "rect" | "circle" | "seg"
  /** Kept free for a pad that waits for a later request; not real copper. */
  held?: boolean
  /** A pad of a component, which a via may only sit on where the board
   * allows via in pad. */
  isComponentPad?: boolean
  /** Layers it is on; `null` for copper on every layer (a via, the edge). */
  layers: Set<string> | null
  /** Ids of its net: connection names, source traces, ports. */
  ids: string[]
  cx: number
  cy: number
  /** Bounding box of a rect, in mm. */
  w: number
  h: number
  /** Radius of a circle, half width of a segment, in mm. */
  r: number
  a?: Point2D
  b?: Point2D
  /** A rect turned by another angle than a quarter turn: its own frame. */
  turn?: { cos: number; sin: number; w: number; h: number }
}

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

export interface EscapeJob {
  key: string
  /**
   * `signal`: a connection joined over the lattice. `plane`: a supply pad
   * that ends in a via. `reserve`: a ball of the grid that waits for a later
   * request and keeps a via site. `door`: a waiting pad of another part that
   * keeps a short way out.
   */
  kind: "signal" | "plane" | "reserve" | "door"
  connection: GridEscapeConnection | null
  balls: EscapeBall[]
  others: GridEscapePoint[]
  /** Plane layer of a supply pad. */
  plane: string | null
  /** Ids of the job's own net. */
  own: Set<string>
  net: string
}

/** A job the site lattice found no path for, or only part of one. */
export interface UnplannedJob {
  key: string
  kind: EscapeJob["kind"]
  isPartlyPlanned: boolean
}

/** A supply pad on its way to a via of its plane. */
export interface SupplyDropJob {
  job: EscapeJob & { connection: GridEscapeConnection }
  net: string
  own: Set<string>
}

export interface PendingSignalJoin {
  job: EscapeJob & { connection: GridEscapeConnection }
  stillOpen: GridEscapePoint[]
  reached: GridEscapePoint[]
}

/** What one pass over the request shares between its steps. */
export interface GridEscapePassContext {
  input: GridEscapeInput
  connections: GridEscapeConnection[]
  inputTraces: GridEscapeTrace[]
  rules: EscapeRules
  /** Every copper layer, top first. */
  layers: string[]
  escapeLayers: string[]
  planeLayerByConnection: ReadonlyMap<string, string>
  /** Keys of the supply pads that take their via before anything else. */
  preDrop: ReadonlySet<string>
  /** Waiting pads whose first way out is held before anything is laid. */
  keepOpen: ReadonlySet<string>
  copper: import("./escape-copper-index").EscapeCopperIndex
  padNets: import("./pad-net-index").PadNetIndex
  padsByComponentId: Map<string, GridEscapePad[]>
  grids: Map<string, BallGrid>
  /** The grid with the most pads; its lattice spans the whole board. */
  mainGridId: string | undefined
  outline: Point2D[] | undefined

  fanoutTraces: GridEscapeTrace[]
  /** How many traces each job key has, so that a signal two grids plan in
   * turn numbers its traces on. */
  traceCountByJobKey: Map<string, number>
  /** Supply pad keys that got their via. */
  handledKeys: Set<string>
  unplannedJobs: UnplannedJob[]
  /** Ball grids whose negotiation ran out of rounds. */
  outOfRoundsComponentIds: string[]
  doneConnectionNames: Set<string>
  /** Connections some job already covers. */
  jobConnectionNames: Set<string>
  supplyJoins: SupplyDropJob[]
  pendingJoins: PendingSignalJoin[]
  /** Points the downstream router still joins, per connection. */
  leftoverPoints: Map<string, GridEscapePoint[]>

  waitingPads: GridEscapePad[] | undefined
  wayOutByPad: Map<GridEscapePad, PadDrop | null>
  closedWaitingPadKeys: Set<string>
}
