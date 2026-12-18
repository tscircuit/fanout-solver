import { dogboneClearsBoardOutline } from "./dogbone-clears-board-outline"
import type { Obstacle } from "@tscircuit/capacity-autorouter"
import {
  distance,
  distancePointToObstacle,
  distancePointToSegment,
  distanceSegmentToObstacle,
  segmentsAreClear,
} from "./geometry"
import type {
  FanoutDirection,
  Point2D,
  PreparedBus,
  PreparedConnection,
  RoutedSegment,
} from "./types"

const EPSILON = 1e-9
const DEFAULT_MAXIMUM_SEARCH_STATES = 100_000

export interface DogboneViaSiteGeometryRules {
  /** Board-world polygon in mm, including concave copper exclusions. */
  boardOutline?: readonly Point2D[]
  boardEdgeClearance?: number
  /** Expand boundary-pad domains to legal perimeter and farther midpoint sites. */
  allowNonAdjacentBoundarySites?: boolean
  viaDiameter: number
  /** Physical copper layers occupied by each candidate via. Omitted entries
   * preserve the conservative through-via behavior of existing callers. */
  viaLayersByConnectionIndex?: ReadonlyMap<number, readonly string[]>
  viaHoleDiameter?: number
  traceWidth: number
  clearance: number
  /** Defaults to `clearance` when a hole diameter is supplied. */
  holeToHoleClearance?: number
  /** Bounds the deterministic backtracking search across all components. */
  maximumSearchStates?: number
  /**
   * Optional bounded-search preference for boundary-bus dogbones. The sign
   * refers to the axis perpendicular to each bus's local escape direction.
   */
  preferredBoundaryPerpendicularSideByBusId?: ReadonlyMap<string, -1 | 1>
  /** Prefer the local outward or inward half-pitch row for a boundary bus. */
  preferBoundaryOutwardByBusId?: ReadonlyMap<string, boolean>
  /** Existing assignments that must be preserved while matching other pads. */
  fixedViaPointsByConnectionIndex?: ReadonlyMap<number, Point2D>
  /** Prefer these provisional sites, but allow rematching when they conflict. */
  preferredViaPointsByConnectionIndex?: ReadonlyMap<number, Point2D>
  /** Routed copper that every newly assigned through-via/dogbone must clear. */
  blockingSegments?: readonly {
    connectionIndex: number
    segment: RoutedSegment
  }[]
  /** Routed vias that every newly assigned through-via/dogbone must clear. */
  blockingVias?: readonly {
    connectionIndex: number
    center: Point2D
    diameter: number
    spanLayers: readonly string[]
  }[]
  /** Board obstacles outside the source component that dogbones must clear. */
  additionalObstacles?: readonly Obstacle[]
  /** Alternate horizontal plane dogbones across BGA rows. */
  preferPlaneCheckerboardSites?: boolean
  /** True only when the two connections are allowed to merge copper. */
  canShareCopper?: (
    firstConnectionIndex: number,
    secondConnectionIndex: number,
  ) => boolean
}

interface ComponentConnection {
  preparedConnection: PreparedConnection
  busId: string
  direction: FanoutDirection
  terminationType: PreparedBus["termination"]["type"]
}

interface ComponentMatchingInput {
  componentId: string
  connections: ComponentConnection[]
  obstacles: Obstacle[]
  xCoordinates: number[]
  yCoordinates: number[]
  pitchX: number
  pitchY: number
}

interface ViaSiteCandidate {
  connectionIndex: number
  point: Point2D
  sourceSegment: RoutedSegment
  viaLayers?: readonly string[]
  outwardRank: number
  isPerimeterSite: boolean
}

interface ConnectionCandidates {
  componentId: string
  connection: ComponentConnection
  candidates: ViaSiteCandidate[]
}

export interface ComponentDogboneViaSiteCandidate {
  connectionIndex: number
  point: Point2D
}

function assertGeometryRules(rules: DogboneViaSiteGeometryRules): number {
  for (const [name, value] of [
    ["viaDiameter", rules.viaDiameter],
    ["traceWidth", rules.traceWidth],
  ] as const) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(
        `FanoutSolver: dogbone ${name} must be a positive finite number, received ${value}`,
      )
    }
  }
  if (!Number.isFinite(rules.clearance) || rules.clearance < 0) {
    throw new Error(
      `FanoutSolver: dogbone clearance must be a non-negative finite number, received ${rules.clearance}`,
    )
  }
  if (
    rules.viaHoleDiameter !== undefined &&
    (!Number.isFinite(rules.viaHoleDiameter) || rules.viaHoleDiameter <= 0)
  ) {
    throw new Error(
      `FanoutSolver: dogbone viaHoleDiameter must be a positive finite number, received ${rules.viaHoleDiameter}`,
    )
  }
  if (
    rules.holeToHoleClearance !== undefined &&
    (!Number.isFinite(rules.holeToHoleClearance) ||
      rules.holeToHoleClearance < 0)
  ) {
    throw new Error(
      `FanoutSolver: dogbone holeToHoleClearance must be a non-negative finite number, received ${rules.holeToHoleClearance}`,
    )
  }
  if (
    rules.holeToHoleClearance !== undefined &&
    rules.viaHoleDiameter === undefined
  ) {
    throw new Error(
      "FanoutSolver: dogbone holeToHoleClearance requires viaHoleDiameter",
    )
  }
  const maximumSearchStates =
    rules.maximumSearchStates ?? DEFAULT_MAXIMUM_SEARCH_STATES
  if (!Number.isInteger(maximumSearchStates) || maximumSearchStates < 1) {
    throw new Error(
      `FanoutSolver: dogbone maximumSearchStates must be a positive integer, received ${maximumSearchStates}`,
    )
  }
  return maximumSearchStates
}

function uniqueSortedCoordinates(values: readonly number[]): number[] {
  const result: number[] = []
  for (const value of values.toSorted((first, second) => first - second)) {
    if (!Number.isFinite(value)) continue
    if (result.length === 0 || Math.abs(result.at(-1)! - value) > EPSILON) {
      result.push(value)
    }
  }
  return result
}

function getComponentMatchingInputs(
  preparedBuses: readonly PreparedBus[],
): ComponentMatchingInput[] {
  const byComponent = new Map<string, ComponentMatchingInput>()
  const componentByConnectionIndex = new Map<number, string>()
  const obstacleSetByComponentId = new Map<string, Set<Obstacle>>()

  for (const bus of preparedBuses) {
    let component = byComponent.get(bus.componentId)
    if (!component) {
      component = {
        componentId: bus.componentId,
        connections: [],
        obstacles: [],
        xCoordinates: [],
        yCoordinates: [],
        pitchX: Number.POSITIVE_INFINITY,
        pitchY: Number.POSITIVE_INFINITY,
      }
      byComponent.set(bus.componentId, component)
      obstacleSetByComponentId.set(bus.componentId, new Set())
    }

    component.xCoordinates.push(...bus.xCoordinates)
    component.yCoordinates.push(...bus.yCoordinates)
    if (Number.isFinite(bus.pitchX) && bus.pitchX > EPSILON) {
      component.pitchX = Math.min(component.pitchX, bus.pitchX)
    }
    if (Number.isFinite(bus.pitchY) && bus.pitchY > EPSILON) {
      component.pitchY = Math.min(component.pitchY, bus.pitchY)
    }
    const obstacleSet = obstacleSetByComponentId.get(bus.componentId)!
    for (const obstacle of bus.componentObstacles) {
      if (!obstacleSet.has(obstacle)) {
        obstacleSet.add(obstacle)
        component.obstacles.push(obstacle)
      }
    }
    for (const preparedConnection of bus.connections) {
      const existingComponent = componentByConnectionIndex.get(
        preparedConnection.connectionIndex,
      )
      if (existingComponent !== undefined) {
        if (existingComponent !== bus.componentId) {
          throw new Error(
            `FanoutSolver: connection index ${preparedConnection.connectionIndex} belongs to multiple components`,
          )
        }
        continue
      }
      componentByConnectionIndex.set(
        preparedConnection.connectionIndex,
        bus.componentId,
      )
      component.connections.push({
        preparedConnection,
        busId: bus.busId,
        direction: bus.direction,
        terminationType: bus.termination.type,
      })
    }
  }

  return [...byComponent.values()]
    .map((component) => ({
      ...component,
      connections: component.connections.toSorted(
        (first, second) =>
          first.preparedConnection.connectionIndex -
          second.preparedConnection.connectionIndex,
      ),
      xCoordinates: uniqueSortedCoordinates(component.xCoordinates),
      yCoordinates: uniqueSortedCoordinates(component.yCoordinates),
    }))
    .toSorted((first, second) =>
      first.componentId.localeCompare(second.componentId),
    )
}

function getInterstitialCoordinates(params: {
  coordinates: readonly number[]
  pitch: number
}): number[] {
  const { coordinates, pitch } = params
  if (coordinates.length === 0 || !Number.isFinite(pitch) || pitch <= EPSILON) {
    return []
  }
  const interstitialCoordinates = [coordinates[0]! - pitch / 2]
  for (let index = 1; index < coordinates.length; index++) {
    interstitialCoordinates.push(
      (coordinates[index - 1]! + coordinates[index]!) / 2,
    )
  }
  interstitialCoordinates.push(coordinates.at(-1)! + pitch / 2)
  return uniqueSortedCoordinates(interstitialCoordinates)
}

function getAdjacentInterstitialCoordinates(params: {
  sourceCoordinate: number
  coordinates: readonly number[]
  pitch: number
}): number[] {
  const { sourceCoordinate, coordinates, pitch } = params
  const interstitialCoordinates = getInterstitialCoordinates({
    coordinates,
    pitch,
  })
  const before = interstitialCoordinates
    .filter((coordinate) => coordinate < sourceCoordinate - EPSILON)
    .at(-1)
  const after = interstitialCoordinates.find(
    (coordinate) => coordinate > sourceCoordinate + EPSILON,
  )
  return [before, after].filter(
    (coordinate): coordinate is number => coordinate !== undefined,
  )
}

function directSegmentIsStraightOr45(start: Point2D, end: Point2D): boolean {
  const absoluteX = Math.abs(end.x - start.x)
  const absoluteY = Math.abs(end.y - start.y)
  return (
    absoluteX <= EPSILON ||
    absoluteY <= EPSILON ||
    Math.abs(absoluteX - absoluteY) <= EPSILON
  )
}

function getOutwardRank(params: {
  source: Point2D
  site: Point2D
  direction: FanoutDirection
}): number {
  const { source, site, direction } = params
  const outwardDisplacement =
    direction === "right"
      ? site.x - source.x
      : direction === "left"
        ? source.x - site.x
        : direction === "up"
          ? site.y - source.y
          : source.y - site.y
  return outwardDisplacement > EPSILON
    ? 0
    : Math.abs(outwardDisplacement) <= EPSILON
      ? 1
      : 2
}

function viaSiteClearsObstacles(params: {
  point: Point2D
  obstacles: readonly Obstacle[]
  sourceLayer: string
  viaDiameter: number
  clearance: number
}): boolean {
  const { point, obstacles, sourceLayer, viaDiameter, clearance } = params
  const requiredClearance = viaDiameter / 2 + clearance
  return obstacles.every(
    (obstacle) =>
      // Other-layer pours can form antipads around the via. Source-layer
      // reservations and physical pads/holes must still satisfy clearance.
      (obstacle.isCopperPour && !obstacle.layers.includes(sourceLayer)) ||
      distancePointToObstacle(point, obstacle) >= requiredClearance - EPSILON,
  )
}

function sourceSegmentClearsOtherObstacles(params: {
  segment: RoutedSegment
  sourceObstacle: Obstacle
  obstacles: readonly Obstacle[]
  clearance: number
}): boolean {
  const { segment, sourceObstacle, obstacles, clearance } = params
  const requiredClearance = segment.width / 2 + clearance
  return obstacles.every(
    (obstacle) =>
      obstacle === sourceObstacle ||
      !obstacle.layers.includes(segment.layer) ||
      distanceSegmentToObstacle(segment, obstacle) >=
        requiredClearance - EPSILON,
  )
}

/** Rectangular perimeter pads may need a site beyond their copper rather than
 * a midpoint inside it. Round BGA pads keep their existing interstitial grid. */
function getBoundaryPadViaSites({
  connection,
  rules,
}: {
  connection: ComponentConnection
  rules: DogboneViaSiteGeometryRules
}): Point2D[] {
  const { sourceObstacle: pad, sourcePoint: source } =
    connection.preparedConnection
  if (
    !rules.allowNonAdjacentBoundarySites ||
    connection.terminationType === "plane" ||
    ("shape" in pad && pad.shape === "circle") ||
    Math.abs(pad.width - pad.height) <= EPSILON
  )
    return []
  const margin = rules.viaDiameter / 2 + rules.clearance
  const diagonal = Math.SQRT1_2
  const directions = [
    { x: 1, y: 0 },
    { x: 0, y: 1 },
    { x: -1, y: 0 },
    { x: 0, y: -1 },
    { x: diagonal, y: diagonal },
    { x: -diagonal, y: diagonal },
    { x: -diagonal, y: -diagonal },
    { x: diagonal, y: -diagonal },
  ]
  const sites: Point2D[] = []
  for (const direction of directions) {
    let low = 0
    let high = Math.hypot(pad.width, pad.height) / 2 + margin
    // Use the existing rotated-obstacle distance; a world AABB rejects legal
    // sites beside rotated resistor pads.
    for (let step = 0; step < 40; step++) {
      const span = (low + high) / 2
      const point = {
        x: source.x + direction.x * span,
        y: source.y + direction.y * span,
      }
      if (distancePointToObstacle(point, pad) < margin) low = span
      else high = span
    }
    for (let ring = 0; ring < 2; ring++) {
      const span = high + ring * (rules.viaDiameter + rules.clearance) + EPSILON
      sites.push({
        x: source.x + direction.x * span,
        y: source.y + direction.y * span,
      })
    }
  }
  return sites
}

function getConnectionCandidates(params: {
  connection: ComponentConnection
  component: ComponentMatchingInput
  rules: DogboneViaSiteGeometryRules
  includeProjectedSites?: boolean
  includeFartherSites?: boolean
}): ViaSiteCandidate[] {
  const {
    connection,
    component,
    rules,
    includeProjectedSites = true,
    includeFartherSites = false,
  } = params
  const { preparedConnection, direction } = connection
  const obstacles = rules.additionalObstacles
    ? [...new Set([...component.obstacles, ...rules.additionalObstacles])]
    : component.obstacles
  const viaLayers = rules.viaLayersByConnectionIndex?.get(
    preparedConnection.connectionIndex,
  )
  if (
    viaLayers &&
    (!viaLayers.length || !viaLayers.includes(preparedConnection.sourceLayer))
  )
    throw Error("FanoutSolver: dogbone via span must include its source layer")
  const source = {
    x: preparedConnection.sourcePoint.x,
    y: preparedConnection.sourcePoint.y,
  }
  const adjacentX = getAdjacentInterstitialCoordinates({
    sourceCoordinate: source.x,
    coordinates: component.xCoordinates,
    pitch: component.pitchX,
  })
  const adjacentY = getAdjacentInterstitialCoordinates({
    sourceCoordinate: source.y,
    coordinates: component.yCoordinates,
    pitch: component.pitchY,
  })
  const rawPoints: Point2D[] = [
    ...adjacentX.map((x) => ({ x, y: source.y })),
    ...adjacentY.map((y) => ({ x: source.x, y })),
    ...adjacentX.flatMap((x) => adjacentY.map((y) => ({ x, y }))),
  ]
  if (includeProjectedSites && connection.terminationType === "plane") {
    // A rectangular or rounded imported grid can put an interstitial midpoint
    // off the source's 45-degree rays. Intersect those rays with each adjacent
    // interstitial row/column; all resulting sites still pass normal clearance.
    for (const x of adjacentX) {
      for (const y of adjacentY) {
        const dx = x - source.x
        const dy = y - source.y
        rawPoints.push(
          { x, y: source.y + Math.sign(dy) * Math.abs(dx) },
          { x: source.x + Math.sign(dx) * Math.abs(dy), y },
        )
      }
    }
  }
  if (includeFartherSites) {
    const xs = getInterstitialCoordinates({
      coordinates: component.xCoordinates,
      pitch: component.pitchX,
    })
    const ys = getInterstitialCoordinates({
      coordinates: component.yCoordinates,
      pitch: component.pitchY,
    })
    rawPoints.push(
      ...xs.map((x) => ({ x, y: source.y })),
      ...ys.map((y) => ({ x: source.x, y })),
      ...xs.flatMap((x) =>
        ys
          .map((y) => ({ x, y }))
          .filter((point) => directSegmentIsStraightOr45(source, point)),
      ),
    )
  }

  const perimeterSites = includeProjectedSites
    ? getBoundaryPadViaSites({ connection, rules })
    : []
  rawPoints.push(...perimeterSites)
  const uniquePoints: Point2D[] = []
  for (const point of rawPoints) {
    if (
      !uniquePoints.some((candidate) => distance(candidate, point) <= EPSILON)
    ) {
      uniquePoints.push(point)
    }
  }
  const fixedViaPoint = rules.fixedViaPointsByConnectionIndex?.get(
    preparedConnection.connectionIndex,
  )
  const candidatePoints = fixedViaPoint ? [fixedViaPoint] : uniquePoints

  const viaObstacles = viaLayers
    ? obstacles.filter((obstacle) =>
        obstacle.layers.some((layer) => viaLayers.includes(layer)),
      )
    : obstacles
  const sourceObstacles = viaLayers
    ? obstacles.filter((obstacle) =>
        obstacle.layers.includes(preparedConnection.sourceLayer),
      )
    : obstacles
  const candidates: ViaSiteCandidate[] = []
  for (const point of candidatePoints) {
    if (
      connection.terminationType === "plane" &&
      !directSegmentIsStraightOr45(source, point)
    ) {
      continue
    }
    if (
      !viaSiteClearsObstacles({
        point,
        obstacles: viaObstacles,
        sourceLayer: preparedConnection.sourceLayer,
        viaDiameter: rules.viaDiameter,
        clearance: rules.clearance,
      })
    ) {
      continue
    }
    const sourceSegment: RoutedSegment = {
      start: source,
      end: point,
      width: rules.traceWidth,
      layer: preparedConnection.sourceLayer,
    }
    if (
      !dogboneClearsBoardOutline({
        sourceSegment,
        viaPoint: point,
        outline: rules.boardOutline,
        viaDiameter: rules.viaDiameter,
        boardEdgeClearance: rules.boardEdgeClearance,
      })
    )
      continue
    if (
      !sourceSegmentClearsOtherObstacles({
        segment: sourceSegment,
        sourceObstacle: preparedConnection.sourceObstacle,
        obstacles: sourceObstacles,
        clearance: rules.clearance,
      })
    ) {
      continue
    }
    const candidateClearsRoutedCopper = (rules.blockingSegments ?? []).every(
      (blocker) => {
        if (blocker.connectionIndex === preparedConnection.connectionIndex) {
          return true
        }
        if (
          rules.canShareCopper?.(
            preparedConnection.connectionIndex,
            blocker.connectionIndex,
          )
        ) {
          return true
        }
        const viaToTraceClearance =
          rules.viaDiameter / 2 + blocker.segment.width / 2 + rules.clearance
        if (
          (!viaLayers || viaLayers.includes(blocker.segment.layer)) &&
          distancePointToSegment(
            point,
            blocker.segment.start,
            blocker.segment.end,
          ) <
            viaToTraceClearance - EPSILON
        ) {
          return false
        }
        return (
          blocker.segment.layer !== sourceSegment.layer ||
          segmentsAreClear(sourceSegment, blocker.segment, rules.clearance)
        )
      },
    )
    if (!candidateClearsRoutedCopper) continue
    const candidateClearsRoutedVias = (rules.blockingVias ?? []).every(
      (blocker) => {
        if (blocker.connectionIndex === preparedConnection.connectionIndex) {
          return true
        }
        if (
          (!viaLayers ||
            blocker.spanLayers.some((layer) => viaLayers.includes(layer))) &&
          distance(point, blocker.center) <
            (rules.viaDiameter + blocker.diameter) / 2 +
              rules.clearance -
              EPSILON
        ) {
          return false
        }
        if (
          blocker.spanLayers.includes(sourceSegment.layer) &&
          distancePointToSegment(
            blocker.center,
            sourceSegment.start,
            sourceSegment.end,
          ) <
            blocker.diameter / 2 +
              sourceSegment.width / 2 +
              rules.clearance -
              EPSILON
        ) {
          return false
        }
        return true
      },
    )
    if (!candidateClearsRoutedVias) continue
    candidates.push({
      connectionIndex: preparedConnection.connectionIndex,
      point,
      sourceSegment,
      viaLayers,
      outwardRank: getOutwardRank({ source, site: point, direction }),
      isPerimeterSite: perimeterSites.includes(point),
    })
  }

  if (
    !candidates.length &&
    rules.allowNonAdjacentBoundarySites &&
    includeProjectedSites &&
    !includeFartherSites &&
    connection.terminationType === "boundary"
  ) {
    return getConnectionCandidates({ ...params, includeFartherSites: true })
  }

  const perpendicularCoordinates =
    direction === "left" || direction === "right"
      ? component.yCoordinates
      : component.xCoordinates
  const sourcePerpendicularCoordinate =
    direction === "left" || direction === "right" ? source.y : source.x
  const perpendicularGridIndex = perpendicularCoordinates.findIndex(
    (coordinate) =>
      Math.abs(coordinate - sourcePerpendicularCoordinate) <= EPSILON,
  )
  const planeCheckerboardSide =
    perpendicularGridIndex >= 0
      ? perpendicularGridIndex % 2 === 0
        ? 1
        : -1
      : undefined
  const preferredPerpendicularSide =
    connection.terminationType === "boundary"
      ? rules.preferredBoundaryPerpendicularSideByBusId?.get(connection.busId)
      : rules.preferPlaneCheckerboardSites &&
          connection.terminationType === "plane" &&
          (direction === "left" || direction === "right")
        ? planeCheckerboardSide
        : undefined
  const preferOutward =
    connection.terminationType === "boundary"
      ? (rules.preferBoundaryOutwardByBusId?.get(connection.busId) ?? true)
      : true
  const preferredViaPoint = rules.preferredViaPointsByConnectionIndex?.get(
    preparedConnection.connectionIndex,
  )
  const getPerpendicularPreferenceRank = (
    candidate: ViaSiteCandidate,
  ): number => {
    if (preferredPerpendicularSide === undefined) return 0
    const displacement =
      direction === "left" || direction === "right"
        ? candidate.point.y - source.y
        : candidate.point.x - source.x
    return displacement * preferredPerpendicularSide > EPSILON
      ? 0
      : Math.abs(displacement) <= EPSILON
        ? 1
        : 2
  }
  return candidates.toSorted((first, second) => {
    let firstDistance = distance(source, first.point)
    let secondDistance = distance(source, second.point)
    // Equal perimeter-ray lengths must use the same coordinate tie-break on
    // ARM and x64. The existing BGA midpoint ranking remains unchanged.
    if (perimeterSites.length) {
      firstDistance = Math.round(firstDistance / EPSILON)
      secondDistance = Math.round(secondDistance / EPSILON)
    }
    return (
      (preferredViaPoint
        ? Number(distance(first.point, preferredViaPoint) > EPSILON) -
          Number(distance(second.point, preferredViaPoint) > EPSILON)
        : 0) ||
      Number(first.isPerimeterSite) - Number(second.isPerimeterSite) ||
      (preferOutward
        ? first.outwardRank - second.outwardRank
        : second.outwardRank - first.outwardRank) ||
      getPerpendicularPreferenceRank(first) -
        getPerpendicularPreferenceRank(second) ||
      firstDistance - secondDistance ||
      first.point.x - second.point.x ||
      first.point.y - second.point.y
    )
  })
}

function candidatesAreMutuallyClear(params: {
  first: ViaSiteCandidate
  second: ViaSiteCandidate
  rules: DogboneViaSiteGeometryRules
}): boolean {
  const { first, second, rules } = params
  const canShareCopper =
    rules.canShareCopper?.(first.connectionIndex, second.connectionIndex) ??
    false
  const requiredHoleSeparation = rules.viaHoleDiameter
    ? rules.viaHoleDiameter + (rules.holeToHoleClearance ?? rules.clearance)
    : 0
  const requiredViaSeparation = canShareCopper
    ? requiredHoleSeparation
    : Math.max(rules.viaDiameter + rules.clearance, requiredHoleSeparation)
  const spansOverlap =
    !first.viaLayers ||
    !second.viaLayers ||
    first.viaLayers.some((layer) => second.viaLayers!.includes(layer))
  if (
    spansOverlap &&
    distance(first.point, second.point) < requiredViaSeparation - EPSILON
  ) {
    return false
  }
  const requiredViaToTraceClearance =
    rules.viaDiameter / 2 + rules.traceWidth / 2 + rules.clearance
  if (!canShareCopper) {
    if (
      ((!first.viaLayers ||
        first.viaLayers.includes(second.sourceSegment.layer)) &&
        distancePointToSegment(
          first.point,
          second.sourceSegment.start,
          second.sourceSegment.end,
        ) <
          requiredViaToTraceClearance - EPSILON) ||
      ((!second.viaLayers ||
        second.viaLayers.includes(first.sourceSegment.layer)) &&
        distancePointToSegment(
          second.point,
          first.sourceSegment.start,
          first.sourceSegment.end,
        ) <
          requiredViaToTraceClearance - EPSILON)
    ) {
      return false
    }
  }
  if (canShareCopper) return true
  return (
    first.sourceSegment.layer !== second.sourceSegment.layer ||
    segmentsAreClear(first.sourceSegment, second.sourceSegment, rules.clearance)
  )
}

function matchComponents(params: {
  components: ComponentMatchingInput[]
  rules: DogboneViaSiteGeometryRules
  consumeSearchState: () => boolean
  includeProjectedSites: boolean
}): Map<number, Point2D> | null {
  const { components, rules, consumeSearchState, includeProjectedSites } =
    params
  const entries: ConnectionCandidates[] = components.flatMap((component) =>
    component.connections.map((connection) => ({
      componentId: component.componentId,
      connection,
      candidates: getConnectionCandidates({
        connection,
        component,
        rules,
        includeProjectedSites,
      }),
    })),
  )
  if (entries.some((entry) => entry.candidates.length === 0)) return null
  const compatibilityCache = new Map<
    ViaSiteCandidate,
    Map<ViaSiteCandidate, boolean>
  >()
  const candidatesAreCompatible = (
    first: ViaSiteCandidate,
    second: ViaSiteCandidate,
  ): boolean => {
    const cached = compatibilityCache.get(first)?.get(second)
    if (cached !== undefined) return cached
    const compatible = candidatesAreMutuallyClear({ first, second, rules })
    const firstCache = compatibilityCache.get(first) ?? new Map()
    firstCache.set(second, compatible)
    compatibilityCache.set(first, firstCache)
    const secondCache = compatibilityCache.get(second) ?? new Map()
    secondCache.set(first, compatible)
    compatibilityCache.set(second, secondCache)
    return compatible
  }
  // Every solution must include each sole candidate. Seed and validate those
  // forced choices once so recursive matching only explores genuine choices.
  const forcedCandidates = entries.flatMap((entry) =>
    entry.candidates.length === 1 ? [entry.candidates[0]!] : [],
  )
  for (
    let candidateIndex = 0;
    candidateIndex < forcedCandidates.length;
    candidateIndex++
  ) {
    const candidate = forcedCandidates[candidateIndex]!
    for (
      let previousIndex = 0;
      previousIndex < candidateIndex;
      previousIndex++
    ) {
      if (
        !candidatesAreCompatible(candidate, forcedCandidates[previousIndex]!)
      ) {
        return null
      }
    }
  }

  const assignedCandidates = new Map(
    forcedCandidates.map((candidate) => [candidate.connectionIndex, candidate]),
  )
  const remaining = new Set(
    entries.flatMap((entry) =>
      entry.candidates.length > 1
        ? [entry.connection.preparedConnection.connectionIndex]
        : [],
    ),
  )

  if (remaining.size === 0) {
    return new Map(
      [...assignedCandidates.entries()].map(([connectionIndex, candidate]) => [
        connectionIndex,
        { ...candidate.point },
      ]),
    )
  }

  const getViableCandidates = (
    entry: ConnectionCandidates,
  ): ViaSiteCandidate[] =>
    entry.candidates.filter((candidate) =>
      [...assignedCandidates.values()].every((assignedCandidate) =>
        candidatesAreCompatible(candidate, assignedCandidate),
      ),
    )

  const augmentMatching = (): boolean => {
    if (!consumeSearchState()) return false
    if (remaining.size === 0) return true

    let selectedEntry: ConnectionCandidates | undefined
    let selectedCandidates: ViaSiteCandidate[] = []
    // Keep package ordering stable while allowing assignments in an earlier
    // package to backtrack when a later package has no compatible site.
    for (const entry of entries) {
      const connectionIndex =
        entry.connection.preparedConnection.connectionIndex
      if (!remaining.has(connectionIndex)) continue
      if (selectedEntry && entry.componentId !== selectedEntry.componentId)
        break
      const viableCandidates = getViableCandidates(entry)
      if (viableCandidates.length === 0) return false
      if (
        !selectedEntry ||
        viableCandidates.length < selectedCandidates.length ||
        (viableCandidates.length === selectedCandidates.length &&
          connectionIndex <
            selectedEntry.connection.preparedConnection.connectionIndex)
      ) {
        selectedEntry = entry
        selectedCandidates = viableCandidates
      }
    }

    const connectionIndex =
      selectedEntry!.connection.preparedConnection.connectionIndex
    remaining.delete(connectionIndex)
    for (const candidate of selectedCandidates) {
      assignedCandidates.set(connectionIndex, candidate)
      if (augmentMatching()) return true
      assignedCandidates.delete(connectionIndex)
    }
    remaining.add(connectionIndex)
    return false
  }

  if (!augmentMatching()) return null
  return new Map(
    [...assignedCandidates.entries()]
      .toSorted(([first], [second]) => first - second)
      .map(([connectionIndex, candidate]) => [
        connectionIndex,
        { ...candidate.point },
      ]),
  )
}

/**
 * Matches every prepared connection to a legal adjacent dogbone via site.
 *
 * Candidate sites are derived from the component pad-center grid: midpoint
 * gaps plus one half-pitch perimeter coordinate on each side. Plane dogbones
 * can also use the intersections of 45-degree source rays with those rows and
 * columns. The matcher never infers metadata from component/connection IDs.
 */
export function matchComponentDogboneViaSites(
  preparedBuses: readonly PreparedBus[],
  rules: DogboneViaSiteGeometryRules,
): Map<number, Point2D> | null {
  const maximumSearchStates = assertGeometryRules(rules)
  if (preparedBuses.length === 0) return new Map()

  let consumedSearchStates = 0
  const consumeSearchState = (): boolean => {
    consumedSearchStates++
    return consumedSearchStates <= maximumSearchStates
  }

  const components = getComponentMatchingInputs(preparedBuses)
  // Neighboring packages can compete for the same sites. Backtrack their
  // assignments together instead of committing each package independently.
  const matched = matchComponents({
    components,
    rules,
    consumeSearchState,
    includeProjectedSites: false,
  })
  if (matched) return matched
  const hasPlane = components.some((component) =>
    component.connections.some(
      (connection) => connection.terminationType === "plane",
    ),
  )
  if (!rules.allowNonAdjacentBoundarySites && !hasPlane) return null
  return matchComponents({
    components,
    rules,
    consumeSearchState,
    includeProjectedSites: true,
  })
}

/**
 * Enumerates the same statically legal sites used by the component matcher.
 * This is useful to preserve future dogbone capacity while another bus is
 * being routed; callers must still run the full matcher afterward because
 * these candidates are not mutually assigned.
 */
export function getComponentDogboneViaSiteCandidates(
  preparedBuses: readonly PreparedBus[],
  rules: DogboneViaSiteGeometryRules,
): ComponentDogboneViaSiteCandidate[] {
  assertGeometryRules(rules)
  return getComponentMatchingInputs(preparedBuses).flatMap((component) =>
    component.connections.flatMap((connection) =>
      getConnectionCandidates({ connection, component, rules }).map(
        (candidate) => ({
          connectionIndex: candidate.connectionIndex,
          point: { ...candidate.point },
        }),
      ),
    ),
  )
}

/** Try one adjacent site change without releasing any other fixed via. */
export function* getSingleDogboneViaSiteRepairs(
  bus: PreparedBus,
  rules: DogboneViaSiteGeometryRules,
  fixedViaPointsByConnectionIndex: ReadonlyMap<number, Point2D>,
): Generator<ReadonlyMap<number, Point2D>, void, unknown> {
  const sites = getComponentDogboneViaSiteCandidates([bus], rules)
  let remainingAttempts = 24
  for (const connection of bus.connections.toReversed()) {
    const original = fixedViaPointsByConnectionIndex.get(
      connection.connectionIndex,
    )
    if (!original) continue
    for (const candidate of sites) {
      if (
        candidate.connectionIndex !== connection.connectionIndex ||
        distance(candidate.point, original) <= EPSILON
      )
        continue
      if (remainingAttempts-- <= 0) return
      const replacement = new Map(fixedViaPointsByConnectionIndex)
      replacement.set(connection.connectionIndex, candidate.point)
      yield replacement
    }
  }
}
