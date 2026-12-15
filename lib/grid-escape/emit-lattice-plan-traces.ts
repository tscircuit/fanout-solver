import type {
  EscapeJob,
  GridEscapeConnection,
  GridEscapePassContext,
  GridEscapePoint,
  GridEscapeRoutePoint,
} from "./grid-escape-types"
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
function getExitPointId(jobKey: string, traceIndex: number): string {
  return `escape-exit:${jobKey}:${traceIndex}`
}

/** A planned path as a route: the stub from its ball, the sites it visits
 * with a via at each layer change, and its end at a plane via or a point. */
function buildPathRoute(
  ctx: GridEscapePassContext,
  lattice: SiteLattice,
  job: EscapeJob,
  path: LatticePath,
  /** Starts of the job's paths, as `x,y,layer`: corners that must stay. */
  branchKeys: ReadonlySet<string>,
): GridEscapeRoutePoint[] {
  const { rules, layers } = ctx
  const wireAt = (n: number, k: number): GridEscapeRoutePoint => ({
    route_type: "wire",
    ...lattice.nodeXY(n),
    width: rules.traceWidth,
    layer: layers[k]!,
  })
  const viaAt = (
    n: number,
    from: string,
    to: string,
  ): GridEscapeRoutePoint => ({
    route_type: "via",
    ...lattice.nodeXY(n),
    from_layer: from,
    to_layer: to,
    via_diameter: rules.viaDiameter,
    via_hole_diameter: rules.viaHoleDiameter,
    layers,
  })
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
  route.push(wireAt(path.steps[0]!.n, path.steps[0]!.k))
  for (let q = 1; q < path.steps.length; q++) {
    const a = path.steps[q - 1]!
    const b = path.steps[q]!
    if (a.n === b.n) route.push(viaAt(a.n, layers[a.k]!, layers[b.k]!))
    route.push(wireAt(b.n, b.k))
  }
  if (path.via !== null) {
    route.push(viaAt(path.via, layers[path.steps.at(-1)!.k]!, job.plane!))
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
  lattice: SiteLattice,
  jobs: readonly EscapeJob[],
  plans: ReadonlyMap<string, LatticePlan>,
): { openEndPaths: Set<LatticePath>; jobKeysWithoutStart: Set<string> } {
  const openEndPaths = new Set<LatticePath>()
  const jobKeysWithoutStart = new Set<string>()
  const { copper, rules } = ctx
  const firstTrialCopper = copper.items.length
  const addTrialCopper = (job: EscapeJob, route: GridEscapeRoutePoint[]) =>
    copper.addTraces(
      // Trial copper is told apart by the net of its job.
      [
        {
          type: "pcb_trace",
          pcb_trace_id: `trial:${job.key}`,
          connection_name: job.net,
          route,
        },
      ],
      rules,
    )
  const plannedJobs = jobs.filter(
    (job) =>
      job.kind !== "reserve" && job.kind !== "door" && plans.has(job.key),
  )
  const hasOffGridStart = (path: LatticePath) => Boolean(path.from?.offGrid)
  for (const job of plannedJobs)
    for (const path of plans.get(job.key)!.paths)
      addTrialCopper(
        job,
        buildPathRoute(
          ctx,
          lattice,
          job,
          {
            ...path,
            from: hasOffGridStart(path) ? null : path.from,
            attach: null,
          },
          new Set(),
        ),
      )
  for (const job of plannedJobs) {
    const own = new Set([job.net])
    const keepIfClear = (point: GridEscapePoint, step: LatticeStep) => {
      const site = lattice.nodeXY(step.n)
      const isClear = lattice.isSegmentClearOfCopperFrom(
        firstTrialCopper,
        point,
        site,
        point.layer,
        own,
      )
      if (isClear)
        addTrialCopper(job, [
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
        ])
      return isClear
    }
    for (const path of plans.get(job.key)!.paths) {
      if (
        hasOffGridStart(path) &&
        !keepIfClear(path.from!.point, path.steps[0]!)
      ) {
        jobKeysWithoutStart.add(job.key)
        break
      }
      if (path.attach && !keepIfClear(path.attach, path.steps.at(-1)!))
        openEndPaths.add(path)
    }
  }
  copper.removeFrom(firstTrialCopper)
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
  lattice: SiteLattice,
  jobs: readonly EscapeJob[],
  plans: ReadonlyMap<string, LatticePlan>,
): void {
  const { openEndPaths, jobKeysWithoutStart } = findStubsThatDoNotFit(
    ctx,
    lattice,
    jobs,
    plans,
  )
  for (const job of jobs) {
    if (job.kind === "reserve" || job.kind === "door") continue
    const connection = job.connection as GridEscapeConnection
    const plan = jobKeysWithoutStart.has(job.key)
      ? undefined
      : plans.get(job.key)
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
    const branchKeys = new Set(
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
      const path = openEndPaths.has(plannedPath)
        ? { ...plannedPath, attach: null }
        : plannedPath
      if (plannedPath.attach && !path.attach) openEnds.push(plannedPath.attach)
      const route = buildPathRoute(ctx, lattice, job, path, branchKeys)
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
