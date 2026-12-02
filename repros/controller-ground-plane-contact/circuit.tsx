import type {} from "lib/index"
import type { GenericLocalAutorouter } from "lib/utils/autorouting/GenericLocalAutorouter"
import type { SimpleRouteJson } from "lib/utils/autorouting/SimpleRouteJson"

// Complete circuit used by the ground-plane-contact repro. The callback lets
// the Core render pipeline exercise this checkout's solver implementation.
export function createControllerGroundPlaneCircuit(
  createAutorouter: (input: SimpleRouteJson) => Promise<GenericLocalAutorouter>,
  { sourcePour = false }: { sourcePour?: boolean } = {},
) {
  return (
    <board
      width={18}
      height={12}
      layers={6}
      schematicDisabled
      minTraceWidth={0.1}
      minViaHoleDiameter={0.2}
      minViaPadDiameter={0.45}
      minTraceToPadEdgeClearance={0.1}
      minViaEdgeToPadEdgeClearance={0.1}
    >
      <autoroutingphase
        autorouter={{ preset: "fanout", algorithmFn: createAutorouter }}
        fanoutPourNetMap={{ inner4: "net.GND", inner1: "net.GND" }}
      />
      <net name="GND" isGroundNet />
      <chip
        name="U1"
        pcbX={0}
        pcbY={0}
        footprint="qfn16_w4_h4_p0.65mm_pw0.3_pl0.6"
        pinLabels={{ pin4: "GND", pin12: "GND" }}
      />
      <capacitor name="C1" capacitance="100nF" footprint="0402" pcbX={-4} />
      <capacitor
        name="C2"
        capacitance="100nF"
        footprint="0402"
        layer="bottom"
      />
      <capacitor
        name="C3"
        capacitance="1uF"
        footprint="0603"
        pcbX={4}
        layer="bottom"
      />
      <trace name="U1_GND4" from=".U1 > .pin4" to="net.GND" />
      <trace name="U1_GND12" from=".U1 > .pin12" to="net.GND" />
      <trace name="C1_GND" from=".C1 > .pin2" to="net.GND" />
      <trace name="C2_GND" from=".C2 > .pin2" to="net.GND" />
      <trace name="C3_GND" from=".C3 > .pin2" to="net.GND" />
      <copperpour
        connectsTo="net.GND"
        layer="inner1"
        unbroken
        useThermalReliefs={false}
      />
      <copperpour
        connectsTo="net.GND"
        layer="inner4"
        unbroken
        useThermalReliefs={false}
      />
      {sourcePour && (
        <copperpour
          name="C1_GND_ISLAND"
          connectsTo="net.GND"
          layer="top"
          unbroken
          useThermalReliefs={false}
          outline={[
            { x: -4.04, y: -0.55 },
            { x: -2.94, y: -0.55 },
            { x: -2.94, y: 0.55 },
            { x: -4.04, y: 0.55 },
          ]}
        />
      )}
      <pcbnotetext
        pcbY={4.5}
        text="Six-layer controller: GND fanout detail"
        fontSize={0.55}
      />
      <pcbnotetext
        pcbY={3.5}
        text="Top / GND / signal / signal / GND / bottom"
        fontSize={0.4}
      />
      <pcbnotetext pcbX={-4} pcbY={-1.5} text="C1 top" fontSize={0.35} />
      <pcbnotetext pcbY={-2.3} text="C2 backside decoupling" fontSize={0.35} />
      <pcbnotetext pcbX={4} pcbY={-1.5} text="C3 bottom" fontSize={0.35} />
    </board>
  )
}
