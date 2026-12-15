import { findPadAt } from "./find-pad-at"
import type {
  BallGrid,
  ComponentId,
  ConnectionName,
  EscapeBall,
  EscapeJob,
  EscapePadShape,
  GridEscapePassContext,
  GridEscapePoint,
  NetMemberId,
  PositionKey,
} from "./grid-escape-types"
import { isPadUnderInputCopper } from "./is-pad-under-input-copper"

/** A supply pad off the escape layers still counts as beside the field
 * within this margin of it, in mm. */
const FIELD_MARGIN_MM = 1.5

/** A point with no pad under it, as a pad of no size. */
function barePad(
  point: GridEscapePoint,
  connectionName: ConnectionName,
): EscapePadShape {
  return {
    center: { x: point.x, y: point.y },
    width: 0,
    height: 0,
    connectedTo: [connectionName],
    layers: [point.layer],
  }
}

/** Whether a point is on a pad of a ball grid that is planned. */
function isOnPlannedGrid(
  ctx: GridEscapePassContext,
  point: GridEscapePoint,
): boolean {
  const found = findPadAt(ctx, point)
  return Boolean(found && ctx.grids.has(found.componentId))
}

/** Whether a point is on a pad of the main grid. */
function isOnMainGrid(
  ctx: GridEscapePassContext,
  point: GridEscapePoint,
): boolean {
  return findPadAt(ctx, point)?.componentId === ctx.mainGridId
}

/** Whether a point lies beside the grid's field, within `FIELD_MARGIN_MM`. */
function isBesideField(grid: BallGrid, q: GridEscapePoint): boolean {
  return (
    q.x > grid.x0 - FIELD_MARGIN_MM &&
    q.x < grid.x0 + (grid.nx - 1) * grid.pitch + FIELD_MARGIN_MM &&
    q.y > grid.y0 - FIELD_MARGIN_MM &&
    q.y < grid.y0 + (grid.ny - 1) * grid.pitch + FIELD_MARGIN_MM
  )
}

/** A ball on the rim of its grid is open to the outside on its own layer. */
function isOnRim(grid: BallGrid, ball: EscapeBall): boolean {
  const column = Math.round((ball.point.x - grid.x0) / grid.pitch)
  const row = Math.round((ball.point.y - grid.y0) / grid.pitch)
  return (
    column === 0 || row === 0 || column === grid.nx - 1 || row === grid.ny - 1
  )
}

/** A point of a connection that is not a ball of the grid, as a ball: on
 * its pad, or on a bare pad of the connection. */
function getOffGridBall(
  ctx: GridEscapePassContext,
  params: { point: GridEscapePoint; connectionName: ConnectionName },
): EscapeBall {
  const { point, connectionName } = params
  return {
    point,
    pad: findPadAt(ctx, point)?.pad ?? barePad(point, connectionName),
    offGrid: true,
  }
}

/**
 * The jobs one ball grid's lattice plans. From the request: a signal job per
 * connection with a ball on the grid, and a plane job per supply ball. A
 * signal with a ball on the main grid is planned there alone when its balls
 * here are on the rim; one that an earlier grid planned goes on from the
 * points that plan left. The
 * main grid, whose lattice spans the board, also takes the connections with
 * no ball on any planned grid: supply pads on an escape layer or beside the
 * field, and signals from their pads on the escape layers. Besides those,
 * every ball of the grid that waits for a later request reserves a via site,
 * and on the main grid every waiting pad of another part keeps a door.
 * Returns no jobs when the request has nothing on this grid.
 */
export function collectBallGridJobs(
  ctx: GridEscapePassContext,
  params: { componentId: ComponentId; grid: BallGrid },
): EscapeJob[] {
  const { componentId, grid } = params
  const isMainGrid = componentId === ctx.mainGridId
  const jobs: EscapeJob[] = []
  // Balls of this grid whose signal the main grid plans.
  const mainGridSignalPads = new Set<EscapePadShape>()
  for (const connection of ctx.connections) {
    if (ctx.doneConnectionNames.has(connection.name)) continue
    const points =
      ctx.leftoverPoints.get(connection.name) ?? connection.pointsToConnect
    const balls: EscapeBall[] = []
    const others: GridEscapePoint[] = []
    for (const point of points) {
      const found = findPadAt(ctx, point)
      if (found && found.componentId === componentId)
        balls.push({ point, pad: found.pad })
      else others.push(point)
    }
    const plane = ctx.planeLayerByConnection.get(connection.name) ?? null
    // The main grid's lattice spans the board and reaches a ball on the rim
    // of this grid. A ball further in leaves through this grid's lattice
    // first, and the main grid goes on from where that plan stopped.
    if (
      !isMainGrid &&
      !plane &&
      balls.length &&
      others.some((q) => isOnMainGrid(ctx, q)) &&
      balls.every((ball) => isOnRim(grid, ball))
    ) {
      for (const ball of balls) mainGridSignalPads.add(ball.pad)
      continue
    }
    if (
      !balls.length &&
      plane &&
      isMainGrid &&
      connection.pointsToConnect.length === 1 &&
      !ctx.jobConnectionNames.has(connection.name) &&
      (isBesideField(grid, others[0]!) ||
        ctx.escapeLayers.includes(others[0]!.layer)) &&
      !isOnPlannedGrid(ctx, others[0]!)
    ) {
      balls.push(
        getOffGridBall(ctx, {
          point: others[0]!,
          connectionName: connection.name,
        }),
      )
      others.length = 0
    }
    if (!balls.length && !plane && isMainGrid && points.length >= 2)
      for (let k = others.length - 1; k >= 0; k--) {
        const q = others[k]!
        if (!ctx.escapeLayers.includes(q.layer) || isOnPlannedGrid(ctx, q))
          continue
        balls.push(
          getOffGridBall(ctx, { point: q, connectionName: connection.name }),
        )
        others.splice(k, 1)
      }
    if (!balls.length) continue
    // A pad that names no id is on the net of its connection.
    const connectionNet = ctx.padNets.getNet(connection.name)!
    const own = new Set(
      [
        connection.name,
        connection.source_trace_id,
        ...balls.flatMap((ball) => ball.pad.connectedTo ?? []),
      ].filter((id): id is NetMemberId => Boolean(id)),
    )
    for (const q of connection.pointsToConnect)
      for (const id of findPadAt(ctx, q)?.pad.connectedTo ?? []) own.add(id)
    if (plane)
      balls.forEach((ball, index) => {
        jobs.push({
          key: `${connection.name}#plane${index}`,
          kind: "plane",
          connection,
          balls: [ball],
          others: [],
          plane,
          own,
          net: ctx.padNets.getPadNet(ball.pad) ?? connectionNet,
        })
      })
    else if (balls.length + others.length >= 2)
      jobs.push({
        key: connection.name,
        kind: "signal",
        connection,
        balls,
        others,
        plane: null,
        own,
        net: ctx.padNets.getPadNet(balls[0]!.pad) ?? connectionNet,
      })
  }
  if (!jobs.length && !mainGridSignalPads.size) return jobs
  for (const job of jobs)
    if (job.connection) ctx.jobConnectionNames.add(job.connection.name)

  const requestPads = new Set([
    ...jobs.flatMap((job) => job.balls.map((ball) => ball.pad)),
    ...mainGridSignalPads,
  ])
  for (const pad of grid.pads) {
    if (requestPads.has(pad)) continue
    if (!ctx.padNets.hasNetToJoin(pad) || isPadUnderInputCopper(ctx, pad))
      continue
    const id = pad.connectedTo[0]
    jobs.push({
      key: `reserve:${id}@${pad.center.x.toFixed(4)},${pad.center.y.toFixed(4)}`,
      kind: "reserve",
      connection: null,
      balls: [
        {
          point: { x: pad.center.x, y: pad.center.y, layer: pad.layers[0]! },
          pad,
        },
      ],
      others: [],
      plane: null,
      own: new Set(pad.connectedTo),
      net: ctx.padNets.getPadNet(pad)!,
    })
  }
  if (isMainGrid) {
    const requestPoints = new Set<PositionKey>(
      jobs.flatMap((job) =>
        job.balls.map(
          (ball) =>
            `${ball.point.x.toFixed(4)},${ball.point.y.toFixed(4)},${ball.point.layer}`,
        ),
      ),
    )
    for (const pad of ctx.inputPads) {
      if (
        !pad.componentId ||
        ctx.grids.has(pad.componentId) ||
        pad.layers.length !== 1 ||
        !ctx.escapeLayers.includes(pad.layers[0]!) ||
        pad.isFanoutSourceKeepout
      )
        continue
      if (!ctx.padNets.hasNetToJoin(pad)) continue
      if (
        requestPoints.has(
          `${pad.center.x.toFixed(4)},${pad.center.y.toFixed(4)},${pad.layers[0]}`,
        ) ||
        isPadUnderInputCopper(ctx, pad)
      )
        continue
      const id = pad.connectedTo[0]
      jobs.push({
        key: `door:${id}@${pad.center.x.toFixed(2)},${pad.center.y.toFixed(2)}`,
        kind: "door",
        connection: null,
        balls: [
          {
            point: { x: pad.center.x, y: pad.center.y, layer: pad.layers[0]! },
            pad,
            offGrid: true,
          },
        ],
        others: [],
        plane: null,
        own: new Set(pad.connectedTo),
        net: ctx.padNets.getPadNet(pad)!,
      })
    }
  }
  return jobs
}
