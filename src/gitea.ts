import { execFileSync } from "node:child_process"
import type { DangerLike } from "./rules"

type WithShas = DangerLike & {
  github?: { pr?: { base: { sha: string }; head: { sha: string } } }
}

/** Gitea Actions sets GITEA_ACTIONS; Gitea's API lives under `/api/v1`. */
export const isGitea = (env: NodeJS.ProcessEnv = process.env) =>
  env.GITEA_ACTIONS === "true" ||
  /\/api\/v1\/?$/.test(env.DANGER_GITHUB_API_BASE_URL ?? "")

// On Gitea, danger's GitHub platform reads the PR diff from `pulls/{n}/files`,
// which has no `patch` field there, so structuredDiffForFile comes back empty.
// Read each file's diff from the checkout instead (needs `fetch-depth: 0`).
function localDiff(base: string, head: string, file: string) {
  const diff = execFileSync("git", ["diff", `${base}...${head}`, "--", file], {
    encoding: "utf8",
  })
  const lines = diff.split("\n")
  const hunks = lines.slice(lines.findIndex((line) => line.startsWith("@@")))
  const changes = hunks
    .filter((line) => line !== "" && !/^(@@|\\)/.test(line))
    .map((content) => ({
      type: content.startsWith("+")
        ? ("add" as const)
        : content.startsWith("-")
          ? ("del" as const)
          : ("normal" as const),
      content,
    }))
  return { chunks: [{ changes }] }
}

/** Swaps in the local-git diff on Gitea PRs; returns `dsl` unchanged elsewhere. */
export function withGiteaDiffs(
  dsl: WithShas,
  env: NodeJS.ProcessEnv = process.env,
): DangerLike {
  const pr = dsl.github?.pr
  if (!pr || !isGitea(env)) return dsl
  return {
    ...dsl,
    git: {
      ...dsl.git,
      structuredDiffForFile: async (file) =>
        localDiff(pr.base.sha, pr.head.sha, file),
    },
  }
}
