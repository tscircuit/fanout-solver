/** Steps to the four neighbours of a cell of a fine grid, in search order. */
export const STRAIGHT_MOVES: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
]
