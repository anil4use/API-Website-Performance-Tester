import type { BreakpointConfig, RemoteAgent } from '../types'

export interface AgentSlice {
  nodeId: string
  name: string
  isLocal: boolean
  virtualUsers: number
  targetRps: number
  durationSeconds: number
}

export function evaluateAndSplitLoad(
  config: BreakpointConfig,
  connectedAgents: RemoteAgent[] = []
) {
  const { targetVirtualUsers, targetRequestsPerSecond, burstDurationSeconds, distributedNodes } = config

  // Available nodes: local worker + idle remote agents
  const activeRemoteAgents = connectedAgents.filter(a => a.status === 'idle')
  // Total potential nodes available: 1 (local) + activeRemoteAgents.length
  const totalAvailableNodes = 1 + activeRemoteAgents.length
  // How many nodes we are going to assign: min(distributedNodes, totalAvailableNodes)
  const nodesToUse = Math.max(1, Math.min(distributedNodes, totalAvailableNodes))

  // Calculate slices:
  // If nodesToUse === 1, 100% goes to local node
  // If nodesToUse > 1, 1 slice to local + (nodesToUse - 1) slices to remote agents
  const slices: AgentSlice[] = []

  const perNodeVUs = Math.max(1, Math.floor(targetVirtualUsers / nodesToUse))
  const perNodeRps = Math.max(1, Math.floor(targetRequestsPerSecond / nodesToUse))

  // Local slice
  slices.push({
    nodeId: 'local',
    name: 'Local Worker',
    isLocal: true,
    virtualUsers: perNodeVUs + (targetVirtualUsers - perNodeVUs * nodesToUse), // distribute remainder to local
    targetRps: perNodeRps + (targetRequestsPerSecond - perNodeRps * nodesToUse),
    durationSeconds: burstDurationSeconds,
  })

  // Remote agent slices
  const remoteAgentsToAssign = activeRemoteAgents.slice(0, nodesToUse - 1)
  for (const agent of remoteAgentsToAssign) {
    slices.push({
      nodeId: agent.id,
      name: agent.name || `Remote Agent ${agent.id.slice(0, 6)}`,
      isLocal: false,
      virtualUsers: perNodeVUs,
      targetRps: perNodeRps,
      durationSeconds: burstDurationSeconds,
    })
  }

  return {
    slices,
  }
}
