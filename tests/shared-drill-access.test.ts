import { expect, test } from "bun:test"
import {
  lostDrillAccess,
  reserveSharedDrillAccess,
} from "../lib/reserve-shared-drill-access"

test("a displaced drill may move only when the whole cluster still fits", () => {
  const original = new Map([
    ["A", [0, 1]],
    ["B", [1, 2]],
    ["C", [0, 1, 2, 3]],
    ["D", [2, 3]],
  ])
  const reserved = reserveSharedDrillAccess({
    choices: original,
    launching: new Set(["D"]),
  })
  expect(reserved.size).toBe(2)
  const remaining = new Map(original)
  remaining.set("C", [0, 1])
  expect(lostDrillAccess({ original, remaining, reserved }).size).toBe(0)
  remaining.set("D", [2, 1])
  expect(lostDrillAccess({ original, remaining, reserved })).toEqual(
    new Set([3]),
  )
})
