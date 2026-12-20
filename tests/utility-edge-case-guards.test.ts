import { describe, expect, test } from "bun:test"
import { fitLocalViaGrid } from "../lib/fit-local-via-grid"
import {
  generateLayerAssignments,
  getRouteViaSpanLayers,
} from "../lib/layer-names"
import { selectCompatibleCandidates } from "../lib/select-compatible-candidates"

describe("selectCompatibleCandidates empty candidateSets", () => {
  test("returns an empty selection instead of throwing on empty candidateSets", () => {
    expect(
      selectCompatibleCandidates({
        candidateSets: [],
        areCompatible: () => true,
        maximumSearchStates: 100,
      }),
    ).toEqual({
      selection: [],
      searchStates: 0,
      emptyDomainIndices: [],
      conflictDomainIndices: [],
    })
  })
})

describe("layer-names guards", () => {
  test("getRouteViaSpanLayers rejects non-contiguous physical via spans that omit intermediate layers", () => {
    expect(() =>
      getRouteViaSpanLayers({
        fromLayer: "top",
        toLayer: "bottom",
        layers: ["top", "bottom"],
        layerNames: ["top", "inner1", "inner2", "bottom"],
        allowBlindAndBuriedVias: true,
      }),
    ).toThrow(/invalid physical layer span/i)
  })

  test("generateLayerAssignments ignores Object.prototype keys in layersByBusId", () => {
    const assignments = generateLayerAssignments({
      busIds: ["constructor", "toString"],
      layers: ["top", "bottom"],
      layersByBusId: {},
      maxAssignments: 4,
    })

    expect(assignments.length).toBeGreaterThan(0)
    for (const assignment of assignments) {
      expect(["top", "bottom"]).toContain(assignment["constructor"]!)
      expect(["top", "bottom"]).toContain(assignment["toString"]!)
    }
  })
})

describe("fitLocalViaGrid NaN and negative tolerance guards", () => {
  test("returns null when coordinates contain NaN or tolerance is NaN/negative", () => {
    expect(fitLocalViaGrid([0, Number.NaN, 2], 0.01)).toBeNull()
    expect(fitLocalViaGrid([0, 100, 2], Number.NaN)).toBeNull()
    expect(fitLocalViaGrid([0, 1, 2], -0.01)).toBeNull()
  })
})
