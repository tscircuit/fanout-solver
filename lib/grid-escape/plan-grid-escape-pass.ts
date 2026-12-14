import { collectBallGridJobs } from "./collect-ball-grid-jobs"
import { findPadAt } from "./create-grid-escape-pass-context"
import { dropSupplyPad } from "./drop-supply-pad"
import { emitLatticePlanTraces } from "./emit-lattice-plan-traces"
import { MIN_BALL_GRID_LINES, MIN_BALL_GRID_PAD_COUNT } from "./find-ball-grids"
import type {
  BallGrid,
  EscapePadShape,
  GridEscapeConnection,
  GridEscapePassContext,
  GridEscapePoint,
  GridEscapeTrace,
  SupplyDropJob,
} from "./grid-escape-types"
import { joinSignalPad } from "./join-signal-pad"
import { LatticeNegotiation } from "./lattice-negotiation"
import { SiteLattice } from "./site-lattice"
import { holdRequestedWaysOut } from "./waiting-pad-ways-out"

export interface GridEscapePassResult {
  fanoutTraces: GridEscapeTrace[]
  /** Connections the downstream router still has to route. */
  connections: GridEscapeConnection[]
  unplannedKeys: string[]
  walledSupplyKeys: string[]
  closedWaitingPadKeys: string[]
}

function getSupplyKey(connectionName: string): string {
  return `${connectionName}#plane0`
}

function createSupplyDropJob(
  ctx: GridEscapePassContext,
  connection: GridEscapeConnection,
  pad: EscapePadShape,
): SupplyDropJob {
  const point = connection.pointsToConnect[0]!
  const own = new Set(
    [
      connection.name,
      connection.source_trace_id,
      ...(pad.connectedTo ?? []),
    ].filter((id): id is string => Boolean(id)),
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

/** Ball-grid packages too coarse for a planned lattice: rows and columns of
 * pads that fill most of their rectangle. */
function findCoarseBallGridIds(ctx: GridEscapePassContext): Set<string> {
  const ids = new Set<string>()
  for (const [componentId, pads] of ctx.padsByComponentId) {
    if (ctx.grids.has(componentId)) continue
    const single = pads.filter((pad) => pad.layers.length === 1)
    if (single.length < MIN_BALL_GRID_PAD_COUNT) continue
    const xs = new Set(single.map((pad) => pad.center.x.toFixed(3)))
    const ys = new Set(single.map((pad) => pad.center.y.toFixed(3)))
    if (
      xs.size >= MIN_BALL_GRID_LINES &&
      ys.size >= MIN_BALL_GRID_LINES &&
      xs.size * ys.size <= single.length * 2
    )
      ids.add(componentId)
  }
  return ids
}

/**
 * Supply balls of coarse ball-grid packages take their via before the
 * signals are planned around them. So does a supply pad of any other part
 * that an earlier pass left walled in; those go first of all.
 */
function dropSupplyPadsFirst(ctx: GridEscapePassContext): void {
  const coarseGridIds = findCoarseBallGridIds(ctx)
  const isLeftBefore = (connection: GridEscapeConnection) =>
    ctx.preDrop.has(getSupplyKey(connection.name))
  const leftFirst = [...ctx.connections].sort(
    (a, b) => Number(isLeftBefore(b)) - Number(isLeftBefore(a)),
  )
  for (const connection of leftFirst) {
    if (
      !ctx.planeLayerByConnection.get(connection.name) ||
      connection.pointsToConnect.length !== 1
    )
      continue
    const found = findPadAt(ctx, connection.pointsToConnect[0]!)
    if (!found) continue
    const wasWalledBefore =
      !ctx.grids.has(found.componentId) && isLeftBefore(connection)
    if (!coarseGridIds.has(found.componentId) && !wasWalledBefore) continue
    const supply = createSupplyDropJob(ctx, connection, found.pad)
    ctx.jobConnectionNames.add(connection.name)
    if (!dropSupplyPad(ctx, supply)) ctx.supplyJoins.push(supply)
  }
}

/** Plans one ball grid on its site lattice and joins what the lattice left
 * open on a fine grid. Yields after each round of the negotiation. */
function* planBallGrid(
  ctx: GridEscapePassContext,
  componentId: string,
  grid: BallGrid,
): Generator<void, void> {
  const jobs = collectBallGridJobs(ctx, componentId, grid)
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

  const lattice = new SiteLattice(ctx, grid, componentId === ctx.mainGridId)
  const negotiation = new LatticeNegotiation(ctx, lattice, jobs)
  yield* negotiation.negotiate()
  const firstLatticeTrace = ctx.fanoutTraces.length
  emitLatticePlanTraces(ctx, lattice, jobs, negotiation.plans)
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
    const at = ctx.unplannedKeys.indexOf(`${pending.job.key} (partly)`)
    if (at >= 0) ctx.unplannedKeys.splice(at, 1)
  }
}

/** A supply pad without a via of its own is handed on as a connection to the
 * nearest via its net has. */
function getSupplyJoinConnections(
  ctx: GridEscapePassContext,
): Map<string, GridEscapeConnection> {
  const netVias: { x: number; y: number; ids: Set<string> }[] = []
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
            ].filter((id): id is string => Boolean(id)),
          ),
        })
  const planeNetByConnection = new Map<string, string>()
  for (const connection of ctx.connections) {
    if (!ctx.planeLayerByConnection.has(connection.name)) continue
    const pad = findPadAt(ctx, connection.pointsToConnect[0]!)?.pad
    const net = (pad?.connectedTo ?? []).find((id) =>
      id.startsWith("source_net"),
    )
    if (net) planeNetByConnection.set(connection.name, net)
  }
  const joins = new Map<string, GridEscapeConnection>()
  for (const supply of ctx.supplyJoins) {
    const { connection } = supply.job
    const point: GridEscapePoint = supply.job.balls[0]!.point
    const net = planeNetByConnection.get(connection.name)
    let nearest: { x: number; y: number } | null = null
    let nearestDistance = Infinity
    for (const via of netVias) {
      const isSameNet = net
        ? [...via.ids].some((id) => planeNetByConnection.get(id) === net)
        : [...via.ids].some((id) => supply.own.has(id))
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
 * supply pads that go first, plan each fine-pitch ball grid on its lattice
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
    yield* planBallGrid(ctx, componentId, grid)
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
      createSupplyDropJob(
        ctx,
        connection,
        findPadAt(ctx, point)?.pad ?? {
          center: { x: point.x, y: point.y },
          width: 0,
          height: 0,
          connectedTo: [connection.name],
          layers: [point.layer],
        },
      ),
    )
  }
  for (let k = ctx.supplyJoins.length - 1; k >= 0; k--)
    if (dropSupplyPad(ctx, ctx.supplyJoins[k]!)) ctx.supplyJoins.splice(k, 1)

  const supplyJoinConnections = getSupplyJoinConnections(ctx)
  const connections = ctx.connections.flatMap((connection) => {
    if (ctx.doneConnectionNames.has(connection.name)) return []
    const join = supplyJoinConnections.get(connection.name)
    if (join) return [join]
    // A supply pad is served by its via; one left without is reported.
    if (
      ctx.planeLayerByConnection.has(connection.name) &&
      connection.pointsToConnect.length === 1
    )
      return []
    const points =
      ctx.leftoverPoints.get(connection.name) ?? connection.pointsToConnect
    return points.length >= 2
      ? [{ ...connection, pointsToConnect: points }]
      : []
  })
  return {
    fanoutTraces: ctx.fanoutTraces,
    connections,
    unplannedKeys: ctx.unplannedKeys.filter((key) => !ctx.handledKeys.has(key)),
    walledSupplyKeys: ctx.supplyJoins.map((supply) => supply.job.key),
    closedWaitingPadKeys: [...ctx.closedWaitingPadKeys],
  }
}
