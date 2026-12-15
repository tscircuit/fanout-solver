import type {
  EscapeBall,
  EscapeJob,
  GridEscapePassContext,
  GridEscapePoint,
} from "./grid-escape-types"
import {
  OFF_GRID_STUB_REACH_MM,
  SITE_MOVES,
  type SiteLattice,
} from "./site-lattice"

/** Most rounds of rip-up and reroute before the plan is made legal by
 * leaving jobs out. */
const MAX_NEGOTIATION_ROUNDS = 1000

/** Cost factor of a shared resource at the start, and its growth per round. */
const INITIAL_PRESENT_FACTOR = 0.5
const PRESENT_FACTOR_GROWTH = 1.45

/** History cost a resource gains per extra net on it, each round. */
const HISTORY_INCREMENT = 0.6

/** Cost of a straight move, a diagonal move and a via, before congestion. */
const STRAIGHT_MOVE_COST = 0.5
// biome-ignore lint/suspicious/noApproximativeNumericConstant: a tuned cost weight
const DIAGONAL_MOVE_COST = 0.707
const VIA_BASE_COST = 1

/** How far past its nearest site a waiting pad's door runs, in mm. */
const DOOR_LENGTH_MM = 0.4

/** Weight of the distance left to points beyond the lattice when a signal
 * picks its exit. */
const EXIT_DISTANCE_WEIGHT = 3

/** A-star weight per mm of straight distance still to go. */
const HEURISTIC_COST_PER_MM = 2.9

export interface LatticeStep {
  /** Site. */
  n: number
  /** Layer index. */
  k: number
}

/** A point beyond the lattice, with the step its signal leaves from. */
export type UnreachedPoint = GridEscapePoint & { exitFrom?: LatticeStep }

export interface LatticePath {
  /** The ball the path's stub starts at; `null` when it branches off the
   * job's tree. */
  from: EscapeBall | null
  steps: LatticeStep[]
  /** The point the path ends on. */
  attach: GridEscapePoint | null
  /** Site of the plane via the path ends in. */
  via: number | null
  /** Whether the path ends at an exit for the downstream router. */
  exit: boolean
  /** Resource of another pad of the net that the path ends on instead of a
   * via of its own. */
  join?: number
}

export interface LatticePlan {
  resources: number[]
  paths: LatticePath[]
  unreached: UnreachedPoint[]
}

type SearchSource = { s: number; c: number; ball?: EscapeBall }

/**
 * Plans every job of one ball grid on its site lattice with negotiated
 * congestion: each job is routed at the least cost, sites and diagonal
 * crossings used by more than one net get dearer each round, and the rounds
 * repeat until no resource is shared. A resource is a site on a layer, or the
 * crossing of the two diagonals of a lattice cell on a layer.
 */
export class LatticeNegotiation {
  readonly plans = new Map<string, LatticePlan>()
  /** Sites each ball's stub can end on. */
  readonly ballSites = new Map<EscapeBall, number[]>()
  /** Nets on each resource, with how many of the net's jobs use it. */
  private readonly occupancy = new Map<number, Map<string, number>>()
  private readonly history: Float64Array
  private readonly ownMaskByJobKey = new Map<string, Uint8Array>()
  private readonly dist: Float64Array
  private readonly prev: Int32Array
  private readonly touched: number[] = []
  private currentNet = ""
  private presentFactor = INITIAL_PRESENT_FACTOR
  /** While set, a resource of another net is not passable at all. */
  private strict = false
  /** Whether the rounds ended with resources still shared, so that jobs
   * were routed around other nets or left out to make the plan legal. */
  hasRunOutOfRounds = false
  private readonly L: number

  constructor(
    private readonly ctx: GridEscapePassContext,
    private readonly lattice: SiteLattice,
    private readonly jobs: EscapeJob[],
  ) {
    const { nx, ny, layerCount } = lattice
    this.L = layerCount
    this.history = new Float64Array(2 * nx * ny * layerCount)
    this.dist = new Float64Array(nx * ny * layerCount).fill(Infinity)
    this.prev = new Int32Array(nx * ny * layerCount).fill(-1)
    const items = ctx.copper.items
    for (const job of jobs) {
      const mask = new Uint8Array(items.length)
      items.forEach((o, index) => {
        if (o.ids.some((id) => job.own.has(id))) mask[index] = 1
      })
      this.ownMaskByJobKey.set(job.key, mask)
      for (const ball of job.balls)
        this.ballSites.set(ball, lattice.stubSites(ball, mask))
    }
  }

  private siteResource(n: number, k: number): number {
    return n * this.L + k
  }

  private crossingResource(n: number, k: number): number {
    return this.lattice.nx * this.lattice.ny * this.L + n * this.L + k
  }

  private otherNetsOn(resource: number, net: string): number {
    const nets = this.occupancy.get(resource)
    if (!nets) return 0
    let count = 0
    for (const [name, uses] of nets) if (name !== net && uses > 0) count++
    return count
  }

  private occupy(resource: number, net: string, delta: number): void {
    let nets = this.occupancy.get(resource)
    if (!nets) {
      nets = new Map()
      this.occupancy.set(resource, nets)
    }
    nets.set(net, (nets.get(net) ?? 0) + delta)
    if (nets.get(net)! <= 0) nets.delete(net)
  }

  private netCountOn(resource: number): number {
    return this.occupancy.get(resource)?.size ?? 0
  }

  private resourceCost(resource: number): number {
    const others = this.otherNetsOn(resource, this.currentNet)
    if (this.strict && others > 0) return Infinity
    return (1 + this.history[resource]!) * (1 + this.presentFactor * others)
  }

  private canHoldVia(n: number, ownMask: Uint8Array): boolean {
    return !this.lattice.isBlocked(this.lattice.viaBlockers[n]!, ownMask)
  }

  /** A via takes its site on every layer. */
  private viaCost(n: number): number {
    let cost = 0
    for (let k = 0; k < this.L; k++)
      cost += this.resourceCost(this.siteResource(n, k))
    return cost
  }

  /**
   * Multi-source A-star over (site, layer) states. `goalAt` gives the extra
   * cost to finish at a state, or `null` where the path cannot end.
   * `movesOnlyOn` confines the moves to one layer.
   */
  private search(params: {
    sources: SearchSource[]
    goalAt: (n: number, k: number) => number | null
    heuristic: (n: number) => number
    ownMask: Uint8Array
    movesOnlyOn: number | null
    allowVias: boolean
  }): LatticeStep[] | null {
    const { goalAt, heuristic, ownMask, movesOnlyOn } = params
    const lattice = this.lattice
    const dist = this.dist
    const prev = this.prev
    const touched = this.touched
    const L = this.L
    const { nx, ny } = lattice
    for (const s of touched) {
      dist[s] = Infinity
      prev[s] = -1
    }
    touched.length = 0
    // Binary heap of [cost + heuristic, cost, state].
    const heap: [number, number, number][] = []
    const push = (f: number, g: number, s: number) => {
      heap.push([f, g, s])
      let i = heap.length - 1
      while (i > 0) {
        const up = (i - 1) >> 1
        if (heap[up]![0] <= heap[i]![0]) break
        ;[heap[up], heap[i]] = [heap[i]!, heap[up]!]
        i = up
      }
    }
    const pop = () => {
      const top = heap[0]!
      const last = heap.pop()!
      if (heap.length) {
        heap[0] = last
        let i = 0
        for (;;) {
          const l = 2 * i + 1
          const r = l + 1
          let m = i
          if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l
          if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r
          if (m === i) break
          ;[heap[m], heap[i]] = [heap[i]!, heap[m]!]
          i = m
        }
      }
      return top
    }
    const relax = (s: number, g: number, from: number) => {
      if (dist[s] === Infinity || Number.isNaN(dist[s])) touched.push(s)
      if (!(g < dist[s]!)) return
      dist[s] = g
      prev[s] = from
      push(g + heuristic(Math.floor(s / L)), g, s)
    }
    for (const { s, c } of params.sources) relax(s, c, -2)
    let goal = -1
    let goalCost = Infinity
    while (heap.length) {
      const [f, g, s] = pop()
      if (g > dist[s]! || f >= goalCost) continue
      const n = Math.floor(s / L)
      const k = s % L
      const extra = goalAt(n, k)
      if (extra !== null && g + extra < goalCost) {
        goalCost = g + extra
        goal = s
      }
      const i = n % nx
      const j = Math.floor(n / nx)
      if (
        lattice.isEscapeLayer[k] &&
        (movesOnlyOn === null || k === movesOnlyOn)
      ) {
        for (let d = 0; d < 8; d++) {
          // Balls stand between the sites of the top layer.
          if (d >= 4 && this.ctx.layers[k] === "top") continue
          const ni = i + SITE_MOVES[d]![0]
          const nj = j + SITE_MOVES[d]![1]
          if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) continue
          const nn = lattice.nodeIndex(ni, nj)
          if (lattice.isBlocked(lattice.traceBlockers[nn]![k]!, ownMask))
            continue
          if (lattice.isBlocked(lattice.moveBlockers(i, j, d, k), ownMask))
            continue
          let cost =
            (d >= 4 ? DIAGONAL_MOVE_COST : STRAIGHT_MOVE_COST) +
            this.resourceCost(this.siteResource(nn, k))
          if (d >= 4)
            cost += this.resourceCost(
              this.crossingResource(
                lattice.nodeIndex(Math.min(i, ni), Math.min(j, nj)),
                k,
              ),
            )
          relax(nn * L + k, g + cost, s)
        }
      }
      if (params.allowVias && this.canHoldVia(n, ownMask)) {
        const cost =
          VIA_BASE_COST +
          this.viaCost(n) -
          this.resourceCost(this.siteResource(n, k))
        for (const k2 of lattice.escapeLayerIndexes)
          if (k2 !== k) relax(n * L + k2, g + cost, s)
      }
    }
    if (goal < 0) return null
    const steps: LatticeStep[] = []
    for (let s = goal; s >= 0; s = prev[s]!)
      steps.push({ n: Math.floor(s / L), k: s % L })
    steps.reverse()
    return steps
  }

  /** Adds what a path takes: its sites, every layer of a site it changes
   * layer at, and the cell crossing of each diagonal move. */
  private addPathResources(steps: LatticeStep[], resources: Set<number>): void {
    const { nx } = this.lattice
    for (let q = 0; q < steps.length; q++) {
      const { n, k } = steps[q]!
      resources.add(this.siteResource(n, k))
      const next = steps[q + 1]
      if (next && next.n === n)
        for (let kk = 0; kk < this.L; kk++)
          resources.add(this.siteResource(n, kk))
      if (next && next.k === k && next.n !== n) {
        const i = n % nx
        const j = Math.floor(n / nx)
        const ni = next.n % nx
        const nj = Math.floor(next.n / nx)
        if (i !== ni && j !== nj)
          resources.add(
            this.crossingResource(
              this.lattice.nodeIndex(Math.min(i, ni), Math.min(j, nj)),
              k,
            ),
          )
      }
    }
  }

  private stubSources(ball: EscapeBall, k: number): SearchSource[] {
    return this.ballSites.get(ball)!.map((n) => ({
      s: n * this.L + k,
      c: this.resourceCost(this.siteResource(n, k)),
    }))
  }

  /** A waiting pad of another part: a stub to a site and a short run on,
   * on its own layer. Only its resources count. */
  private routeDoor(job: EscapeJob, ownMask: Uint8Array): LatticePlan {
    const empty: LatticePlan = { resources: [], paths: [], unreached: [] }
    const { lattice } = this
    const ball = job.balls[0]!
    const k = lattice.layerIndexByName.get(ball.point.layer)!
    const starts = this.ballSites.get(ball)!
    if (!starts.length) return empty
    const distanceTo = (n: number) => {
      const site = lattice.nodeXY(n)
      return Math.hypot(site.x - ball.point.x, site.y - ball.point.y)
    }
    const nearest = Math.min(...starts.map(distanceTo))
    const steps = this.search({
      sources: this.stubSources(ball, k),
      goalAt: (n) => (distanceTo(n) > nearest + DOOR_LENGTH_MM ? 0 : null),
      heuristic: () => 0,
      ownMask,
      movesOnlyOn: k,
      allowVias: false,
    })
    if (!steps) return empty
    const resources = new Set<number>()
    this.addPathResources(steps, resources)
    return { resources: [...resources], paths: [], unreached: [] }
  }

  /** A supply pad, or a ball that waits: along its own layer to a site that
   * holds a via, or to a site another pad of its net is already on. */
  private routeToVia(job: EscapeJob, ownMask: Uint8Array): LatticePlan | null {
    const ball = job.balls[0]!
    const k = this.lattice.layerIndexByName.get(ball.point.layer)!
    const sources = this.stubSources(ball, k)
    const shared = {
      heuristic: () => 0,
      ownMask,
      movesOnlyOn: k,
      allowVias: false,
    }
    const steps =
      this.search({
        ...shared,
        sources,
        goalAt: (n, kk) =>
          this.canHoldVia(n, ownMask)
            ? this.viaCost(n) - this.resourceCost(this.siteResource(n, kk))
            : null,
      }) ??
      this.search({
        ...shared,
        sources,
        goalAt: (n, kk) =>
          (this.occupancy.get(this.siteResource(n, kk))?.get(job.net) ?? 0) > 0
            ? 0
            : null,
      })
    if (!steps) return null
    const resources = new Set<number>()
    this.addPathResources(steps, resources)
    const end = steps.at(-1)!
    if (!this.canHoldVia(end.n, ownMask))
      return {
        resources: [...resources],
        paths: [
          {
            from: ball,
            steps,
            attach: null,
            via: null,
            exit: false,
            join: this.siteResource(end.n, end.k),
          },
        ],
        unreached: [],
      }
    for (let kk = 0; kk < this.L; kk++)
      resources.add(this.siteResource(end.n, kk))
    return {
      resources: [...resources],
      paths: [{ from: ball, steps, attach: null, via: end.n, exit: false }],
      unreached: [],
    }
  }

  /** A signal: a tree grown from its first ball over every other point.
   * Points beyond the lattice share one exit. */
  private routeSignal(job: EscapeJob, ownMask: Uint8Array): LatticePlan {
    const { lattice, ctx, L } = this
    const resources = new Set<number>()
    const paths: LatticePath[] = []
    const treeStates: SearchSource[] = []
    const first = job.balls[0]!
    let fromBall: EscapeBall | null = first
    let sources = this.stubSources(
      first,
      lattice.layerIndexByName.get(first.point.layer)!,
    )
    const pending: GridEscapePoint[] = [
      ...job.balls.slice(1).map((ball) => ball.point),
      ...job.others,
    ]
    const unreached: UnreachedPoint[] = []
    while (pending.length) {
      const inside = pending.filter((q) => lattice.contains(q))
      const outside = pending.filter((q) => !lattice.contains(q))
      // The nearest point of the net a site's stub reaches on a layer.
      const nearestInside = (n: number, k: number) => {
        const site = lattice.nodeXY(n)
        let best: { point: GridEscapePoint; distance: number } | null = null
        for (const q of inside) {
          if (ctx.layers[k] !== q.layer) continue
          const distance = Math.hypot(site.x - q.x, site.y - q.y)
          if (
            distance < OFF_GRID_STUB_REACH_MM &&
            (best === null || distance < best.distance) &&
            lattice.isSegmentClear(site, q, q.layer, ownMask)
          )
            best = { point: q, distance }
        }
        return best
      }
      const goalAt = (n: number, k: number) => {
        let best = nearestInside(n, k)?.distance ?? null
        if (
          outside.length &&
          lattice.isEscapeLayer[k] &&
          lattice.ringOf(n % lattice.nx, Math.floor(n / lattice.nx)) >=
            lattice.exitRing
        ) {
          const site = lattice.nodeXY(n)
          const distance =
            EXIT_DISTANCE_WEIGHT *
            Math.min(
              ...outside.map((q) => Math.hypot(site.x - q.x, site.y - q.y)),
            )
          if (best === null || distance < best) best = distance
        }
        return best
      }
      const heuristic = (n: number) => {
        if (outside.length) return 0
        const site = lattice.nodeXY(n)
        let nearest = Infinity
        for (const q of inside)
          nearest = Math.min(nearest, Math.hypot(site.x - q.x, site.y - q.y))
        return (
          Math.max(0, nearest - OFF_GRID_STUB_REACH_MM) * HEURISTIC_COST_PER_MM
        )
      }
      const steps = this.search({
        sources: [...sources, ...treeStates],
        goalAt,
        heuristic,
        ownMask,
        movesOnlyOn: null,
        allowVias: true,
      })
      if (!steps) {
        unreached.push(...pending)
        break
      }
      const end = steps.at(-1)!
      const attach = nearestInside(end.n, end.k)?.point ?? null
      this.addPathResources(steps, resources)
      // A path that starts at a tree state is not a new stub.
      const startState = steps[0]!.n * L + steps[0]!.k
      const isFromSource = sources.some((source) => source.s === startState)
      const treeEntry =
        treeStates.find((t) => t.s === startState && t.ball) ??
        treeStates.find((t) => t.s === startState)
      paths.push({
        from: isFromSource ? fromBall : (treeEntry?.ball ?? null),
        steps,
        attach,
        via: null,
        exit: !attach,
      })
      for (const step of steps)
        treeStates.push({ s: step.n * L + step.k, c: 0 })
      if (attach) {
        pending.splice(pending.indexOf(attach), 1)
        const ball = job.balls.find((b) => b.point === attach)
        if (ball)
          for (const source of this.stubSources(
            ball,
            lattice.layerIndexByName.get(ball.point.layer)!,
          ))
            treeStates.push({ ...source, ball })
      } else {
        // One exit carries every point beyond the lattice.
        for (const q of outside) pending.splice(pending.indexOf(q), 1)
        unreached.push(...outside.map((q) => ({ ...q, exitFrom: end })))
      }
      sources = []
      fromBall = null
    }
    return { resources: [...resources], paths, unreached }
  }

  private routeJob(job: EscapeJob): LatticePlan | null {
    this.currentNet = job.net
    const ownMask = this.ownMaskByJobKey.get(job.key)!
    if (job.kind === "door") return this.routeDoor(job, ownMask)
    if (job.kind !== "signal") return this.routeToVia(job, ownMask)
    return this.routeSignal(job, ownMask)
  }

  private release(job: EscapeJob): void {
    const plan = this.plans.get(job.key)
    if (!plan) return
    for (const resource of plan.resources) this.occupy(resource, job.net, -1)
    this.plans.delete(job.key)
  }

  private commit(job: EscapeJob, plan: LatticePlan): void {
    this.plans.set(job.key, plan)
    for (const resource of plan.resources) this.occupy(resource, job.net, 1)
  }

  /**
   * Runs the rounds; yields after each one. When the rounds end with
   * resources still shared, the job with the most shared resources is routed
   * again around every other net, or left out, until none is shared.
   */
  *negotiate(): Generator<void, void> {
    // Signals go last: they have the most freedom.
    const order = [...this.jobs].sort(
      (a, b) => (a.kind === "signal" ? 1 : 0) - (b.kind === "signal" ? 1 : 0),
    )
    let isLegal = false
    for (let round = 0; round < MAX_NEGOTIATION_ROUNDS; round++) {
      for (const job of order) {
        // A job keeps its place in `plans` from round to round.
        const old = this.plans.get(job.key)
        if (old)
          for (const resource of old.resources)
            this.occupy(resource, job.net, -1)
        const plan = this.routeJob(job)
        if (plan) this.commit(job, plan)
        else this.plans.delete(job.key)
      }
      let sharedCount = 0
      for (const [resource, nets] of this.occupancy)
        if (nets.size > 1) {
          sharedCount++
          this.history[resource]! += HISTORY_INCREMENT * (nets.size - 1)
        }
      if (sharedCount === 0) {
        isLegal = true
        break
      }
      this.presentFactor *= PRESENT_FACTOR_GROWTH
      yield
    }
    if (!isLegal) {
      this.hasRunOutOfRounds = true
      this.dropUntilLegal()
    }
    this.dropUngroundedJoins()
  }

  private dropUntilLegal(): void {
    for (;;) {
      let worst: string | null = null
      let worstShared = 0
      for (const [key, plan] of this.plans) {
        const shared = plan.resources.filter(
          (resource) => this.netCountOn(resource) > 1,
        ).length
        if (shared > worstShared) {
          worstShared = shared
          worst = key
        }
      }
      if (!worst) break
      const job = this.jobs.find((candidate) => candidate.key === worst)!
      this.release(job)
      this.strict = true
      const again = this.routeJob(job)
      this.strict = false
      if (!again) continue
      if (
        again.unreached.every((q) => q.exitFrom) &&
        again.resources.every(
          (resource) => this.otherNetsOn(resource, job.net) === 0,
        )
      )
        this.commit(job, again)
    }
  }

  /** A pad that ended on another pad's site needs a chain of such joins to a
   * pad with a via. Supply pads without one lose their plan. */
  private dropUngroundedJoins(): void {
    const jobByKey = new Map(this.jobs.map((job) => [job.key, job]))
    const joinOf = (plan: LatticePlan) =>
      plan.paths.find((path) => path.join !== undefined)?.join
    const grounded = new Set<string>()
    for (const [key, plan] of this.plans)
      if (plan.paths.some((path) => path.via !== null)) grounded.add(key)
    let hasChanged = true
    while (hasChanged) {
      hasChanged = false
      for (const [key, plan] of this.plans) {
        if (grounded.has(key)) continue
        const join = joinOf(plan)
        if (join === undefined) continue
        const net = jobByKey.get(key)!.net
        for (const other of grounded)
          if (
            jobByKey.get(other)!.net === net &&
            this.plans.get(other)!.resources.includes(join)
          ) {
            grounded.add(key)
            hasChanged = true
            break
          }
      }
    }
    for (const [key, plan] of [...this.plans]) {
      const job = jobByKey.get(key)!
      if (
        job.kind === "signal" ||
        grounded.has(key) ||
        joinOf(plan) === undefined
      )
        continue
      this.release(job)
    }
  }
}
