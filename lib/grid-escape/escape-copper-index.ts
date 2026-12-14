import type {
  EscapeCopper,
  EscapeRules,
  GridEscapeTrace,
} from "./grid-escape-types"

/** Side of a spatial bucket, in mm. */
const BUCKET_MM = 0.5

/**
 * The copper of a request in the order it was added, bucketed by position.
 * Copper is addressed by its index, so the tail can be taken back off again
 * after a trial.
 */
export class EscapeCopperIndex {
  readonly items: EscapeCopper[] = []
  private readonly buckets = new Map<string, number[]>()

  private forEachBucket(o: EscapeCopper, visit: (key: string) => void): void {
    const reachX = o.kind === "seg" ? o.r : Math.max(o.w / 2, o.r)
    const reachY = o.kind === "seg" ? o.r : Math.max(o.h / 2, o.r)
    const minX = (o.kind === "seg" ? Math.min(o.a!.x, o.b!.x) : o.cx) - reachX
    const maxX = (o.kind === "seg" ? Math.max(o.a!.x, o.b!.x) : o.cx) + reachX
    const minY = (o.kind === "seg" ? Math.min(o.a!.y, o.b!.y) : o.cy) - reachY
    const maxY = (o.kind === "seg" ? Math.max(o.a!.y, o.b!.y) : o.cy) + reachY
    for (
      let gx = Math.floor(minX / BUCKET_MM);
      gx <= Math.floor(maxX / BUCKET_MM);
      gx++
    )
      for (
        let gy = Math.floor(minY / BUCKET_MM);
        gy <= Math.floor(maxY / BUCKET_MM);
        gy++
      )
        visit(`${gx},${gy}`)
  }

  add(o: EscapeCopper): void {
    this.items.push(o)
    const index = this.items.length - 1
    this.forEachBucket(o, (key) => {
      const list = this.buckets.get(key)
      if (list) list.push(index)
      else this.buckets.set(key, [index])
    })
  }

  /** Takes back everything added since `this.items.length` was `mark`. */
  removeFrom(mark: number): void {
    for (let index = this.items.length - 1; index >= mark; index--) {
      this.forEachBucket(this.items[index]!, (key) => {
        const list = this.buckets.get(key)!
        const at = list.lastIndexOf(index)
        if (at >= 0) list.splice(at, 1)
      })
      this.items.pop()
    }
  }

  /** Indexes of the copper whose buckets touch the box. */
  near(minX: number, minY: number, maxX: number, maxY: number): number[] {
    const out = new Set<number>()
    for (
      let gx = Math.floor(minX / BUCKET_MM);
      gx <= Math.floor(maxX / BUCKET_MM);
      gx++
    )
      for (
        let gy = Math.floor(minY / BUCKET_MM);
        gy <= Math.floor(maxY / BUCKET_MM);
        gy++
      )
        for (const i of this.buckets.get(`${gx},${gy}`) ?? []) out.add(i)
    return [...out]
  }

  /** Adds the segments and vias of routed traces. */
  addTraces(traces: readonly GridEscapeTrace[], rules: EscapeRules): void {
    for (const trace of traces) {
      const ids = [
        trace.connection_name,
        ...(trace.connectsTo ?? []),
        trace.source_trace_id,
      ].filter((id): id is string => Boolean(id))
      const route = trace.route ?? []
      for (let i = 0; i < route.length; i++) {
        const p = route[i]!
        const q = route[i + 1]
        if (p.route_type === "via")
          this.add({
            kind: "circle",
            layers: null,
            ids,
            cx: p.x,
            cy: p.y,
            w: 0,
            h: 0,
            r: (p.via_diameter ?? rules.viaDiameter) / 2,
          })
        if (
          q &&
          p.route_type === "wire" &&
          q.route_type === "wire" &&
          p.layer === q.layer &&
          (p.x !== q.x || p.y !== q.y)
        )
          this.add({
            kind: "seg",
            layers: new Set([p.layer]),
            ids,
            cx: (p.x + q.x) / 2,
            cy: (p.y + q.y) / 2,
            w: 0,
            h: 0,
            r: (p.width ?? rules.traceWidth) / 2,
            a: { x: p.x, y: p.y },
            b: { x: q.x, y: q.y },
          })
      }
    }
  }
}
