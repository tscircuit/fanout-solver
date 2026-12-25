import { expect, spyOn, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { FanoutSolver } from "lib/fanout-solver"
import * as routedTraceCopper from "lib/get-routed-trace-copper"
import type { RouteBusStaticClearanceCache } from "lib/route-bus"
import * as planCopper from "lib/route-bus/plan-copper"
import * as trackCandidates from "lib/route-bus/track-candidates"
import type { FanoutSolverOptions } from "lib/types"

test("failed DDR3 FPGA layer search repeats clearance work", async () => {
  // Captured board connections beside a DDR3 FPGA ball grid. Every pad of
  // the touched parts is kept, with the supplied length-matched traces that
  // pass within 3 mm of the connections.
  const [input, options] = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL("./fixtures/ddr3-fpga-escape-search.json.gz", import.meta.url),
      ),
    ).toString(),
  ) as [SimpleRouteJson, FanoutSolverOptions]
  const solver = new FanoutSolver(input, options)
  const clearanceCache = Reflect.get(
    solver,
    "routeStaticClearanceCache",
  ) as RouteBusStaticClearanceCache
  // Spies keep every result, so counts are read and cleared after each step.
  const workCounters = [
    {
      label: "supplied trace copper extractions",
      spy: spyOn(routedTraceCopper, "getAllRoutedTraceCopper"),
      count: 0,
    },
    {
      label: "plan copper reads",
      spy: spyOn(planCopper, "getPlanSegments"),
      count: 0,
    },
    {
      label: "track candidate builds",
      spy: spyOn(trackCandidates, "getTrackCandidates"),
      count: 0,
    },
    {
      label: "clearance lookups",
      spy: spyOn(clearanceCache, "get"),
      count: 0,
    },
  ]
  // The layer search ends where the request goes to the grid escape.
  while (
    !solver.solved &&
    !solver.failed &&
    Reflect.get(solver, "gridEscape") === null
  ) {
    solver.step()
    for (const counter of workCounters) {
      counter.count += counter.spy.mock.calls.length
      counter.spy.mockClear()
    }
  }
  for (const counter of workCounters) counter.spy.mockRestore()
  const workLines = workCounters.map(
    (counter) => `${counter.count} ${counter.label}`,
  )
  expect(Reflect.get(solver, "assignmentError")).toBe(
    "FanoutSolver: best layer assignment routed 24/26 connections",
  )
  const bestAttempt = Reflect.get(solver, "bestAttempt") as {
    summary: { routedConnectionCount: number }
  }
  const routed = bestAttempt.summary.routedConnectionCount
  expect(routed).toBe(24)
  const graphics = solver.visualize()
  const { minX, maxY } = input.bounds
  graphics.texts = [
    {
      x: minX,
      y: maxY + 8,
      text: `DDR3 FPGA: ${routed}/${input.connections.length} escapes; failed after ${solver.attempts.length} assignments`,
      fontSize: 1.4,
      color: "#0f172a",
      anchorSide: "center_left",
    },
    ...workLines.map((text, index) => ({
      x: minX,
      y: maxY + 6 - index * 1.4,
      text,
      fontSize: 1.1,
      color: "#475569",
      anchorSide: "center_left" as const,
    })),
  ]
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 120_000)
