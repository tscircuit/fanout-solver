import { circleFitsInsideObstacle, distance } from "../geometry"
import type { FanoutDirection, FanoutRoutePlan } from "../types"
import { buildPlan } from "./build-plan"
import { getConnectionOrders } from "./connection-order"
import {
  allowsViaInPad,
  getDirectionalPitch,
  getExitAxis,
  getPerpendicularAxis,
  isHorizontal,
} from "./directions"
import { getExistingPlaneVias } from "./get-existing-plane-vias"
import { getPlaneSourceEscapePaths } from "./get-plane-source-escape-paths"
import { getStaticallyRejectedIndexes } from "./get-statically-rejected-indexes"
import { planIsClear } from "./plan-clearance"
import { PlanReachList } from "./plan-reach-list"
import {
  addPlaneEndpointTerminal,
  getPlaneEndpointViaCandidates,
} from "./plane-endpoint"
import type { RouteBusParams, ViaHandedness } from "./types"

export function routePlaneTerminatedBus(
  params: RouteBusParams & {
    collectAlternative?: (plan: FanoutRoutePlan) => boolean
  },
): FanoutRoutePlan[] | null {
  const {
    srj,
    bus,
    targetLayer,
    acceptedPlans,
    layerNames,
    traceWidth,
    viaDiameter,
    viaHoleDiameter,
    clearance,
    staticClearanceCache,
    blockingBusCounts,
    allowBlindAndBuriedVias = true,
    allowSameNetMerges = false,
    allowSameNetPlaneMerges = false,
    fixedViaPointsByConnectionIndex,
    planeCandidateSkipCount = 0,
  } = params
  const sourceObstacle = bus.connections[0]?.sourceObstacle
  if (!sourceObstacle || bus.termination.type !== "plane") return null
  const sourceLayer = bus.connections[0]!.sourceLayer
  if (targetLayer === sourceLayer) return null
  const selection = {
    remainingPlaneCandidatesToSkip: planeCandidateSkipCount,
    collectAlternative: params.collectAlternative,
  }

  if (fixedViaPointsByConnectionIndex) {
    const fixedPlans: FanoutRoutePlan[] = []
    for (const preparedConnection of bus.connections) {
      const fixedViaPoint = fixedViaPointsByConnectionIndex.get(
        preparedConnection.connectionIndex,
      )
      if (!fixedViaPoint) return null
      const sourcePoint = {
        x: preparedConnection.sourcePoint.x,
        y: preparedConnection.sourcePoint.y,
      }
      const reusesVia =
        allowSameNetPlaneMerges &&
        getExistingPlaneVias(params, preparedConnection).some(
          (via) => distance(via.center, fixedViaPoint) <= 1e-9,
        )
      const basePlan = buildPlan({
        preparedConnection,
        bus,
        targetLayer: reusesVia ? preparedConnection.sourceLayer : targetLayer,
        track: getPerpendicularAxis(sourcePoint, bus.direction),
        exitAxis: getExitAxis(bus),
        layerNames,
        traceWidth,
        viaDiameter,
        viaHoleDiameter,
        viaHandedness: 0,
        interstitialEscape: false,
        spreadLaneIndex: 0,
        cornerExitLaneOffset: 0,
        cornerLocalChannelLaneOffset: 0,
        cornerBoundaryChannelLaneOffset: 0,
        clearance,
        terminateAtVia: true,
        allowBlindAndBuriedVias,
        initialViaPoint: fixedViaPoint,
        sourceEscapePath: params.sourceEscapePaths?.get(
          preparedConnection.connectionIndex,
        )
          ? [
              ...params.sourceEscapePaths.get(
                preparedConnection.connectionIndex,
              )!,
            ]
          : [sourcePoint, fixedViaPoint],
      })
      basePlan.targetLayer = targetLayer
      const endpointViaCandidates = getPlaneEndpointViaCandidates({
        preparedConnection,
        bus,
        viaDiameter,
        clearance,
      })
      const plansToTry = [
        ...endpointViaCandidates.map((viaPoint) =>
          addPlaneEndpointTerminal({
            plan: basePlan,
            preparedConnection,
            planeLayer: targetLayer,
            viaPoint,
            layerNames,
            traceWidth,
            viaDiameter,
            viaHoleDiameter,
            allowBlindAndBuriedVias,
          }),
        ),
        basePlan,
      ]
      const clearPlan = selectClearPlanePlan(
        {
          plans: plansToTry,
          isClear: (candidatePlan, candidateIndex) =>
            planIsClear({
              plan: candidatePlan,
              otherPlans: [...acceptedPlans, ...fixedPlans],
              staticClearanceCache,
              blockingBusCounts,
              cacheKey: `plane-fixed:${bus.busId}:${targetLayer}:${preparedConnection.connectionIndex}:${fixedViaPoint.x}:${fixedViaPoint.y}:${candidateIndex}`,
              srj,
              sharedBoundary: bus.sharedBoundary,
              clearance,
              allowBlindAndBuriedVias,
              allowSameNetMerges,
              allowSameNetPlaneMerges,
            }),
        },
        selection,
      )
      if (!clearPlan) return null
      fixedPlans.push(clearPlan)
    }
    return fixedPlans
  }

  if (
    allowsViaInPad(srj) &&
    bus.connections.length === 1 &&
    circleFitsInsideObstacle({
      center: bus.connections[0]!.sourcePoint,
      diameter: viaDiameter,
      obstacle: sourceObstacle,
    })
  ) {
    const preparedConnection = bus.connections[0]!
    const viaInPadPlan = buildPlan({
      preparedConnection,
      bus,
      targetLayer,
      track: getPerpendicularAxis(
        preparedConnection.sourcePoint,
        bus.direction,
      ),
      exitAxis: getExitAxis(bus),
      layerNames,
      traceWidth,
      viaDiameter,
      viaHoleDiameter,
      viaHandedness: 0,
      interstitialEscape: false,
      spreadLaneIndex: 0,
      cornerExitLaneOffset: 0,
      cornerLocalChannelLaneOffset: 0,
      cornerBoundaryChannelLaneOffset: 0,
      clearance,
      terminateAtVia: true,
      allowBlindAndBuriedVias,
      initialViaPoint: preparedConnection.sourcePoint,
    })
    const endpointViaCandidates = getPlaneEndpointViaCandidates({
      preparedConnection,
      bus,
      viaDiameter,
      clearance,
    })
    const plansToTry = [
      ...endpointViaCandidates.map((viaPoint) =>
        addPlaneEndpointTerminal({
          plan: viaInPadPlan,
          preparedConnection,
          planeLayer: targetLayer,
          viaPoint,
          layerNames,
          traceWidth,
          viaDiameter,
          viaHoleDiameter,
          allowBlindAndBuriedVias,
        }),
      ),
      viaInPadPlan,
    ]
    const clearPlan = selectClearPlanePlan(
      {
        plans: plansToTry,
        isClear: (candidatePlan, candidateIndex) =>
          planIsClear({
            plan: candidatePlan,
            otherPlans: acceptedPlans,
            staticClearanceCache,
            blockingBusCounts,
            cacheKey: `plane-via-in-pad:${bus.busId}:${targetLayer}:${candidateIndex}`,
            srj,
            sharedBoundary: bus.sharedBoundary,
            clearance,
            allowBlindAndBuriedVias,
            allowSameNetMerges,
            allowSameNetPlaneMerges,
          }),
      },
      selection,
    )
    if (clearPlan) return [clearPlan]
  }

  const candidateDirections: FanoutDirection[] = [
    bus.direction,
    ...(["left", "right", "up", "down"] as const).filter(
      (direction) => direction !== bus.direction,
    ),
  ]
  // Keep existing candidates first, then try centered escapes through pad gaps.
  const candidateDirectionPasses = [
    ...candidateDirections.map((direction) => ({
      direction,
      centeredEscape: false,
    })),
    ...candidateDirections.map((direction) => ({
      direction,
      centeredEscape: true,
    })),
  ]
  for (const { direction, centeredEscape } of candidateDirectionPasses) {
    const directionalBus =
      direction === bus.direction ? bus : { ...bus, direction }
    const directionalPadSize = isHorizontal(direction)
      ? sourceObstacle.width
      : sourceObstacle.height
    const pairChannelFitsVia =
      getDirectionalPitch(directionalBus) / 2 - directionalPadSize / 2 >=
      viaDiameter / 2 + clearance - 1e-9
    const viaHandednesses: readonly ViaHandedness[] = centeredEscape
      ? !pairChannelFitsVia
        ? [0]
        : []
      : pairChannelFitsVia
        ? [0]
        : [1, -1]

    const isFirstRouteSearch =
      !params.collectAlternative && planeCandidateSkipCount === 0
    const originalConnectionOrders = getConnectionOrders(directionalBus)
    const connectionOrders =
      bus.connections.length === 1 && isFirstRouteSearch
        ? [bus.connections]
        : originalConnectionOrders
    const skippedOrderCount =
      originalConnectionOrders.length - connectionOrders.length
    for (const viaHandedness of viaHandednesses) {
      const initialBlockingBusCounts =
        skippedOrderCount > 0 && blockingBusCounts
          ? new Map(blockingBusCounts)
          : undefined
      for (const connectionOrder of connectionOrders) {
        const candidatePlans: FanoutRoutePlan[] = []
        let orderIsClear = true
        for (const preparedConnection of connectionOrder) {
          const sourcePathsCacheKey = `plane:${bus.busId}:${targetLayer}:${direction}:${preparedConnection.connectionIndex}:${viaHandedness}`
          if (staticClearanceCache?.get(sourcePathsCacheKey) === false) {
            orderIsClear = false
            break
          }
          const sourceTrack = getPerpendicularAxis(
            preparedConnection.sourcePoint,
            direction,
          )
          const sourceEscapePaths = getPlaneSourceEscapePaths(
            { preparedConnection, viaHandedness },
            { ...params, bus: directionalBus },
          )
          const endpointViaCandidates = getPlaneEndpointViaCandidates({
            preparedConnection,
            bus: directionalBus,
            viaDiameter,
            clearance,
          })
          // A source path is rejected once its base plan and every endpoint
          // variant are. The key fixes the connection and bus direction, which
          // fix the variants.
          const rejectedSourcePaths =
            staticClearanceCache &&
            getStaticallyRejectedIndexes(
              staticClearanceCache,
              sourcePathsCacheKey,
            )
          // Accepted and candidate plans stay fixed while this connection is tried.
          const otherPlans = new PlanReachList([
            ...acceptedPlans,
            ...candidatePlans,
          ])
          let allSourcePathsAreStaticallyRejected = true
          let plan: FanoutRoutePlan | undefined
          for (const [
            pathIndex,
            sourceEscapePath,
          ] of sourceEscapePaths.entries()) {
            if (rejectedSourcePaths?.[pathIndex]) continue
            const cacheKeyPrefix = `${sourcePathsCacheKey}:${pathIndex}`
            // The base plan follows every endpoint variant in the cache order.
            const basePlanIndex = endpointViaCandidates.length
            const basePlanCacheKey = `${cacheKeyPrefix}:${basePlanIndex}`
            const basePlanIsStaticallyRejected =
              staticClearanceCache?.get(basePlanCacheKey) === false
            const allVariantsAreStaticallyRejected =
              basePlanIsStaticallyRejected &&
              endpointViaCandidates.every((_, candidateIndex) => {
                const endpointPlanCacheKey = `${cacheKeyPrefix}:${candidateIndex}`
                const endpointPlanIsStaticallyRejected =
                  staticClearanceCache?.get(endpointPlanCacheKey) === false
                return endpointPlanIsStaticallyRejected
              })
            if (allVariantsAreStaticallyRejected) {
              if (rejectedSourcePaths) rejectedSourcePaths[pathIndex] = true
              continue
            }
            allSourcePathsAreStaticallyRejected = false
            const basePlan = buildPlan({
              preparedConnection,
              bus: directionalBus,
              targetLayer,
              track: sourceTrack,
              exitAxis: getExitAxis(directionalBus),
              layerNames,
              traceWidth,
              viaDiameter,
              viaHoleDiameter,
              viaHandedness,
              interstitialEscape: !pairChannelFitsVia,
              spreadLaneIndex: 0,
              cornerExitLaneOffset: 0,
              cornerLocalChannelLaneOffset: 0,
              cornerBoundaryChannelLaneOffset: 0,
              clearance,
              terminateAtVia: true,
              allowBlindAndBuriedVias,
              sourceEscapePath,
            })
            const plansToTry = [
              ...endpointViaCandidates.map((viaPoint) =>
                addPlaneEndpointTerminal({
                  plan: basePlan,
                  preparedConnection,
                  planeLayer: targetLayer,
                  viaPoint,
                  layerNames,
                  traceWidth,
                  viaDiameter,
                  viaHoleDiameter,
                  allowBlindAndBuriedVias,
                }),
              ),
              basePlan,
            ]
            plan = selectClearPlanePlan(
              {
                plans: plansToTry,
                isClear: (candidatePlan, candidateIndex) =>
                  planIsClear({
                    plan: candidatePlan,
                    otherPlans,
                    staticClearanceCache,
                    blockingBusCounts,
                    cacheKey: `${cacheKeyPrefix}:${candidateIndex}`,
                    srj,
                    sharedBoundary: bus.sharedBoundary,
                    clearance,
                    allowBlindAndBuriedVias,
                    allowSameNetMerges,
                    allowSameNetPlaneMerges,
                  }),
              },
              selection,
            )
            if (plan) break
          }
          if (allSourcePathsAreStaticallyRejected) {
            staticClearanceCache?.set(sourcePathsCacheKey, false)
          }
          if (!plan) {
            orderIsClear = false
            break
          }
          candidatePlans.push(plan)
        }
        if (orderIsClear) return candidatePlans
      }
      if (initialBlockingBusCounts && blockingBusCounts) {
        for (const [busId, count] of blockingBusCounts) {
          const addedBlockerCount =
            count - (initialBlockingBusCounts.get(busId) ?? 0)
          blockingBusCounts.set(
            busId,
            count + addedBlockerCount * skippedOrderCount,
          )
        }
      }
    }
  }

  return null
}

export function selectClearPlanePlan(
  {
    plans,
    isClear,
  }: {
    plans: FanoutRoutePlan[]
    isClear: (plan: FanoutRoutePlan, index: number) => boolean
  },
  selection: {
    remainingPlaneCandidatesToSkip: number
    collectAlternative?: (plan: FanoutRoutePlan) => boolean
  },
): FanoutRoutePlan | undefined {
  for (const [index, plan] of plans.entries()) {
    if (!isClear(plan, index)) continue
    if (selection.remainingPlaneCandidatesToSkip > 0) {
      selection.remainingPlaneCandidatesToSkip--
      continue
    }
    if (selection.collectAlternative && !selection.collectAlternative(plan))
      continue
    return plan
  }
  return undefined
}
