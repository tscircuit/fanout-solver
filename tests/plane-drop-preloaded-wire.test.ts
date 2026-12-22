import { expect, test } from "bun:test"
import { routeBus } from "lib/route-bus"
import { planIsStaticallyClear } from "lib/route-bus/plan-static-clearance"
import { createIcepiSinglePlaneDrop } from "./fixtures/icepi-single-plane-drop"

test("a plane retry can join an earlier ground wire but cannot collide with its drill", (): void => {
  const { routeParams } = createIcepiSinglePlaneDrop()
  const plan = routeBus(routeParams)?.[0]
  if (!plan?.via) throw new Error("Expected a plane drop")
  const { x, y } = plan.via.center
  const srj = structuredClone(routeParams.srj)
  const pour = srj.obstacles.find(
    (o) => o.isCopperPour && o.connectedTo.includes(plan.connectionName),
  )
  if (!pour) throw new Error("Missing ground pour")
  pour.connectedTo.push("earlier")
  const prior = {
    type: "pcb_trace" as const,
    connection_name: "earlier",
    pcb_trace_id: "prior",
    isFixed: true,
    route: [x - 0.4, x + 0.4].map((x) => ({
      x,
      y,
      layer: "bottom",
      width: 0.1,
      route_type: "wire" as const,
    })),
  }
  const params = {
    plan,
    sharedBoundary: routeParams.bus.sharedBoundary,
    clearance: routeParams.clearance,
    allowBlindAndBuriedVias: false,
    allowSameNetMerges: false,
    allowSameNetPlaneMerges: true,
    srj: { ...srj, traces: [prior] },
  }
  expect(
    planIsStaticallyClear({ ...params, allowSameNetPlaneMerges: false }),
  ).toBe(false)
  expect(planIsStaticallyClear(params)).toBe(true)
  expect(
    planIsStaticallyClear({
      ...params,
      srj: { ...srj, traces: [{ ...prior, connection_name: "other" }] },
    }),
  ).toBe(false)
  const drill = {
    route_type: "via" as const,
    x,
    y,
    from_layer: "bottom",
    to_layer: "inner2",
    via_diameter: routeParams.viaDiameter,
  }
  const drilled = { ...prior, route: [...prior.route, drill] }
  expect(
    planIsStaticallyClear({ ...params, srj: { ...srj, traces: [drilled] } }),
  ).toBe(false)
})
