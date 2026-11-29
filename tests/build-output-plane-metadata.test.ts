import { expect, test } from "bun:test"
import { createFanoutOutputIds } from "lib/fanout-output-ids"
import { FanoutSolver } from "lib/fanout-solver"
import { validateOriginalEndpointConnectivity } from "lib/validate-original-endpoint-connectivity"
import { createSingleSignalFanoutFixture } from "./fixtures/create-single-signal-fanout"

test("sequential fanouts retain plane connectivity and link endpoint dogbone vias to endpoint traces", () => {
  const planeFixture = createSingleSignalFanoutFixture({
    direction: "right",
    termination: { type: "plane", layer: "bottom" },
  })
  const planeConnection = planeFixture.simpleRouteJson.connections[0]
  if (!planeConnection) throw new Error("Missing plane connection")
  planeConnection.pointsToConnect[1] = {
    x: 0.65,
    y: 0.35,
    layer: "top",
    pointId: "nearby-terminal",
  }

  const firstSolver = new FanoutSolver(planeFixture.simpleRouteJson, {
    buses: [planeFixture.bus],
    sharedBoundary: planeFixture.simpleRouteJson.bounds,
    escapeLayers: ["top", "bottom"],
    allowBlindAndBuriedVias: false,
  })
  firstSolver.solve()
  const firstOutput = firstSolver.getOutputSimpleRouteJson()

  const outputIds = createFanoutOutputIds({
    connectionName: "SIGNAL",
    sourcePointIndex: 0,
  })
  const endpointViaObstacle = firstOutput.obstacles.find(
    (obstacle) => obstacle.obstacleId === outputIds.planeEndpointViaObstacleId,
  )
  expect(endpointViaObstacle?.connectedTo).toEqual([
    "SIGNAL",
    outputIds.planeEndpointTraceId,
  ])

  const secondFixture = createSingleSignalFanoutFixture({
    direction: "left",
  })
  const shiftedObstacles = secondFixture.simpleRouteJson.obstacles.map(
    (obstacle) => ({
      ...obstacle,
      obstacleId: `u2:${obstacle.obstacleId}`,
      componentId: "u2",
      center: { x: obstacle.center.x + 5, y: obstacle.center.y },
      connectedTo: obstacle.connectedTo.map((entry) =>
        entry === "SIGNAL" ? "SIG_0" : `u2:${entry}`,
      ),
    }),
  )
  const shiftedConnections = secondFixture.simpleRouteJson.connections.map(
    (connection) => ({
      ...connection,
      name: "SIG_0",
      pointsToConnect: connection.pointsToConnect.map((point) => ({
        ...point,
        x: point.x + 5,
        ...(point.pointId ? { pointId: `u2:${point.pointId}` } : {}),
        ...(point.pcb_port_id
          ? { pcb_port_id: `u2:${point.pcb_port_id}` }
          : {}),
      })),
    }),
  )

  const secondSolver = new FanoutSolver(
    {
      ...firstOutput,
      bounds: { minX: -2, maxX: 8, minY: -2, maxY: 2 },
      obstacles: [...firstOutput.obstacles, ...shiftedObstacles],
      connections: shiftedConnections,
    },
    {
      buses: [
        {
          ...secondFixture.bus,
          busId: "BUS_U2",
          sourceComponentId: "u2",
          connectionNames: ["SIG_0"],
        },
      ],
      sharedBoundary: {
        minX: secondFixture.simpleRouteJson.bounds.minX + 5,
        maxX: secondFixture.simpleRouteJson.bounds.maxX + 5,
        minY: secondFixture.simpleRouteJson.bounds.minY,
        maxY: secondFixture.simpleRouteJson.bounds.maxY,
      },
      escapeLayers: ["bottom"],
      allowBlindAndBuriedVias: false,
    },
  )
  secondSolver.solve()
  const secondOutput = secondSolver.getOutputSimpleRouteJson()

  expect(secondOutput.fanoutPlaneConnectivity).toEqual([
    { connectionName: "SIGNAL", layer: "bottom" },
  ])
  expect(
    validateOriginalEndpointConnectivity({
      inputSrj: planeFixture.simpleRouteJson,
      routedSrj: secondOutput,
    }).valid,
  ).toBe(true)
})
