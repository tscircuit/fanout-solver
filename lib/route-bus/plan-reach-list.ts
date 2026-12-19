import type { Bounds, FanoutRoutePlan } from "../types"
import { getPlanCopperReach } from "./plan-copper"

/**
 * A list of plans whose copper does not change while the list is in use, with
 * their copper reaches read once. Many candidates are checked against the
 * same accepted plans, so this saves looking up every plan's reach per check.
 */
export class PlanReachList {
  /**
   * minX, maxX, minY and maxY of each plan's reach, four numbers per plan.
   * Every candidate is compared with every plan, and scanning numbers kept
   * side by side is measurably faster than reading one reach object per plan.
   */
  private reachSides?: number[]

  constructor(readonly plans: readonly FanoutRoutePlan[]) {}

  /**
   * The plans whose copper reach is within `distance` of `reach`, in list
   * order, so a caller that stops at the first conflict stops at the same
   * plan as a scan of the whole list.
   */
  getPlansNear(reach: Bounds, distance: number): FanoutRoutePlan[] {
    if (!this.reachSides) this.reachSides = this.readReachSides()
    const reachSides = this.reachSides
    const nearPlans: FanoutRoutePlan[] = []
    for (let index = 0; index < this.plans.length; index++) {
      const minXIndex = index * 4
      // The gap test of getReachGap, stopping at the first side that is too far.
      if (
        reachSides[minXIndex]! - reach.maxX > distance ||
        reach.minX - reachSides[minXIndex + 1]! > distance ||
        reachSides[minXIndex + 2]! - reach.maxY > distance ||
        reach.minY - reachSides[minXIndex + 3]! > distance
      ) {
        continue
      }
      nearPlans.push(this.plans[index]!)
    }
    return nearPlans
  }

  private readReachSides(): number[] {
    const reachSides: number[] = []
    for (const plan of this.plans) {
      const reach = getPlanCopperReach(plan)
      if (reach) {
        reachSides.push(reach.minX, reach.maxX, reach.minY, reach.maxY)
      } else {
        // A plan without copper is infinitely far from every reach.
        reachSides.push(
          Number.POSITIVE_INFINITY,
          Number.NEGATIVE_INFINITY,
          Number.POSITIVE_INFINITY,
          Number.NEGATIVE_INFINITY,
        )
      }
    }
    return reachSides
  }
}
