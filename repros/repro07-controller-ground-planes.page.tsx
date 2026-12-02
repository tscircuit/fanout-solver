import { GenericSolverDebugger } from "@tscircuit/solver-utils/react"
import { FanoutSolver } from "lib/fanout-solver"
import { createControllerGroundPlaneInput } from "../tests/fixtures/create-controller-ground-plane-input"

const pcbSnapshotUrl = new URL(
  "./controller-ground-plane-contact/pcb.svg",
  import.meta.url,
).href
const circuitSourceUrl =
  "https://github.com/tscircuit/fanout-solver/blob/codex/fix-controller-plane-contact/repros/controller-ground-plane-contact/circuit.tsx"
const instructionsUrl =
  "https://github.com/tscircuit/fanout-solver/blob/codex/fix-controller-plane-contact/repros/controller-ground-plane-contact/README.md"
const linkStyle = { color: "#2563eb", textDecoration: "underline" }

function createSolver() {
  const { inputSrj, options } = createControllerGroundPlaneInput()
  return new FanoutSolver(inputSrj, options)
}

export default function ControllerGroundPlanesReproPage() {
  return (
    <main
      style={{
        minHeight: "100vh",
        background: "#f8fafc",
        color: "#0f172a",
        fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
      }}
    >
      <header
        style={{
          borderBottom: "1px solid #e2e8f0",
          background: "#ffffff",
          display: "grid",
          gap: 10,
          padding: 16,
        }}
      >
        <strong>Repro 07 · Full controller ground-plane circuit</strong>
        <div style={{ color: "#475569", fontSize: 13 }}>
          Six layers · QFN-16 · top 0402 and backside 0402/0603 decouplers · all
          22 pads · both unbroken GND pours
        </div>
        <div style={{ fontSize: 13 }}>
          <a href={circuitSourceUrl} style={linkStyle}>
            Complete circuit TSX
          </a>
          {" · "}
          <a href={instructionsUrl} style={linkStyle}>
            Regenerate with Core
          </a>
          {" · "}
          <a
            href={pcbSnapshotUrl}
            download="controller-ground-planes.svg"
            style={linkStyle}
          >
            Download PCB SVG
          </a>
        </div>
        <div style={{ color: "#166534", fontSize: 13 }}>
          Expected: five through vias. U1 pins 4/12 and C1 reach inner1 from the
          top; C2 and C3 reach inner4 from the bottom. Every via must clear pads
          across all six layers.
        </div>
        <div style={{ color: "#475569", fontSize: 13 }}>
          This complete circuit now passes on upstream main and is retained as a
          regression control. PR #287&apos;s remaining source-layer pour-contact
          failure is covered by the separate focused source-pour test.
        </div>
      </header>

      <section aria-label="Full PCB render" style={{ padding: 16 }}>
        <h2 style={{ fontSize: 16, margin: "0 0 8px" }}>Full PCB</h2>
        <p style={{ color: "#475569", fontSize: 13, margin: "0 0 12px" }}>
          Checked-in render from the complete Core circuit, including
          components, pad numbers, notes, and all five routed ground drops.
        </p>
        <a href={pcbSnapshotUrl}>
          <img
            src={pcbSnapshotUrl}
            alt="Complete six-layer controller PCB with QFN-16, three decoupling capacitors, and five ground vias to inner1 and inner4"
            width={800}
            height={600}
            style={{ display: "block", maxWidth: "100%", height: "auto" }}
          />
        </a>
      </section>

      <section aria-label="Live fanout debugger">
        <div style={{ padding: 16 }}>
          <h2 style={{ fontSize: 16, margin: "0 0 8px" }}>Live fanout</h2>
          <p style={{ color: "#475569", fontSize: 13, margin: 0 }}>
            Step or solve the native input captured from that circuit using the
            current solver. All pads, pours, and connectivity are retained, with
            the same routing options as the Core runner and regression test.
          </p>
        </div>
        <GenericSolverDebugger
          createSolver={createSolver}
          animationSpeed={80}
        />
      </section>
    </main>
  )
}
