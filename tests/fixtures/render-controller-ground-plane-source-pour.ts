import type { AnyCircuitElement } from "circuit-json"
import { convertCircuitJsonToPcbSvg } from "circuit-to-svg"
import { readFileSync } from "node:fs"
import type { FanoutSolver } from "lib/fanout-solver"

export function readControllerGroundPlaneSourcePourLayout(): Array<
  Record<string, unknown>
> {
  return JSON.parse(
    readFileSync(
      new URL(
        "./controller-ground-plane-source-pour.circuit.json",
        import.meta.url,
      ),
      "utf8",
    ),
  )
}

// Native Core component/pad/pour layout only. Every trace and via in the image
// comes from the solver under test; failed solves emit no committed copper.
export function renderControllerGroundPlaneSourcePour(solver: FanoutSolver) {
  const circuitJson = readControllerGroundPlaneSourcePourLayout()
  const output = solver.solved ? solver.getOutput() : undefined
  circuitJson.push(
    ...(output?.fanoutTraces ?? []).map((trace) => ({ ...trace })),
  )
  const drops = output?.planeTerminations ?? []
  for (const [index, { via }] of drops.entries()) {
    circuitJson.push({
      type: "pcb_via",
      pcb_via_id: `fanout-via-${index}`,
      x: via.center.x,
      y: via.center.y,
      hole_diameter: via.holeDiameter,
      outer_diameter: via.diameter,
      layers: via.spanLayers,
      from_layer: via.fromLayer,
      to_layer: via.toLayer,
    })
  }
  const bestRouted = Math.max(
    0,
    ...solver.attempts.map((attempt) => attempt.routedConnectionCount),
  )
  for (const [index, text] of [
    `top: ${drops.filter(({ via }) => via.fromLayer === "top").length}/3 GND drops to inner1`,
    `bottom: ${drops.filter(({ via }) => via.fromLayer === "bottom").length}/2 GND drops to inner4`,
    `Solved: ${solver.solved}; best attempt: ${bestRouted}/5 connections`,
  ].entries()) {
    circuitJson.push({
      type: "pcb_note_text",
      pcb_note_text_id: `ground-drop-status-${index}`,
      text,
      anchor_position: { x: 0, y: -3.2 - index * 0.8 },
      anchor_alignment: "center",
      layer: "top",
      font: "tscircuit2024",
      font_size: 0.4,
    })
  }
  return convertCircuitJsonToPcbSvg(circuitJson as AnyCircuitElement[], {
    showSolderMask: false,
    includeVersion: false,
  })
}
