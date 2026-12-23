import type { Obstacle, SimpleRouteJson } from "@tscircuit/capacity-autorouter"
import { clamp } from "@tscircuit/math-utils"
import { obstaclesCoverCircle, pullCircleOntoObstacles } from "../geometry"
import { obstacleSharesElectricalNet } from "../net-identity"
import type { Bounds, Point2D } from "../types"
import { pointIsInsideBounds } from "./directions"
import { getStraightOr45ConnectorVariants } from "./source-escape"

/** Returns the pour that a plane connection has to reach with its via. */
export function getPlanePour(
  srj: SimpleRouteJson,
  {
    connectionName,
    planeLayer,
  }: { connectionName: string; planeLayer: string },
): Obstacle[] {
  return srj.obstacles.filter(
    (obstacle) =>
      obstacle.isCopperPour &&
      obstacle.layers.includes(planeLayer) &&
      obstacleSharesElectricalNet(srj, obstacle, connectionName),
  )
}

function pathTurnsBack(path: readonly Point2D[]): boolean {
  return path.slice(2).some((end, index) => {
    const start = path[index]!
    const corner = path[index + 1]!
    const dotProduct =
      (corner.x - start.x) * (end.x - corner.x) +
      (corner.y - start.y) * (end.y - corner.y)
    return dotProduct < -1e-9
  })
}

/** Moves the ends of grid escape paths that hang over the pour back onto it. */
export function getPourEscapePaths(
  gridEscapePaths: Point2D[][],
  {
    pour,
    viaDiameter,
    clearance,
    sharedBoundary,
  }: {
    pour: Obstacle[]
    viaDiameter: number
    clearance: number
    sharedBoundary: Bounds
  },
): Point2D[][] {
  if (pour.length === 0) return []
  const viaPad = { obstacles: pour, diameter: viaDiameter }
  // The grid keeps the same distance from the boundary it escapes to.
  const boundaryMargin = viaDiameter / 2 + clearance
  const viaBounds = {
    minX: sharedBoundary.minX + boundaryMargin,
    maxX: sharedBoundary.maxX - boundaryMargin,
    minY: sharedBoundary.minY + boundaryMargin,
    maxY: sharedBoundary.maxY - boundaryMargin,
  }
  return gridEscapePaths.flatMap((gridEscapePath) => {
    const gridViaPoint = gridEscapePath.at(-1)!
    if (
      pointIsInsideBounds(gridViaPoint, viaBounds) &&
      obstaclesCoverCircle({ ...viaPad, center: gridViaPoint })
    )
      return [gridEscapePath]
    const viaPoint = pullCircleOntoObstacles({
      ...viaPad,
      center: {
        x: clamp(gridViaPoint.x, viaBounds.minX, viaBounds.maxX),
        y: clamp(gridViaPoint.y, viaBounds.minY, viaBounds.maxY),
      },
    })
    if (!pointIsInsideBounds(viaPoint, viaBounds)) return []
    const paths = getStraightOr45ConnectorVariants(gridEscapePath[0]!, viaPoint)
    const lastLeg = getStraightOr45ConnectorVariants(
      gridEscapePath.at(-2)!,
      viaPoint,
    ).at(-1)!
    // Keep a detour around pads too, unless it turns back to reach the via.
    const detour = [...gridEscapePath.slice(0, -2), ...lastLeg]
    if (!pathTurnsBack(detour)) paths.push(detour)
    return paths
  })
}
