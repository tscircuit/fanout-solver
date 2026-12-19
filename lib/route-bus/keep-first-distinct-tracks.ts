/**
 * Keeps each track unless a track earlier in the list lies within 1e-9 of it,
 * which is what filtering with `findIndex` keeps: a dropped track still hides
 * later tracks near it. Tracks that close together are neighbours in sorted
 * order, so only those are compared instead of every pair.
 */
export function keepFirstDistinctTracks<T extends { value: number }>(
  tracks: readonly T[],
): T[] {
  const sortedIndexes = tracks
    .map((_, index) => index)
    .sort((a, b) => tracks[a]!.value - tracks[b]!.value)
  const isKept = tracks.map(() => true)
  for (let rank = 0; rank < sortedIndexes.length; rank++) {
    const index = sortedIndexes[rank]!
    for (let nearRank = rank + 1; nearRank < sortedIndexes.length; nearRank++) {
      const nearIndex = sortedIndexes[nearRank]!
      if (tracks[nearIndex]!.value - tracks[index]!.value >= 1e-9) break
      // Of two near tracks, the later one in the list is dropped.
      isKept[Math.max(index, nearIndex)] = false
    }
  }
  return tracks.filter((_, index) => isKept[index])
}
