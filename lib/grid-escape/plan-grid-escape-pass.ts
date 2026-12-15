import { collectBallGridJobs } from "./collect-ball-grid-jobs"
import { dropSupplyPad } from "./drop-supply-pad"
import { emitLatticePlanTraces } from "./emit-lattice-plan-traces"
import { findPadAt } from "./find-pad-at"
import type {
  BallGrid,
  ComponentId,
  ConnectionName,
  EscapePadShape,
  GridEscapeConnection,
  GridEscapePassContext,
  GridEscapePoint,
  GridEscapeTrace,
  JobKey,
  NetMemberId,
  SupplyDropJob,
  WaitingPadKey,
} from "./grid-escape-types"
import { holdRequestedWaysOut } from "./hold-requested-ways-out"
import { joinSignalPad } from "./join-signal-pad"
import { LatticeNegotiation } from "./lattice-negotiation"
import { SiteLattice } from "./site-lattice"

export interface GridEscapePassResult {
  fanoutTraces: GridEscapeTrace[]
  /** Connections the downstream router still has to route. */
  connections: GridEscapeConnection[]
  unplannedKeys: JobKey[]
  /** Keys of the supply pads among the unplanned jobs. */
  unplannedSupplyKeys: JobKey[]
  walledSupplyKeys: JobKey[]
  /** Keys of the walled-in supply pads whose net has no via anywhere to be
   * joined to: nothing downstream can serve them. */
  unservedSupplyKeys: JobKey[]
  closedWaitingPadKeys: WaitingPadKey[]
  /** Ball grids whose negotiation ran out of rounds. */
  outOfRoundsComponentIds: ComponentId[]
}

function getSupplyKey(connectionName: ConnectionName): JobKey {
  return `${connectionName}#plane0`
}

function createSupplyDropJob(
  ctx: GridEscapePassContext,
  params: { connection: GridEscapeConnection; pad: EscapePadShape },
): SupplyDropJob {
  const { connection, pad } = params
  const point = connection.pointsToConnect[0]!
  const own = new Set(
    [
      connection.name,
      connection.source_trace_id,
      ...(pad.connectedTo ?? []),
    ].filter((id): id is NetMemberId => Boolean(id)),
  )
  return {
    job: {
      key: getSupplyKey(connection.name),
      kind: "plane",
      connection,
      balls: [{ point, pad }],
      others: [],
      plane: ctx.planeLayerByConnection.get(connection.name)!,
      own,
      net: connection.name,
    },
    net: connection.name,
    own,
  }
}

/**
 * A supply pad outside the ball grids that an earlier pass left walled in
 * takes its via before anything is planned around it.
 */
function dropSupplyPadsFirst(ctx: GridEscapePassContext): void {
  for (const connection of ctx.connections) {
    if (
      !ctx.preDrop.has(getSupplyKey(connection.name)) ||
      !ctx.planeLayerByConnection.get(connection.name) ||
      connection.pointsToConnect.length !== 1
    )
      continue
    const found = findPadAt(ctx, connection.pointsToConnect[0]!)
    if (!found || ctx.grids.has(found.componentId)) continue
    const supply = createSupplyDropJob(ctx, { connection, pad: found.pad })
    ctx.jobConnectionNames.add(connection.name)
    if (!dropSupplyPad(ctx, supply)) ctx.supplyJoins.push(supply)
  }
}

/** Plans one ball grid on its site lattice and joins what the lattice left
 * open on a fine grid. Yields after each round of the negotiation. */
function* planBallGrid(
  ctx: GridEscapePassContext,
  params: { componentId: ComponentId; grid: BallGrid },
): Generator<void, void> {
  const { componentId, grid } = params
  const jobs = collectBallGridJobs(ctx, params)
  // A field with nothing of this request on it is left alone.
  if (!jobs.length) return
  for (let k = jobs.length - 1; k >= 0; k--) {
    const job = jobs[k]!
    if (job.kind !== "plane" || !job.connection || !ctx.preDrop.has(job.key))
      continue
    const supply = {
      job: { ...job, connection: job.connection },
      net: job.net,
      own: job.own,
    }
    if (dropSupplyPad(ctx, supply)) jobs.splice(k, 1)
  }
  if (jobs.every((job) => job.kind === "reserve")) return

  const lattice = new SiteLattice({
    ctx,
    grid,
    isMainGrid: componentId === ctx.mainGridId,
  })
  const negotiation = new LatticeNegotiation({ ctx, lattice, jobs })
  yield* negotiation.negotiate()
  if (negotiation.hasRunOutOfRounds)
    ctx.outOfRoundsComponentIds.push(componentId)
  const firstLatticeTrace = ctx.fanoutTraces.length
  emitLatticePlanTraces(ctx, { lattice, jobs, plans: negotiation.plans })
  ctx.copper.addTraces(ctx.fanoutTraces.slice(firstLatticeTrace), ctx.rules)

  for (const pending of ctx.pendingJoins.splice(0)) {
    const { connection } = pending.job
    const reached = [...pending.reached]
    const stillOpen = pending.stillOpen.filter((point, k) => {
      const isJoined = joinSignalPad(ctx, {
        connection,
        point,
        ownIds: pending.job.own,
        reachedPoints: reached,
        tag: `join${k}`,
      })
      if (isJoined) reached.push(point)
      return !isJoined
    })
    if (stillOpen.length) continue
    ctx.leftoverPoints.delete(connection.name)
    ctx.doneConnectionNames.add(connection.name)
    const at = ctx.unplannedJobs.findIndex(
      (unplanned) =>
        unplanned.isPartlyPlanned && unplanned.key === pending.job.key,
    )
    if (at >= 0) ctx.unplannedJobs.splice(at, 1)
  }
}

/** A supply pad without a via of its own is handed on as a connection to the
 * nearest via its net has. */
function getSupplyJoinConnections(
  ctx: GridEscapePassContext,
): Map<ConnectionName, GridEscapeConnection> {
  const netVias: { x: number; y: number; ids: Set<NetMemberId> }[] = []
  for (const trace of [...ctx.inputTraces, ...ctx.fanoutTraces])
    for (const point of trace.route ?? [])
      if (point.route_type === "via")
        netVias.push({
          x: point.x,
          y: point.y,
          ids: new Set(
            [
              trace.connection_name,
              ...(trace.connectsTo ?? []),
              trace.source_trace_id,
            ].filter((id): id is NetMemberId => Boolean(id)),
          ),
        })
  const joins = new Map<ConnectionName, GridEscapeConnection>()
  for (const supply of ctx.supplyJoins) {
    const { connection } = supply.job
    const point: GridEscapePoint = supply.job.balls[0]!.point
    let nearest: { x: number; y: number } | null = null
    let nearestDistance = Infinity
    for (const via of netVias) {
      const isSameNet = [...via.ids].some((id) =>
        ctx.padNets.areOnOneNet(id, connection.name),
      )
      if (!isSameNet) continue
      const distance = Math.hypot(via.x - point.x, via.y - point.y)
      if (distance < nearestDistance) {
        nearestDistance = distance
        nearest = via
      }
    }
    if (nearest)
      joins.set(connection.name, {
        ...connection,
        pointsToConnect: [
          point,
          {
            x: nearest.x,
            y: nearest.y,
            layer: point.layer,
            pointId: `escape-join:${supply.job.key}`,
          },
        ],
      })
  }
  return joins
}

/**
 * One pass over the request: hold the ways out it was told to keep, drop the
 * supply pads that go first, plan each ball grid on its lattice
 * (smaller grids first with a local lattice, the main grid last over the
 * whole board), then drop the supply pads no lattice served. Yields between
 * those steps and after each negotiation round.
 */
export function* planGridEscapePass(
  ctx: GridEscapePassContext,
): Generator<void, GridEscapePassResult> {
  holdRequestedWaysOut(ctx)
  dropSupplyPadsFirst(ctx)
  yield

  const gridOrder = [...ctx.grids.entries()].sort(
    (a, b) =>
      (a[0] === ctx.mainGridId ? 1 : 0) - (b[0] === ctx.mainGridId ? 1 : 0),
  )
  for (const [componentId, grid] of gridOrder) {
    yield* planBallGrid(ctx, { componentId, grid })
    yield
  }

  // Supply pads no ball grid planned drop the same way.
  for (const connection of ctx.connections) {
    if (
      !ctx.planeLayerByConnection.get(connection.name) ||
      connection.pointsToConnect.length !== 1 ||
      ctx.jobConnectionNames.has(connection.name)
    )
      continue
    const point = connection.pointsToConnect[0]!
    ctx.supplyJoins.push(
      createSupplyDropJob(ctx, {
        connection,
        pad: findPadAt(ctx, point)?.pad ?? {
          center: { x: point.x, y: point.y },
          width: 0,
          height: 0,
          connectedTo: [connection.name],
          layers: [point.layer],
        },
      }),
    )
  }
  for (let k = ctx.supplyJoins.length - 1; k >= 0; k--)
    if (dropSupplyPad(ctx, ctx.supplyJoins[k]!)) ctx.supplyJoins.splice(k, 1)

  const supplyJoinConnections = getSupplyJoinConnections(ctx)
  const connections = ctx.connections.flatMap((connection) => {
    if (ctx.doneConnectionNames.has(connection.name)) return []
    const join = supplyJoinConnections.get(connection.name)
    if (join) return [join]
    // A supply pad is served by its via. One left without, and without a
    // via of its net to join, fails the solve.
    if (
      ctx.planeLayerByConnection.has(connection.name) &&
      connection.pointsToConnect.length === 1
    )
      return []
    const points =
      ctx.leftoverPoints.get(connection.name) ?? connection.pointsToConnect
    if (points.length < 2) return []
    return [{ ...connection, pointsToConnect: points }]
  })
  const unplannedJobs = ctx.unplannedJobs.filter(
    (unplanned) => !ctx.handledKeys.has(unplanned.key),
  )
  return {
    fanoutTraces: ctx.fanoutTraces,
    connections,
    unplannedKeys: unplannedJobs.map((unplanned) => unplanned.key),
    unplannedSupplyKeys: unplannedJobs
      .filter((unplanned) => unplanned.kind === "plane")
      .map((unplanned) => unplanned.key),
    walledSupplyKeys: ctx.supplyJoins.map((supply) => supply.job.key),
    unservedSupplyKeys: ctx.supplyJoins
      .filter(
        (supply) => !supplyJoinConnections.has(supply.job.connection.name),
      )
      .map((supply) => supply.job.key),
    closedWaitingPadKeys: [...ctx.closedWaitingPadKeys],
    outOfRoundsComponentIds: ctx.outOfRoundsComponentIds,
  }
}
