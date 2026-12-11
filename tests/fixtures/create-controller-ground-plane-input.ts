import type { SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import type { FanoutSolverOptions } from "lib/types"
import capturedInput from "./six-layer-controller-ground-planes.json"

// Shared by the full Core runner, regression test, and visual debugger.
export const createControllerGroundPlaneOptions = (): FanoutSolverOptions => ({
  busDirections: {
    U1_GND4: "left",
    U1_GND12: "right",
    C1_GND: "right",
    C2_GND: "left",
    C3_GND: "left",
  },
  allowSameNetMerges: false,
  allowBlindAndBuriedVias: false,
})

export const createControllerGroundPlaneInput = () => ({
  inputSrj: structuredClone(capturedInput) as SimpleRouteJson,
  options: createControllerGroundPlaneOptions(),
})
