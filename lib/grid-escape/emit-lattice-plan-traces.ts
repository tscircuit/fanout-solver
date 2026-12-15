import type {
  EscapeJob,
  GridEscapePassContext,
  GridEscapePoint,
  GridEscapeRoutePoint,
  JobKey,
  LayerName,
  NetMemberId,
  PositionKey,
} from "./grid-escape-types"
import { isConnectionJob } from "./is-connection-job"
import type {
  LatticePath,
  LatticePlan,
  LatticeStep,
} from "./lattice-negotiation"
import type { SiteLattice } from "./site-lattice"

const COORDINATE_DECIMALS = 4

/** Area, in mm², under which three route points count as on one line. */
const COLLINEAR_TOLERANCE = 1e-9

/** The id of the point where a signal leaves the lattice for the downstream
 * router. */
function getExitPointId(jobKey: JobKey, traceIndex: number): string {
  return `escape-exit:${jobKey}:${traceIndex}`
}

/** Whether a path starts at a pad of another part, off the lattice. */
function hasOffGridStart(path: LatticePath): boolean {
  return Boolean(path.from?.offGrid)
}

/** Writes the planned paths of one lattice as routes. */
class PathRouteBuilder {
  constructor(
    private readonly ctx: GridEscapePassContext,
    private readonly lattice: SiteLattice,
  ) {}

  private wireAt(step: LatticeStep): GridEscapeRoutePoint {
    return {
      route_type: "wire",
      ...this.lattice.nodeXY(step.n),
      width: this.ctx.rules.traceWidth,
      layer: this.ctx.layers[step.k]!,
    }
  }

  private viaAt(
    n: number,
    change: { from: LayerName; to: LayerName },
  ): GridEscapeRoutePoint {
    const { rules, layers } = this.ctx
    return {
      route_type: "via",
      ...this.lattice.nodeXY(n),
      from_layer: change.from,
      to_layer: change.to,
      via_diameter: rules.viaDiameter,
      via_hole_diameter: rules.viaHoleDiameter,
      layers,
    }
  }

  /** A planned path as a route: the stub from its ball, the sites it visits
   * with a via at each layer change, and its end at a plane via or a point. */
  build(params: {
    job: EscapeJob
    path: LatticePath
    /** Starts of the job's paths, as `x,y,layer`: corners that must stay. */
    branchKeys: ReadonlySet<PositionKey>
  }): GridEscapeRoutePoint[] {
    const { job, path, branchKeys } = params
    const { rules, layers } = this.ctx
    const lattice = this.lattice
    const route: GridEscapeRoutePoint[] = []
    if (path.from)
      route.push({
        route_type: "wire",
        x: path.from.point.x,
        y: path.from.point.y,
        width: rules.traceWidth,
        layer: path.from.point.layer,
        start_pcb_port_id: path.from.point.pcb_port_id,
      })
    route.push(this.wireAt(path.steps[0]!))
    for (let q = 1; q < path.steps.length; q++) {
      const a = path.steps[q - 1]!
      const b = path.steps[q]!
      if (a.n === b.n)
        route.push(this.viaAt(a.n, { from: layers[a.k]!, to: layers[b.k]! }))
      route.push(this.wireAt(b))
    }
    if (path.via !== null) {
      route.push(
        this.viaAt(path.via, {
          from: layers[path.steps.at(-1)!.k]!,
          to: job.plane!,
        }),
      )
      route.push({
        route_type: "wire",
        ...lattice.nodeXY(path.via),
        width: rules.traceWidth,
        layer: job.plane!,
      })
    }
    if (path.attach)
      route.push({
        route_type: "wire",
        x: path.attach.x,
        y: path.attach.y,
        width: rules.traceWidth,
        layer: path.attach.layer,
        end_pcb_port_id: path.attach.pcb_port_id,
      })
    // Drop the points in the middle of a straight run, except where another
    // path of the job branches off.
    return route.filter((q, index) => {
      const a = route[index - 1]
      const b = route[index + 1]
      if (
        !a ||
        !b ||
        q.route_type !== "wire" ||
        a.route_type !== "wire" ||
        b.route_type !== "wire" ||
        a.layer !== q.layer ||
        b.layer !== q.layer
      )
        return true
      if (
        branchKeys.has(
          `${q.x.toFixed(COORDINATE_DECIMALS)},${q.y.toFixed(COORDINATE_DECIMALS)},${q.layer}`,
        )
      )
        return true
      return (
        Math.abs((q.x - a.x) * (b.y - q.y) - (q.y - a.y) * (b.x - q.x)) >
        COLLINEAR_TOLERANCE
      )
    })
  }
}

/** Adds a job's trial copper; it is told apart by the net of its job. */
function addTrialCopper(
  ctx: GridEscapePassContext,
  trial: { job: EscapeJob; route: GridEscapeRoutePoint[] },
): void {
  ctx.copper.addTraces(
    [
      {
        type: "pcb_trace",
        pcb_trace_id: `trial:${trial.job.key}`,
        connection_name: trial.job.net,
        route: trial.route,
      },
    ],
    ctx.rules,
  )
}

/** Lays the stub between a point and the site of a step as trial copper
 * when it clears the trial copper of other nets; says whether it did. */
function keepStubIfClear(
  ctx: GridEscapePassContext,
  params: {
    lattice: SiteLattice
    /** Index of the first trial copper. */
    firstTrialCopper: number
    job: EscapeJob
    own: ReadonlySet<NetMemberId>
    point: GridEscapePoint
    step: LatticeStep
  },
): boolean {
  const { lattice, job, point } = params
  const { rules } = ctx
  const site = lattice.nodeXY(params.step.n)
  const isClear = lattice.isSegmentClearOfCopperFrom({
    segment: { a: point, b: site, layer: point.layer },
    first: params.firstTrialCopper,
    own: params.own,
  })
  if (isClear)
    addTrialCopper(ctx, {
      job,
      route: [
        {
          route_type: "wire",
          x: point.x,
          y: point.y,
          width: rules.traceWidth,
          layer: point.layer,
        },
        {
          route_type: "wire",
          ...site,
          width: rules.traceWidth,
          layer: point.layer,
        },
      ],
    })
  return isClear
}

/** The plans of one grid's jobs on its lattice. */
interface LatticePlansParams {
  lattice: SiteLattice
  jobs: readonly EscapeJob[]
  plans: ReadonlyMap<JobKey, LatticePlan>
}

/**
 * The negotiation keeps the paths of different jobs apart on the lattice. A
 * stub between a site and a pad of another part runs off the lattice, where
 * nothing has compared it with the other jobs yet. Lays every job's lattice
 * copper down, then takes the stubs one at a time and keeps each that clears
 * all of it and the stubs kept before. Returns the paths whose end stub
 * does not fit, whose point is then joined on a fine grid, and the jobs with
 * a start stub that does not fit, which are left without a plan.
 */
function findStubsThatDoNotFit(
  ctx: GridEscapePassContext,
  params: LatticePlansParams,
): { openEndPaths: Set<LatticePath>; jobKeysWithoutStart: Set<JobKey> } {
  const { lattice, jobs, plans } = params
  const openEndPaths = new Set<LatticePath>()
  const jobKeysWithoutStart = new Set<JobKey>()
  const firstTrialCopper = ctx.copper.items.length
  const routeBuilder = new PathRouteBuilder(ctx, lattice)
  const plannedJobs = jobs.filter(
    (job) =>
      job.kind !== "reserve" && job.kind !== "door" && plans.has(job.key),
  )
  for (const job of plannedJobs)
    for (const path of plans.get(job.key)!.paths) {
      let from = path.from
      if (hasOffGridStart(path)) from = null
      addTrialCopper(ctx, {
        job,
        route: routeBuilder.build({
          job,
          path: { ...path, from, attach: null },
          branchKeys: new Set(),
        }),
      })
    }
  for (const job of plannedJobs) {
    const own = new Set([job.net])
    for (const path of plans.get(job.key)!.paths) {
      if (
        hasOffGridStart(path) &&
        !keepStubIfClear(ctx, {
          lattice,
          firstTrialCopper,
          job,
          own,
          point: path.from!.point,
          step: path.steps[0]!,
        })
      ) {
        jobKeysWithoutStart.add(job.key)
        break
      }
      if (
        path.attach &&
        !keepStubIfClear(ctx, {
          lattice,
          firstTrialCopper,
          job,
          own,
          point: path.attach,
          step: path.steps.at(-1)!,
        })
      )
        openEndPaths.add(path)
    }
  }
  ctx.copper.removeFrom(firstTrialCopper)
  return { openEndPaths, jobKeysWithoutStart }
}

/**
 * Turns the plans of one grid's jobs into traces and records what is left
 * of each: a supply pad without a plan waits for a drop of its own, a signal
 * that left the lattice keeps its exit and far points for the downstream
 * router, and a signal with pads the lattice did not reach waits for a join.
 */
export function emitLatticePlanTraces(
  ctx: GridEscapePassContext,
  params: LatticePlansParams,
): void {
  const { lattice, jobs, plans } = params
  const { openEndPaths, jobKeysWithoutStart } = findStubsThatDoNotFit(
    ctx,
    params,
  )
  const routeBuilder = new PathRouteBuilder(ctx, lattice)
  for (const job of jobs) {
    if (!isConnectionJob(job)) continue
    const connection = job.connection
    let plan: LatticePlan | undefined
    if (!jobKeysWithoutStart.has(job.key)) plan = plans.get(job.key)
    if (!plan) {
      if (job.kind === "plane")
        ctx.supplyJoins.push({
          job: { ...job, connection },
          net: job.net,
          own: job.own,
        })
      ctx.unplannedJobs.push({
        key: job.key,
        kind: job.kind,
        isPartlyPlanned: false,
      })
      continue
    }
    const branchKeys = new Set<PositionKey>(
      plan.paths
        .filter((path) => path.steps.length)
        .map((path) => {
          const first = path.steps[0]!
          const site = lattice.nodeXY(first.n)
          return `${site.x.toFixed(COORDINATE_DECIMALS)},${site.y.toFixed(COORDINATE_DECIMALS)},${ctx.layers[first.k]}`
        }),
    )
    let exit: GridEscapePoint | undefined
    const firstTraceIndex = ctx.traceCountByJobKey.get(job.key) ?? 0
    ctx.traceCountByJobKey.set(job.key, firstTraceIndex + plan.paths.length)
    const openEnds: GridEscapePoint[] = []
    plan.paths.forEach((plannedPath, index) => {
      let path = plannedPath
      if (openEndPaths.has(plannedPath)) path = { ...plannedPath, attach: null }
      if (plannedPath.attach && !path.attach) openEnds.push(plannedPath.attach)
      const route = routeBuilder.build({ job, path, branchKeys })
      const exitId = getExitPointId(job.key, firstTraceIndex + index)
      ctx.fanoutTraces.push({
        type: "pcb_trace",
        pcb_trace_id: `escape:${job.key}:${firstTraceIndex + index}`,
        connection_name: connection.name,
        source_trace_id: connection.source_trace_id,
        connectsTo: [
          path.from?.point.pcb_port_id,
          path.attach?.pcb_port_id,
          path.exit ? exitId : undefined,
        ].filter((id): id is string => Boolean(id)),
        route,
      })
      if (!path.exit) return
      const last = route.at(-1)!
      if (last.route_type !== "wire") return
      exit = { x: last.x, y: last.y, layer: last.layer, pointId: exitId }
    })
    if (job.kind === "plane") {
      ctx.handledKeys.add(job.key)
      continue
    }
    // What is left of the signal for a join or the downstream router.
    const stillOpen = [
      ...plan.unreached.filter((q) => !q.exitFrom),
      ...openEnds,
    ]
    if (stillOpen.length)
      ctx.unplannedJobs.push({
        key: job.key,
        kind: job.kind,
        isPartlyPlanned: true,
      })
    const farPoints = plan.unreached
      .filter((q) => q.exitFrom)
      .map(({ exitFrom, ...point }) => point)
    if (!stillOpen.length && !farPoints.length) {
      ctx.doneConnectionNames.add(connection.name)
      continue
    }
    ctx.leftoverPoints.set(connection.name, [
      exit ?? job.balls[0]!.point,
      ...stillOpen,
      ...farPoints,
    ])
    if (stillOpen.length && !farPoints.length)
      ctx.pendingJoins.push({
        job: { ...job, connection },
        stillOpen,
        reached: [
          ...job.balls.map((ball) => ball.point),
          ...job.others.filter(
            (q) => !plan.unreached.includes(q) && !openEnds.includes(q),
          ),
        ],
      })
  }
}
