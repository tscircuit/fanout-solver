# Full controller ground-plane circuit

[circuit.tsx](./circuit.tsx) is the complete circuit used for this repro: the
six-layer board, QFN-16 footprint and every pad, top-side 0402 capacitor,
backside 0402/0603 capacitors, all five ground connections, both unbroken GND
pours, routing rules, and notes. It is the complete QFN power-section example from core #5668.

The runner renders this TSX through Core and supplies **this solver checkout**
through Core's custom-autorouter API. Core's bundled fanout solver is not used.
The native routing input is captured before the local solver runs; no pads or
pours are removed and no connections are reconstructed manually.

## Visual reproduction

Run `bun install` and `bun run start`, then select
**repros → repro07-controller-ground-planes** in Cosmos. The page shows the
complete PCB render below and a live fanout debugger using the exact native
input captured from this circuit. The debugger, regression test, and Core runner
share the same routing options. Use the debugger's solve/step controls to inspect
all five ground drops, including the backside decouplers.

![Complete controller PCB with five ground drops](./pcb.svg)

This full-circuit control passes on current upstream main. It does not reproduce
the remaining source-layer pour-contact failure, which has its own focused test.

## Regenerate from the full circuit

Use a Core source checkout containing core #5668's nearest-plane mapping
change. The immutable revision used to validate this reproduction is
`c5e15a2a1c9caf36f884b8f3c5cd40ffad6252de`.

```sh
git clone https://github.com/tscircuit/core.git ../core
git -C ../core checkout c5e15a2a1c9caf36f884b8f3c5cd40ffad6252de
bun install --cwd ../core
bun install
bun run repro:controller-ground-planes --core ../core --out /tmp/controller-ground-planes
```

The command writes `input.srj.json`, `circuit.json`, `pcb.svg`, and `result.json`
before checking the result. It asserts all 22 pads, five through vias, both pours,
the source-side target layers, and no Circuit JSON errors.

The original reproduction commit `0870597` emits zero vias with the old solver.
Current upstream main already handles that via case, so the full circuit is now
a passing regression control. The remaining expected failure is the separate
`tests/plane-drop-source-pour-contact.test.ts` case: a source-layer ground stub
crossing a same-net pour identified by its electrical net rather than trace ID.

The checked-in [PCB snapshot](./pcb.svg) is rendered by this full-source runner.
The generated `tsconfig.json` uses the selected Core checkout's JSX definitions:

```sh
bun node_modules/typescript/bin/tsc --project /tmp/controller-ground-planes/tsconfig.json
```

To refresh the fast solver regression fixture after editing the circuit:

```sh
cp /tmp/controller-ground-planes/input.srj.json tests/fixtures/six-layer-controller-ground-planes.json
bun test tests/controller-ground-plane-contact.test.ts
```

The captured JSON remains the fast CI test input; its full source and native
pipeline reproduction live here so it can be inspected and regenerated.
