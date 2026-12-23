import type { Obstacle } from "@tscircuit/capacity-autorouter"
import { clamp } from "@tscircuit/math-utils"
import type { Point2D, RoutedSegment } from "./types"

const EPSILON = 1e-9

type ShapeAwareObstacle = Obstacle & {
  shape?: "circle"
  ccwRotationDegrees?: number
}

function obstacleIsCircular(obstacle: Obstacle): boolean {
  return (obstacle as ShapeAwareObstacle).shape === "circle"
}

function toObstacleLocalPoint(point: Point2D, obstacle: Obstacle): Point2D {
  const rotationRadians =
    (-((obstacle as ShapeAwareObstacle).ccwRotationDegrees ?? 0) * Math.PI) /
    180
  const dx = point.x - obstacle.center.x
  const dy = point.y - obstacle.center.y
  return {
    x: dx * Math.cos(rotationRadians) - dy * Math.sin(rotationRadians),
    y: dx * Math.sin(rotationRadians) + dy * Math.cos(rotationRadians),
  }
}

export function distance(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function distancePointToSegment(
  point: Point2D,
  start: Point2D,
  end: Point2D,
): number {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const lengthSquared = dx * dx + dy * dy
  const rawT =
    lengthSquared < EPSILON
      ? 0
      : ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared
  const t = Math.max(0, Math.min(1, rawT))
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy))
}

function cross(origin: Point2D, a: Point2D, b: Point2D): number {
  return (
    (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x)
  )
}

function segmentsProperlyCross(
  a: Point2D,
  b: Point2D,
  c: Point2D,
  d: Point2D,
): boolean {
  const d1 = cross(c, d, a)
  const d2 = cross(c, d, b)
  const d3 = cross(a, b, c)
  const d4 = cross(a, b, d)
  return (
    ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
    ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
  )
}

export function distanceSegmentToSegment(
  firstStart: Point2D,
  firstEnd: Point2D,
  secondStart: Point2D,
  secondEnd: Point2D,
): number {
  if (segmentsProperlyCross(firstStart, firstEnd, secondStart, secondEnd)) {
    return 0
  }
  return Math.min(
    distancePointToSegment(firstStart, secondStart, secondEnd),
    distancePointToSegment(firstEnd, secondStart, secondEnd),
    distancePointToSegment(secondStart, firstStart, firstEnd),
    distancePointToSegment(secondEnd, firstStart, firstEnd),
  )
}

export function pointIsInsideObstacle(
  point: Point2D,
  obstacle: Obstacle,
  tolerance = EPSILON,
): boolean {
  if (obstacleIsCircular(obstacle)) {
    return distance(point, obstacle.center) <= obstacle.width / 2 + tolerance
  }
  const localPoint = toObstacleLocalPoint(point, obstacle)
  return (
    Math.abs(localPoint.x) <= obstacle.width / 2 + tolerance &&
    Math.abs(localPoint.y) <= obstacle.height / 2 + tolerance
  )
}

export function circleFitsInsideObstacle(params: {
  center: Point2D
  diameter: number
  obstacle: Obstacle
  tolerance?: number
}): boolean {
  const { center, diameter, obstacle, tolerance = EPSILON } = params
  const radius = diameter / 2
  if (obstacleIsCircular(obstacle)) {
    return (
      distance(center, obstacle.center) + radius <=
      obstacle.width / 2 + tolerance
    )
  }
  const localCenter = toObstacleLocalPoint(center, obstacle)
  return (
    Math.abs(localCenter.x) + radius <= obstacle.width / 2 + tolerance &&
    Math.abs(localCenter.y) + radius <= obstacle.height / 2 + tolerance
  )
}

const COVERAGE_RIM_POINTS = 16

/** A straight edge can cut in 2% of the radius between two of these points. */
function getCoveragePoints(center: Point2D, diameter: number): Point2D[] {
  const points = [center]
  for (let index = 0; index < COVERAGE_RIM_POINTS; index++) {
    const angle = (index * 2 * Math.PI) / COVERAGE_RIM_POINTS
    points.push({
      x: center.x + (Math.cos(angle) * diameter) / 2,
      y: center.y + (Math.sin(angle) * diameter) / 2,
    })
  }
  return points
}

/** Samples the rim, because a circle can lie across several strips of a pour. */
export function obstaclesCoverCircle(params: {
  obstacles: Obstacle[]
  center: Point2D
  diameter: number
}): boolean {
  const { obstacles, center, diameter } = params
  return getCoveragePoints(center, diameter).every((point) =>
    obstacles.some((obstacle) => pointIsInsideObstacle(point, obstacle)),
  )
}

function getNearestPointInRectObstacle(
  point: Point2D,
  obstacle: Obstacle,
): Point2D {
  const { center, width, height } = obstacle
  const localPoint = toObstacleLocalPoint(point, obstacle)
  const x = clamp(localPoint.x, -width / 2, width / 2)
  const y = clamp(localPoint.y, -height / 2, height / 2)
  const rotationRadians =
    (((obstacle as ShapeAwareObstacle).ccwRotationDegrees ?? 0) * Math.PI) / 180
  return {
    x: center.x + x * Math.cos(rotationRadians) - y * Math.sin(rotationRadians),
    y: center.y + x * Math.sin(rotationRadians) + y * Math.cos(rotationRadians),
  }
}

/**
 * Shifts a circle back from an edge or corner of the obstacles it hangs over.
 * It can still hang over a narrow or slanted outline, so check the result.
 */
export function pullCircleOntoObstacles(params: {
  obstacles: Obstacle[]
  center: Point2D
  diameter: number
}): Point2D {
  const { obstacles, center, diameter } = params
  const shift = { minX: 0, maxX: 0, minY: 0, maxY: 0 }
  for (const point of getCoveragePoints(center, diameter)) {
    let nearest = { point, distance: Number.POSITIVE_INFINITY }
    for (const obstacle of obstacles) {
      const candidate = getNearestPointInRectObstacle(point, obstacle)
      const candidateDistance = distance(point, candidate)
      if (candidateDistance < nearest.distance)
        nearest = { point: candidate, distance: candidateDistance }
    }
    shift.minX = Math.min(shift.minX, nearest.point.x - point.x)
    shift.maxX = Math.max(shift.maxX, nearest.point.x - point.x)
    shift.minY = Math.min(shift.minY, nearest.point.y - point.y)
    shift.maxY = Math.max(shift.maxY, nearest.point.y - point.y)
  }
  // The largest shift away from an edge brings in every point beyond it.
  return {
    x: center.x + shift.minX + shift.maxX,
    y: center.y + shift.minY + shift.maxY,
  }
}

export function distancePointToObstacle(
  point: Point2D,
  obstacle: Obstacle,
): number {
  if (obstacleIsCircular(obstacle)) {
    return Math.max(0, distance(point, obstacle.center) - obstacle.width / 2)
  }
  const localPoint = toObstacleLocalPoint(point, obstacle)
  const dx = Math.max(Math.abs(localPoint.x) - obstacle.width / 2, 0)
  const dy = Math.max(Math.abs(localPoint.y) - obstacle.height / 2, 0)
  return Math.hypot(dx, dy)
}

export function distanceSegmentToObstacle(
  segment: RoutedSegment,
  obstacle: Obstacle,
): number {
  if (obstacleIsCircular(obstacle)) {
    return Math.max(
      0,
      distancePointToSegment(obstacle.center, segment.start, segment.end) -
        obstacle.width / 2,
    )
  }
  const localStart = toObstacleLocalPoint(segment.start, obstacle)
  const localEnd = toObstacleLocalPoint(segment.end, obstacle)
  if (
    Math.abs(localStart.x) <= obstacle.width / 2 + EPSILON &&
    Math.abs(localStart.y) <= obstacle.height / 2 + EPSILON
  ) {
    return 0
  }
  if (
    Math.abs(localEnd.x) <= obstacle.width / 2 + EPSILON &&
    Math.abs(localEnd.y) <= obstacle.height / 2 + EPSILON
  ) {
    return 0
  }
  const minX = -obstacle.width / 2
  const maxX = obstacle.width / 2
  const minY = -obstacle.height / 2
  const maxY = obstacle.height / 2
  const corners = [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ]

  let minimumDistance = Number.POSITIVE_INFINITY
  for (let index = 0; index < corners.length; index++) {
    minimumDistance = Math.min(
      minimumDistance,
      distanceSegmentToSegment(
        localStart,
        localEnd,
        corners[index]!,
        corners[(index + 1) % corners.length]!,
      ),
    )
  }
  return minimumDistance
}

export function segmentsAreClear(
  first: RoutedSegment,
  second: RoutedSegment,
  clearance: number,
): boolean {
  if (first.layer !== second.layer) return true
  const requiredDistance = (first.width + second.width) / 2 + clearance
  // Axis separation is a lower bound on the distance between the segments.
  // Leave a conservative tolerance band to the exact check below.
  const broadPhaseDistance = requiredDistance + EPSILON
  if (
    Math.min(first.start.x, first.end.x) -
      Math.max(second.start.x, second.end.x) >
      broadPhaseDistance ||
    Math.min(second.start.x, second.end.x) -
      Math.max(first.start.x, first.end.x) >
      broadPhaseDistance ||
    Math.min(first.start.y, first.end.y) -
      Math.max(second.start.y, second.end.y) >
      broadPhaseDistance ||
    Math.min(second.start.y, second.end.y) -
      Math.max(first.start.y, first.end.y) >
      broadPhaseDistance
  ) {
    return true
  }
  return (
    distanceSegmentToSegment(
      first.start,
      first.end,
      second.start,
      second.end,
    ) >=
    requiredDistance - EPSILON
  )
}
