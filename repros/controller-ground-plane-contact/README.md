# Full controller ground-plane circuit

[circuit.tsx](./circuit.tsx) is the complete circuit used for this repro: the
six-layer board, QFN-16 footprint and every pad, top-side 0402 capacitor,
backside 0402/0603 capacitors, all five ground connections, both unbroken GND
pours, routing rules, and notes. It is the complete QFN power-section example from core #5668.

The runner renders this TSX through Core and supplies **this solver checkout**
through Core's custom-autorouter API. Core's bundled fanout solver is not used.
The native routing input is captured before the local solver runs; no pads or
pours are removed and no connections are reconstructed manually.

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
before checking the result. Before the solver fix it exits nonzero with missing
ground vias; with the fix it asserts all 22 pads, five through vias, both pours,
the source-side target layers, and no Circuit JSON errors.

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
