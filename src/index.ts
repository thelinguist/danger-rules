import { withGiteaDiffs } from "./gitea"
import { runRules, type UserOptions } from "./rules"

export { defaults } from "./rules"
export type {
  Level,
  Options,
  PackageManager,
  RuleName,
  UserOptions,
} from "./rules"

/** Call from a dangerfile: runs every rule and reports each finding. */
export function runDanger(options?: UserOptions) {
  // Importing "danger" throws: Danger strips that import from the dangerfile
  // and puts its DSL on the global scope instead, so read it from there.
  const { danger, fail, schedule, warn } =
    globalThis as unknown as typeof import("danger")
  schedule(async () => {
    const findings = await runRules(withGiteaDiffs(danger), options)
    for (const { level, message } of findings) {
      if (level === "fail") fail(message)
      else warn(message)
    }
  })
}
