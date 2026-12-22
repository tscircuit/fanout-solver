import { distance } from "../geometry"
import type { Point2D, PreparedBus, PreparedConnection } from "../types"

export { addPlaneEndpointTerminal } from "./add-plane-endpoint-terminal"

export function getPlaneEndpointViaCandidates(options: {
  preparedConnection: PreparedConnection
  bus: PreparedBus
  planeLayer?: string
  viaDiameter: number
  clearance: number
}): Point2D[] {
  const { preparedConnection, bus, viaDiameter, clearance } = options
  const planeLayer =
    options.planeLayer ??
    (bus.termination.type === "plane" ? bus.termination.layer : undefined)
  const { sourcePoint, targetPoint } = preparedConnection
  const targetLayers =
    "layer" in targetPoint ? [targetPoint.layer] : targetPoint.layers
  if (planeLayer !== undefined && targetLayers.includes(planeLayer)) {
    return []
  }
  const nearbyEndpointLimit = Math.max(bus.pitchX, bus.pitchY) * 0.5
  if (
    distance(sourcePoint, targetPoint) <= 1e-6 ||
    distance(sourcePoint, targetPoint) > nearbyEndpointLimit
  ) {
    return []
  }

  const preferred = (() => {
    switch (bus.direction) {
      case "left":
        return { x: -1, y: 0 }
      case "right":
        return { x: 1, y: 0 }
      case "up":
        return { x: 0, y: 1 }
      case "down":
        return { x: 0, y: -1 }
    }
  })()
  const diagonal = Math.SQRT1_2
  const directions = [
    preferred,
    ...[
      { x: diagonal, y: diagonal },
      { x: diagonal, y: -diagonal },
      { x: -diagonal, y: diagonal },
      { x: -diagonal, y: -diagonal },
      { x: 1, y: 0 },
      { x: -1, y: 0 },
      { x: 0, y: 1 },
      { x: 0, y: -1 },
    ].toSorted(
      (first, second) =>
        second.x * preferred.x +
        second.y * preferred.y -
        (first.x * preferred.x + first.y * preferred.y),
    ),
  ]
  const minimumRadius = Math.max(viaDiameter, viaDiameter / 2 + clearance)
  const radii = [
    minimumRadius,
    Math.max(minimumRadius, Math.min(bus.pitchX, bus.pitchY) * 0.5),
    Math.max(minimumRadius, Math.min(bus.pitchX, bus.pitchY) * 0.625),
    Math.max(minimumRadius, Math.min(bus.pitchX, bus.pitchY) * 0.75),
  ]
  const candidates: Point2D[] = []
  for (const origin of [sourcePoint, targetPoint]) {
    for (const radius of radii) {
      for (const direction of directions) {
        const candidate = {
          x: origin.x + direction.x * radius,
          y: origin.y + direction.y * radius,
        }
        if (
          distance(candidate, sourcePoint) <= 1e-6 ||
          distance(candidate, targetPoint) <= 1e-6 ||
          candidates.some((existing) => distance(existing, candidate) <= 1e-6)
        ) {
          continue
        }
        candidates.push(candidate)
      }
    }
  }
  return candidates
}
