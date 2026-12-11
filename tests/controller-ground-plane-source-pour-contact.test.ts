import { beforeAll, expect, test } from "bun:test"
import { FanoutSolver } from "lib/fanout-solver"
import { createControllerGroundPlaneSourcePourInput } from "./fixtures/create-controller-ground-plane-source-pour-input"
import {
  readControllerGroundPlaneSourcePourLayout,
  renderControllerGroundPlaneSourcePour,
} from "./fixtures/render-controller-ground-plane-source-pour"

// Regenerate native fixtures from the complete circuit, not a saved image:
// bun run repro:controller-ground-planes --core ../core --source-pour --out /tmp/controller-source-pour
// input.srj.json -> fixtures/controller-ground-plane-source-pour.srj.json
// layout.circuit.json -> fixtures/controller-ground-plane-source-pour.circuit.json
const { inputSrj, options } = createControllerGroundPlaneSourcePourInput()
const solver = new FanoutSolver(inputSrj, options)

beforeAll(async () => {
  const capturedLayout = readControllerGroundPlaneSourcePourLayout()
  expect(
    capturedLayout.filter(({ type }) => type === "pcb_smtpad"),
  ).toHaveLength(22)
  expect(
    capturedLayout
      .filter(({ type }) => type === "pcb_copper_pour")
      .map((pour) => pour.layer)
      .sort(),
  ).toEqual(["inner1", "inner4", "top"])
  expect(
    capturedLayout.some(
      ({ type }) => type === "pcb_trace" || type === "pcb_via",
    ),
  ).toBe(false)
  solver.solve()
  // Outside test.failing: snapshot failures must never be swallowed by an
  // expected routing failure on the repro branch.
  await expect(
    renderControllerGroundPlaneSourcePour(solver),
  ).toMatchSvgSnapshot(import.meta.path)
})

test.failing("the complete controller routes C1 through its same-net top pour to the ground plane", () => {
  expect(solver.solved).toBe(true)
  const output = solver.getOutput()
  expect(output.planeTerminations).toHaveLength(5)
  expect(output.validation).toMatchObject({ valid: true, issues: [] })
  expect(output.planeTerminations).toContainEqual(
    expect.objectContaining({ busId: "C1_GND", layer: "inner1" }),
  )
})
