import type { ConnectionEscapeJob, EscapeJob } from "./grid-escape-types"

/** Whether a job serves a connection of the request: a signal or a supply
 * pad, not a pad that waits for a later request. */
export function isConnectionJob(job: EscapeJob): job is ConnectionEscapeJob {
  return job.kind !== "reserve" && job.kind !== "door"
}
