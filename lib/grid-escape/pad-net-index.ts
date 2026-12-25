import { ConnectivityMap } from "connectivity-map"
import type {
  EscapePadShape,
  GridEscapeConnection,
  GridEscapePad,
  NetMemberId,
  NetName,
} from "./grid-escape-types"

/**
 * Which pads, connections and traces of a request are on one net. Two of them
 * are on one net when they name a common id, directly or through others.
 */
export class PadNetIndex {
  private connMap = new ConnectivityMap({})
  private padCountByNet = new Map<NetName, number>()
  private netsWithConnection = new Set<NetName>()

  constructor(params: {
    obstacles: readonly GridEscapePad[]
    connections: readonly GridEscapeConnection[]
  }) {
    const pads = params.obstacles.filter((pad) => pad.connectedTo.length)
    this.connMap.addConnections(pads.map((pad) => [...pad.connectedTo]))
    this.connMap.addConnections(
      params.connections.map((connection) =>
        [
          connection.name,
          connection.source_trace_id,
          ...connection.pointsToConnect.flatMap((point) => [
            point.pcb_port_id,
            point.pointId,
          ]),
        ].filter((id): id is NetMemberId => Boolean(id)),
      ),
    )
    for (const pad of pads) {
      const net = this.getPadNet(pad)!
      this.padCountByNet.set(net, (this.padCountByNet.get(net) ?? 0) + 1)
    }
    for (const connection of params.connections)
      this.netsWithConnection.add(this.getNet(connection.name)!)
  }

  /** The net an id of the request is on; undefined for an id it never names. */
  getNet(id: NetMemberId): NetName | undefined {
    return this.connMap.getNetConnectedToId(id)
  }

  /** The net of a pad; undefined for a pad that names no id. */
  getPadNet(pad: EscapePadShape): NetName | undefined {
    const id = pad.connectedTo?.[0]
    if (id === undefined) return undefined
    return this.getNet(id)
  }

  /** Whether the pad has something to join: its net has another pad or a
   * connection of the request. */
  hasNetToJoin(pad: EscapePadShape): boolean {
    const net = this.getPadNet(pad)
    if (net === undefined) return false
    return (
      (this.padCountByNet.get(net) ?? 0) > 1 || this.netsWithConnection.has(net)
    )
  }

  areOnOneNet(firstId: NetMemberId, secondId: NetMemberId): boolean {
    return this.connMap.areIdsConnected(firstId, secondId)
  }
}
