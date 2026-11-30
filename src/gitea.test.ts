import { execFileSync } from "node:child_process"
import { describe, expect, it, vi } from "vitest"
import { isGitea, withGiteaDiffs } from "./gitea"
import { runRules } from "./rules"

vi.mock("node:child_process", () => ({ execFileSync: vi.fn() }))

const GIT_DIFF = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,3 @@
 const a = 1
-const b = 2
+const b = 3
@@ -10,2 +10,3 @@ function f() {
   return a
+  console.log(b)
\\ No newline at end of file
`

const GITEA = { GITEA_ACTIONS: "true" }
const pr = {
  title: "feat: x",
  body: "A long enough description.",
  base: { ref: "main", sha: "base" },
  head: { sha: "head" },
}
const dsl = {
  git: {
    modified_files: ["src/a.ts", "src/a.test.ts"],
    created_files: [],
    deleted_files: [],
    // What danger's GitHub platform returns on Gitea: no patch, no diff.
    structuredDiffForFile: async () => null,
    JSONDiffForFile: async () => ({}),
  },
  github: { pr },
}

describe("isGitea", () => {
  it.each([
    [{ GITEA_ACTIONS: "true" }, true],
    [{ DANGER_GITHUB_API_BASE_URL: "https://git.example.com/api/v1" }, true],
    [
      {
        GITHUB_ACTIONS: "true",
        DANGER_GITHUB_API_BASE_URL: "https://api.github.com",
      },
      false,
    ],
    [{}, false],
  ])("%j → %s", (env, expected) => {
    expect(isGitea(env)).toBe(expected)
  })
})

describe("withGiteaDiffs", () => {
  it("stays off on GitHub and under danger local", () => {
    expect(withGiteaDiffs(dsl, {})).toBe(dsl)
    const local = { git: dsl.git }
    expect(withGiteaDiffs(local, GITEA)).toBe(local)
  })

  it("reads the diff from git on Gitea", async () => {
    vi.mocked(execFileSync).mockReturnValue(GIT_DIFF)
    const diff = await withGiteaDiffs(dsl, GITEA).git.structuredDiffForFile(
      "src/a.ts",
    )
    expect(execFileSync).toHaveBeenCalledWith(
      "git",
      ["diff", "base...head", "--", "src/a.ts"],
      { encoding: "utf8" },
    )
    expect(diff).toEqual({
      chunks: [
        {
          changes: [
            { type: "normal", content: " const a = 1" },
            { type: "del", content: "-const b = 2" },
            { type: "add", content: "+const b = 3" },
            { type: "normal", content: "   return a" },
            { type: "add", content: "+  console.log(b)" },
          ],
        },
      ],
    })
  })

  it("returns no changes for an empty diff", async () => {
    vi.mocked(execFileSync).mockReturnValue("")
    const diff = await withGiteaDiffs(dsl, GITEA).git.structuredDiffForFile(
      "src/a.ts",
    )
    expect(diff).toEqual({ chunks: [{ changes: [] }] })
  })

  it("lets the diff rules fire on Gitea", async () => {
    vi.mocked(execFileSync).mockImplementation((_git, args) =>
      (args as string[]).includes("src/a.ts") ? GIT_DIFF : "",
    )
    expect(await runRules(dsl)).toEqual([])
    expect(await runRules(withGiteaDiffs(dsl, GITEA))).toEqual([
      {
        level: "fail",
        message: "`src/a.ts` adds a `console.log`. Remove it before merging.",
      },
    ])
  })
})
