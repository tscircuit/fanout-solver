/** Grid step of the search around a pad, in mm. Metric ball pitches (0.35,
 * 0.4, 0.5, 0.65, 0.8, 1 mm) are multiples of 0.05 mm, so half a pitch is a
 * whole number of these steps: a grid centred on a ball has a line through
 * the middle of every channel between two balls and a point on every site
 * between four, however little room the channel leaves beside one trace. */
export const FINE_STEP_MM = 0.025
