import type { FanoutRoutePlan, PreparedConnection } from "../types"
import { addAlternative } from "./boundary-routing-context"
import { buildPlan } from "./build-plan"
import { getConnectionOrders, getConnectionRank } from "./connection-order"
import {
  busUsesCoordinatedWindingChannel,
  getCornerSide,
  getLocalCornerSide,
} from "./directions"
import { getStaticallyRejectedIndexes } from "./get-statically-rejected-indexes"
import { keepFirstDistinctTracks } from "./keep-first-distinct-tracks"
import { planIsClear } from "./plan-clearance"
import {
  getLegacyPreferredTrack,
  getPreferredTrack,
  getTrackCandidates,
  type TrackCandidate,
} from "./track-candidates"
import type { RouteBusBoundaryContext, ViaHandedness } from "./types"

/**
 * A connection's track candidates depend only on the connection, the end the
 * search starts from and the context, which does not change while its search
 * runs. They are built on the first visit and reused by every later one.
 */
function getSearchTrackCandidates({
  context,
  preparedConnection,
  startAtSource,
}: {
  context: RouteBusBoundaryContext
  preparedConnection: PreparedConnection
  startAtSource: boolean
}): TrackCandidate[] {
  const { trackCandidatesByConnection } = context
  let byStart = trackCandidatesByConnection.get(preparedConnection)
  if (!byStart) {
    byStart = new Map()
    trackCandidatesByConnection.set(preparedConnection, byStart)
  }
  const cached = byStart.get(startAtSource)
  if (cached) return cached
  const {
    bus,
    targetUsesVia,
    interstitialEscape,
    compactBusTracks,
    traceWidth,
    viaDiameter,
    clearance,
  } = context
  const preferredTracks = [
    getPreferredTrack({
      bus,
      connection: preparedConnection,
      traceWidth,
    }),
    getLegacyPreferredTrack({
      bus,
      connection: preparedConnection,
      targetUsesVia,
      interstitialEscape,
      compactBusTracks,
      traceWidth,
      viaDiameter,
      clearance,
    }),
  ].filter(
    (track, index, tracks) =>
      tracks.findIndex((candidate) => Math.abs(candidate - track) < 1e-9) ===
      index,
  )
  const allTrackCandidates = preferredTracks.flatMap((preferredTrack) =>
    getTrackCandidates({
      bus,
      connection: preparedConnection,
      preferredTrack,
      traceWidth,
      clearance,
      includePadGapMidpoints: startAtSource,
    }),
  )
  const trackCandidates = keepFirstDistinctTracks(allTrackCandidates)
  byStart.set(startAtSource, trackCandidates)
  return trackCandidates
}

const searchConnectionOrders = (
  context: RouteBusBoundaryContext,
  { startAtSource = false }: { startAtSource?: boolean } = {},
): void => {
  for (const viaHandedness of context.viaHandednesses) {
    for (const connectionOrder of getConnectionOrders(context.bus)) {
      searchConnectionOrder(
        {
          connectionOrder,
          viaHandedness,
          connectionIndex: 0,
          candidatePlans: [],
          startAtSource,
        },
        context,
      )
      if (context.alternatives.length >= context.maxAlternatives) return
    }
  }
}

export function routeAnalyticBoundaryAlternatives(
  context: RouteBusBoundaryContext,
): void {
  // The analytic fallback cannot replace an explicit source prefix or occupy
  // a future hard reservation after reservation-aware winding has failed.
  if (
    context.viaMinimalOnly ||
    context.fixedViaPointsByConnectionIndex ||
    context.sourceEscapePaths ||
    context.reservedVias.length > 0
  )
    return

  searchConnectionOrders(context)
  const sourceTrackIsGuided =
    Boolean(getCornerSide(context.bus) || getLocalCornerSide(context.bus)) ||
    busUsesCoordinatedWindingChannel(context.bus)
  if (
    context.alternatives.length > 0 ||
    context.targetUsesVia ||
    sourceTrackIsGuided
  )
    return

  // A same-layer trace can turn at the pad when the ordinary escape is blocked.
  searchConnectionOrders(context, { startAtSource: true })
}

export function searchConnectionOrder(
  {
    connectionOrder,
    viaHandedness,
    connectionIndex,
    candidatePlans,
    startAtSource = false,
  }: {
    connectionOrder: PreparedConnection[]
    viaHandedness: ViaHandedness
    connectionIndex: number
    candidatePlans: FanoutRoutePlan[]
    startAtSource?: boolean
  },
  context: RouteBusBoundaryContext,
): void {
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
    allowBlindAndBuriedVias,
    allowSameNetMerges,
    fixedBoundaryTracksByConnectionIndex,
    cornerBandTargetTrackOffset,
    exitAxis,
    interstitialEscape,
    cornerLaneOffsets,
    alternatives,
    maxAlternatives,
  } = context

  if (alternatives.length >= maxAlternatives) return
  if (connectionIndex >= connectionOrder.length) {
    addAlternative(candidatePlans, context)
    return
  }

  const preparedConnection = connectionOrder[connectionIndex]!
  const connectionRank = getConnectionRank(bus, preparedConnection)
  const trackCandidates = getSearchTrackCandidates({
    context,
    preparedConnection,
    startAtSource,
  })
  // The track index comes last, so every track of this visit shares the rest.
  const tracksCacheKey = `boundary:${startAtSource}:${bus.busId}:${bus.direction}:${targetLayer}:${preparedConnection.connectionIndex}:${viaHandedness}:${bus.exitEdge ?? "legacy"}:${cornerLaneOffsets.exit}:${cornerLaneOffsets.localChannel}:${cornerLaneOffsets.boundaryChannel}:${cornerBandTargetTrackOffset ?? 0}:${fixedBoundaryTracksByConnectionIndex?.get(preparedConnection.connectionIndex) ?? "default"}`
  const rejectedTracks =
    staticClearanceCache &&
    getStaticallyRejectedIndexes(staticClearanceCache, tracksCacheKey)
  for (let trackIndex = 0; trackIndex < trackCandidates.length; trackIndex++) {
    if (rejectedTracks?.[trackIndex]) continue
    const track = trackCandidates[trackIndex]!
    const cacheKey = `${tracksCacheKey}:${trackIndex}`
    if (staticClearanceCache?.get(cacheKey) === false) {
      if (rejectedTracks) rejectedTracks[trackIndex] = true
      continue
    }
    const plan = buildPlan({
      preparedConnection,
      bus,
      targetLayer,
      track: track.value,
      exitAxis,
      layerNames,
      traceWidth,
      viaDiameter,
      viaHoleDiameter,
      viaHandedness,
      interstitialEscape,
      spreadLaneIndex: Math.min(
        connectionRank,
        bus.connections.length - connectionRank - 1,
      ),
      cornerExitLaneOffset: cornerLaneOffsets.exit,
      cornerLocalChannelLaneOffset: cornerLaneOffsets.localChannel,
      cornerBoundaryChannelLaneOffset: cornerLaneOffsets.boundaryChannel,
      clearance,
      terminateAtVia: false,
      allowBlindAndBuriedVias,
      initialViaPoint: startAtSource
        ? preparedConnection.sourcePoint
        : undefined,
      cornerBandTargetTrackOffset,
      fixedBoundaryTracksByConnectionIndex,
    })
    if (
      !planIsClear({
        plan,
        otherPlans: [...acceptedPlans, ...candidatePlans],
        staticClearanceCache,
        blockingBusCounts,
        cacheKey,
        srj,
        sharedBoundary: bus.sharedBoundary,
        clearance,
        allowBlindAndBuriedVias,
        allowSameNetMerges,
      })
    ) {
      continue
    }
    searchConnectionOrder(
      {
        connectionOrder,
        viaHandedness,
        connectionIndex: connectionIndex + 1,
        candidatePlans: [...candidatePlans, plan],
        startAtSource,
      },
      context,
    )
    if (alternatives.length >= maxAlternatives) return
    if (maxAlternatives === 1) return
  }
}
