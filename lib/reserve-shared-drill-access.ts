type PortId = string
type Site = number
type Exits = ReadonlyMap<PortId, readonly Site[]>

// Augment the existing assignment instead of claiming the first available
// drill. Two terminals can both have exits but still require the same one.
function assignSite(
  { port, visited }: { port: PortId; visited: Set<Site> },
  context: { choices: Exits; owners: Map<Site, PortId> },
): boolean {
  const { choices, owners } = context
  for (const site of choices.get(port) ?? []) {
    if (visited.has(site)) continue
    visited.add(site)
    const owner = owners.get(site)
    if (owner && !assignSite({ port: owner, visited }, context)) continue
    owners.set(site, port)
    return true
  }
  return false
}

export function reserveSharedDrillAccess({
  choices,
  launching,
}: {
  choices: Exits
  launching: ReadonlySet<PortId>
}): Set<Site> {
  const owners = new Map<Site, PortId>()
  for (const [port, exits] of choices) {
    if (launching.has(port) || exits.length > 2) continue
    assignSite({ port, visited: new Set() }, { owners, choices })
  }
  return new Set(owners.keys())
}

/** Return lost access sites for still-unrouted terminals. Each new site is
 * reserved at most once across all re-plans of the proposed escape. */
export function lostDrillAccess({
  original,
  remaining,
  reserved,
}: {
  original: Exits
  remaining: Exits
  reserved: ReadonlySet<Site>
}): Set<Site> {
  const lost = new Set<Site>()
  const owners = new Map<Site, PortId>()
  const contacts = [...remaining].sort((a, b) => a[1].length - b[1].length)
  for (const [port, exits] of contacts) {
    if (
      assignSite({ port, visited: new Set() }, { owners, choices: remaining })
    )
      continue
    const site = original
      .get(port)
      ?.find(
        (cell) =>
          !exits.includes(cell) && !reserved.has(cell) && !lost.has(cell),
      )
    if (site !== undefined) lost.add(site)
  }
  return lost
}
