import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { FanoutSolver } from "../lib/fanout-solver"
import { createControllerGroundPlaneOptions } from "../tests/fixtures/create-controller-ground-plane-input"

const [corePath, outputPath, variant] = process.argv.slice(2)
const sourcePour = variant === "source-pour"
const { RootCircuit } = await import(
  pathToFileURL(resolve(corePath, "lib/index.ts")).href
)
const { createControllerGroundPlaneCircuit } = await import(
  new URL(
    "../repros/controller-ground-plane-contact/circuit.tsx",
    import.meta.url,
  ).href
)
const coreRequire = createRequire(resolve(corePath, "package.json"))
const { convertCircuitJsonToPcbSvg } = await import(
  pathToFileURL(coreRequire.resolve("circuit-to-svg")).href
)

class ControllerReproAutorouter extends EventEmitter {
  isRouting = false
  readonly solver: FanoutSolver

  constructor(readonly input: SimpleRouteJson) {
    super()
    writeFileSync(
      resolve(outputPath, "input.srj.json"),
      `${JSON.stringify(input, null, 2)}\n`,
    )
    this.solver = new FanoutSolver(input, createControllerGroundPlaneOptions())
  }

  solveSync() {
    this.solver.solve()
    if (!this.solver.solved)
      throw new Error(
        "Controller ground fanout did not complete all five drops",
      )
    return this.solver.getOutput().fanoutTraces
  }

  start() {
    this.isRouting = true
    try {
      const traces = this.solveSync()
      this.isRouting = false
      this.emit("complete", { type: "complete", traces })
    } catch (error) {
      this.isRouting = false
      this.emit("error", { type: "error", error })
    }
  }

  stop() {
    this.isRouting = false
  }

  getOutputSimpleRouteJson() {
    return this.solver.getOutput().simpleRouteJson
  }
}

const circuit = new RootCircuit()
let autorouter: ControllerReproAutorouter | undefined
circuit.add(
  createControllerGroundPlaneCircuit(
    async (input: SimpleRouteJson) => {
      autorouter = new ControllerReproAutorouter(input)
      return autorouter
    },
    { sourcePour },
  ),
)
await circuit.renderUntilSettled()
const circuitJson = circuit.getCircuitJson()
// Preserve the complete native board layout as a seed for solver snapshot
// tests. Those tests add copper produced by the solver under test, never copper
// from this generation run. No component, pad, or pour is removed.
writeFileSync(
  resolve(outputPath, "layout.circuit.json"),
  `${JSON.stringify(
    circuitJson.filter(
      (element: { type: string }) =>
        element.type !== "pcb_trace" && element.type !== "pcb_via",
    ),
    null,
    2,
  )}\n`,
)
const vias = circuit.db.pcb_via.list()
for (const [side, expectedCount, plane, y] of [
  ["top", 3, "inner1", -3.5],
  ["bottom", 2, "inner4", -4.5],
] as const) {
  const count = vias.filter(
    (via: { from_layer: string }) => via.from_layer === side,
  ).length
  circuit.db.pcb_note_text.insert({
    text: `${side}: ${count}/${expectedCount} GND drops to ${plane}`,
    anchor_position: { x: 0, y },
    anchor_alignment: "center",
    layer: "top",
    font: "tscircuit2024",
    font_size: 0.45,
  })
}
const finalCircuitJson = circuit.getCircuitJson()
writeFileSync(
  resolve(outputPath, "circuit.json"),
  `${JSON.stringify(finalCircuitJson, null, 2)}\n`,
)
writeFileSync(
  resolve(outputPath, "pcb.svg"),
  convertCircuitJsonToPcbSvg(finalCircuitJson, {
    showSolderMask: false,
    showPinNumbers: true,
    includeVersion: false,
  }),
)
const report = {
  solverSolved: autorouter?.solver.solved,
  pads: circuit.db.pcb_smtpad.list().length,
  vias: vias.length,
  pours: circuit.db.pcb_copper_pour
    .list()
    .map((pour: { layer: string }) => pour.layer)
    .sort(),
  errors: circuitJson.filter((element: { type: string }) =>
    element.type.endsWith("_error"),
  ),
}
writeFileSync(
  resolve(outputPath, "result.json"),
  `${JSON.stringify(report, null, 2)}\n`,
)
console.log(JSON.stringify(report, null, 2))
assert.equal(
  report.solverSolved,
  true,
  "The full circuit must complete all five ground drops",
)
assert.equal(report.pads, 22)
assert.equal(report.vias, 5)
assert.deepEqual(
  report.pours,
  sourcePour ? ["inner1", "inner4", "top"] : ["inner1", "inner4"],
)
assert.deepEqual(report.errors, [])
for (const via of vias) {
  assert.equal(
    via.to_layer,
    { top: "inner1", bottom: "inner4" }[via.from_layer as "top" | "bottom"],
  )
  assert.deepEqual(via.layers, [
    "top",
    "inner1",
    "inner2",
    "inner3",
    "inner4",
    "bottom",
  ])
}
