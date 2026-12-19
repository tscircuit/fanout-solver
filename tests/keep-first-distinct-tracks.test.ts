import { expect, test } from "bun:test"
import { keepFirstDistinctTracks } from "lib/route-bus/keep-first-distinct-tracks"

test("keepFirstDistinctTracks keeps what comparing every pair of tracks keeps", () => {
  // 0.4, 0.4 + 0.6e-9 and 0.4 + 1.2e-9 form a chain: the last is more than
  // 1e-9 from the first, but the dropped middle track still hides it. The
  // other tracks repeat out of order.
  const tracks = [0.8, 0.4, 0.4 + 0.6e-9, 0, 0.4 + 1.2e-9, 0.8, 1.2, 0].map(
    (value, listIndex) => ({ value, listIndex }),
  )
  const keptByEveryPair = tracks.filter(
    (track, index) =>
      tracks.findIndex(
        (candidate) => Math.abs(candidate.value - track.value) < 1e-9,
      ) === index,
  )
  const kept = keepFirstDistinctTracks(tracks)
  expect(kept).toEqual(keptByEveryPair)
  expect(kept.map((track) => track.listIndex)).toEqual([0, 1, 3, 6])
})
