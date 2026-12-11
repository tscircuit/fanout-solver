import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { parseArgs } from "node:util"

const { values } = parseArgs({
  options: {
    core: { type: "string" },
    out: { type: "string", default: "repro-results/controller-ground-planes" },
    "source-pour": { type: "boolean", default: false },
  },
})
if (!values.core)
  throw new Error(
    "Usage: bun run repro:controller-ground-planes --core ../core [--out directory]",
  )
const corePath = resolve(values.core)
const outputPath = resolve(values.out!)
if (!existsSync(resolve(corePath, "lib/RootCircuit.ts"))) {
  throw new Error(
    "--core must point to an installed Core source checkout containing core PR #5668",
  )
}
mkdirSync(outputPath, { recursive: true })
// Typecheck the circuit with Core's JSX definitions, not the solver's older
// generator dependencies. No Core package is added to the production solver.
writeFileSync(
  resolve(outputPath, "tsconfig.json"),
  JSON.stringify(
    {
      extends: resolve(corePath, "tsconfig.json"),
      compilerOptions: {
        typeRoots: [resolve(corePath, "node_modules/@types")],
        paths: {
          "lib/*": [resolve(corePath, "lib/*")],
          react: [resolve(corePath, "node_modules/@types/react")],
          "react/jsx-runtime": [
            resolve(corePath, "node_modules/@types/react/jsx-runtime.d.ts"),
          ],
        },
      },
      include: [
        resolve(corePath, "lib/**/*.ts"),
        resolve(corePath, "tests/fixtures/writeGlobalDebugGraphics.ts"),
        resolve(
          import.meta.dir,
          "../repros/controller-ground-plane-contact/circuit.tsx",
        ),
      ],
      exclude: [],
    },
    null,
    2,
  ),
)
const child = Bun.spawn(
  [
    process.execPath,
    "--tsconfig-override",
    resolve(corePath, "tsconfig.json"),
    resolve(import.meta.dir, "controller-ground-plane-repro-worker.ts"),
    corePath,
    outputPath,
    values["source-pour"] ? "source-pour" : "control",
  ],
  { cwd: corePath, stdin: "inherit", stdout: "inherit", stderr: "inherit" },
)
process.exitCode = await child.exited
