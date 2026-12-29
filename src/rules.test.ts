import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  checkBaseBranch,
  checkDescription,
  checkLeftovers,
  checkLockfile,
  checkSize,
  checkTests,
  checkTitle,
  defaults,
  detectPackageManager,
  resolveOptions,
  runRules,
  type DangerLike,
  type UserOptions,
} from "./rules"

type Diff = { add?: string[]; del?: string[] }
type MockOptions = {
  modified?: Record<string, Diff>
  created?: Record<string, Diff>
  deleted?: Record<string, Diff>
  json?: Record<string, Record<string, unknown>>
  pr?: { title?: string; body?: string | null; base?: string } | null
}

const GOOD_PR = {
  title: "feat(ui): add a thing",
  body: "Adds the thing, verified with unit tests.",
  base: "main",
}

function mockDanger(options: MockOptions = {}): DangerLike {
  const { modified = {}, created = {}, deleted = {}, json = {} } = options
  const diffs = { ...modified, ...created, ...deleted }
  const pr = options.pr === null ? undefined : { ...GOOD_PR, ...options.pr }
  const toChanges = (type: "add" | "del", lines: string[] = []) =>
    lines.map((line) => ({
      type,
      content: `${type === "add" ? "+" : "-"}${line}`,
    }))
  return {
    git: {
      modified_files: Object.keys(modified),
      created_files: Object.keys(created),
      deleted_files: Object.keys(deleted),
      structuredDiffForFile: async (file) => {
        const diff = diffs[file]
        if (!diff) return null
        const changes = [
          ...toChanges("del", diff.del),
          ...toChanges("add", diff.add),
        ]
        return { chunks: [{ changes }] }
      },
      JSONDiffForFile: async (file) => json[file] ?? {},
    },
    github: pr && {
      pr: { title: pr.title, body: pr.body, base: { ref: pr.base } },
    },
  }
}

const pnpm = resolveOptions({ packageManager: "pnpm" })
/** whyo4's config: the defaults extended with its non-`src` folders. */
const whyo4 = resolveOptions({
  packageManager: "pnpm",
  sourceGlobs: [...defaults.sourceGlobs, "apps/cloud/{app,lib,bin}/**/*.ts"],
  testGlobs: [
    ...defaults.testGlobs,
    "apps/cloud/api-test/**",
    "packages/e2e/**",
  ],
})

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`)
const files = (...paths: string[]) =>
  Object.fromEntries(paths.map((path) => [path, {}]))

function expectOne(messages: string[], message: string | RegExp) {
  expect(messages).toHaveLength(1)
  expect(messages[0]).toMatch(message)
}

describe("options", () => {
  const dirWith = (...lockfiles: string[]) => {
    const dir = mkdtempSync(join(tmpdir(), "danger-rules-"))
    for (const lockfile of lockfiles) writeFileSync(join(dir, lockfile), "")
    return dir
  }

  it.each([
    ["pnpm-lock.yaml", "pnpm"],
    ["bun.lock", "bun"],
    ["package-lock.json", "npm"],
    ["yarn.lock", "yarn"],
  ])("detects %s as %s", (lockfile, packageManager) => {
    expect(detectPackageManager(dirWith(lockfile))).toBe(packageManager)
  })

  it("falls back to npm, and prefers pnpm when there are several", () => {
    expect(detectPackageManager(dirWith())).toBe("npm")
    expect(detectPackageManager(dirWith("bun.lock", "pnpm-lock.yaml"))).toBe(
      "pnpm",
    )
  })

  it("detects this repo's own lockfile for the defaults", () => {
    expect(defaults.packageManager).toBe("bun")
    expect(defaults.sizeIgnoreGlobs).toEqual(["**/bun.lock", "**/dist/**"])
  })

  it("replaces a default, or extends it when spread", () => {
    expect(resolveOptions({ sourceGlobs: ["lib/**"] }).sourceGlobs).toEqual([
      "lib/**",
    ])
    expect(whyo4.sourceGlobs).toEqual([
      "**/src/**/*.{ts,tsx,js,jsx}",
      "apps/cloud/{app,lib,bin}/**/*.ts",
    ])
  })

  it("derives the size-ignore lockfile from the package manager", () => {
    expect(pnpm.sizeIgnoreGlobs).toEqual(["**/pnpm-lock.yaml", "**/dist/**"])
  })

  it("merges rule levels per rule", () => {
    const { rules } = resolveOptions({ rules: { title: "off", size: "fail" } })
    expect(rules).toEqual({ ...defaults.rules, title: "off", size: "fail" })
  })
})

describe("PR metadata rules", () => {
  it.each([checkDescription, checkTitle, checkBaseBranch])(
    "%o passes a good PR and is skipped without PR metadata (danger local)",
    async (rule) => {
      expect(await rule(mockDanger(), pnpm)).toEqual([])
      expect(await rule(mockDanger({ pr: null }), pnpm)).toEqual([])
    },
  )

  it.each([null, "", "   ", "wip"])("fails on description %j", async (body) => {
    const messages = await checkDescription(mockDanger({ pr: { body } }), pnpm)
    expectOne(messages, "add a PR description")
  })

  it("passes a description at the max length and fails one over it", async () => {
    const at = mockDanger({ pr: { body: "a".repeat(640) } })
    expect(await checkDescription(at, pnpm)).toEqual([])
    const over = mockDanger({ pr: { body: "a".repeat(641) } })
    expectOne(await checkDescription(over, pnpm), "641 characters")
    const custom = resolveOptions({ maxDescriptionLength: 1000 })
    expect(await checkDescription(over, custom)).toEqual([])
  })

  it.each([
    "fix: better notifs on ws",
    "feat(ui): Modals, more button variants",
    "[cdk-identity 1/4] docs: audit whyo4 auth",
    "refactor!: drop v1 api",
  ])("passes title %j", async (title) => {
    expect(await checkTitle(mockDanger({ pr: { title } }), pnpm)).toEqual([])
  })

  it.each(["fix/idle-websocket", "Update stuff", "feat:missing space"])(
    "warns on title %j",
    async (title) => {
      expectOne(await checkTitle(mockDanger({ pr: { title } }), pnpm), title)
    },
  )

  it("warns when targeting a branch other than the default", async () => {
    const danger = mockDanger({ pr: { base: "feature/cdk-identity" } })
    expectOne(await checkBaseBranch(danger, pnpm), "`feature/cdk-identity`")
    const develop = resolveOptions({ defaultBranch: "develop" })
    expectOne(await checkBaseBranch(mockDanger(), develop), "not `develop`")
  })
})

describe("checkSize", () => {
  it("passes at the limit and ignores the lockfile", async () => {
    const danger = mockDanger({
      modified: {
        "a.ts": { add: lines(pnpm.maxChangedLines - 10), del: lines(10) },
        "pnpm-lock.yaml": { add: lines(5000) },
      },
    })
    expect(await checkSize(danger, pnpm)).toEqual([])
  })

  it("warns over the limit, counting created and deleted files", async () => {
    const danger = mockDanger({
      modified: { "a.ts": { add: lines(200) } },
      created: { "b.ts": { add: lines(200) } },
      deleted: { "c.ts": { del: lines(101) } },
    })
    expectOne(
      await checkSize(danger, pnpm),
      "adds 400 and deletes 101 lines (lockfiles excluded), which counts as 501",
    )
  })

  it.each([
    [30, 900],
    [0, 1200],
  ])("passes mostly-deletion PRs (+%i -%i)", async (add, del) => {
    const danger = mockDanger({
      modified: { "a.ts": { add: lines(add), del: lines(del) } },
    })
    expect(await checkSize(danger, pnpm)).toEqual([])
  })

  it("counts a rewrite's deletions", async () => {
    const danger = mockDanger({
      modified: { "a.ts": { add: lines(400) } },
      deleted: { "old.ts": { del: lines(400) } },
    })
    expectOne(await checkSize(danger, pnpm), "which counts as 800")
  })
})

describe("checkTests", () => {
  it.each([
    ["apps/ui/src/hooks/useLists.ts", "apps/ui/src/hooks/useLists.test.ts"],
    ["src/index.js", "src/__tests__/index.js"],
    ["README.md", "apps/ui/src/Button.stories.tsx", "src/types.d.ts"],
  ])("passes on %j", async (...paths) => {
    const danger = mockDanger({ modified: files(...paths) })
    expect(await checkTests(danger, pnpm)).toEqual([])
  })

  it("warns when source changes without tests", async () => {
    const danger = mockDanger({
      modified: files("src/rules.ts"),
      created: files("packages/lambda-middleware/src/new.tsx"),
    })
    const listed = "(src/rules.ts, packages/lambda-middleware/src/new.tsx)"
    expectOne(await checkTests(danger, pnpm), listed)
  })

  it("uses extended globs (whyo4)", async () => {
    const source = files("apps/cloud/app/service/list.ts")
    expect(await checkTests(mockDanger({ modified: source }), pnpm)).toEqual([])
    expectOne(await checkTests(mockDanger({ modified: source }), whyo4), "list")
    const withTest = { ...source, ...files("apps/cloud/api-test/auth.ts") }
    const danger = mockDanger({ modified: withTest })
    expect(await checkTests(danger, whyo4)).toEqual([])
  })
})

describe("checkLockfile", () => {
  it.each([
    ["apps/ui/package.json", "pnpm-lock.yaml"],
    ["pnpm-workspace.yaml", "pnpm-lock.yaml"],
    ["package.json"], // scripts-only change, see json below
    ["a.ts"],
  ])("passes on %j", async (...paths) => {
    const json = { "package.json": { scripts: {} } }
    const danger = mockDanger({ modified: files(...paths), json })
    expect(await checkLockfile(danger, pnpm)).toEqual([])
  })

  it("warns when dependencies change without the lockfile", async () => {
    const danger = mockDanger({
      modified: files("apps/ui/package.json"),
      json: { "apps/ui/package.json": { devDependencies: {}, scripts: {} } },
    })
    const message =
      /`apps\/ui\/package.json` changed devDependencies but `pnpm-lock.yaml` didn't\. Run `pnpm install`/
    expectOne(await checkLockfile(danger, pnpm), message)
  })

  it("warns when the lockfile changes on its own", async () => {
    const danger = mockDanger({ modified: files("pnpm-lock.yaml") })
    expectOne(
      await checkLockfile(danger, pnpm),
      "without any `package.json` change",
    )
  })

  it("uses the package manager's lockfile, keys and command", async () => {
    const bun = resolveOptions({ packageManager: "bun" })
    const json = { "package.json": { pnpm: {} } }
    const pnpmKeyOnly = mockDanger({ modified: files("package.json"), json })
    expect(await checkLockfile(pnpmKeyOnly, bun)).toEqual([])
    expectOne(
      await checkLockfile(mockDanger({ modified: files("bun.lock") }), bun),
      "`bun.lock` changed",
    )
    const npm = resolveOptions({ packageManager: "npm" })
    const deps = { "package.json": { dependencies: {} } }
    const danger = mockDanger({ modified: files("package.json"), json: deps })
    expectOne(await checkLockfile(danger, npm), "Run `npm install`")
    // pnpm-workspace.yaml is only a manifest for pnpm
    const workspace = mockDanger({ modified: files("pnpm-workspace.yaml") })
    expect(await checkLockfile(workspace, npm)).toEqual([])
  })
})

describe("checkLeftovers", () => {
  it("passes on clean additions, removed debug code and scripts", async () => {
    const danger = mockDanger({
      modified: {
        "apps/ui/src/App.tsx": {
          add: ["const x = 1", "// the debugger panel"],
          del: ["console.log(x)", "debugger"],
        },
        "apps/ui/src/App.test.tsx": { add: ["it('works', () => {})"] },
        "apps/cloud/scripts/seed-env.ts": { add: ["console.log(1)"] },
      },
    })
    expect(await checkLeftovers(danger, pnpm)).toEqual([])
  })

  it("fails on console.log and debugger in source", async () => {
    const file = "apps/api/src/service/list.ts"
    const add = ["  console.log(list)", "  debugger;"]
    expect(
      await checkLeftovers(mockDanger({ created: { [file]: { add } } }), pnpm),
    ).toEqual([
      `\`${file}\` adds a \`console.log\`. Remove it before merging.`,
      `\`${file}\` adds a \`debugger\` statement. Remove it before merging.`,
    ])
  })

  it("fails on focused tests", async () => {
    const danger = mockDanger({
      modified: {
        "packages/e2e/tests/live.spec.ts": { add: ["test.only('x')"] },
      },
    })
    expectOne(await checkLeftovers(danger, pnpm), "a focused test (`.only(`)")
  })
})

describe("runRules", () => {
  const messy = mockDanger({
    pr: { title: "stuff", body: "", base: "dev" },
    modified: { "apps/ui/src/App.tsx": { add: ["console.log(1)"] } },
  })
  const levels = async (options?: UserOptions) =>
    (await runRules(messy, options)).map((finding) => finding.level).sort()

  it("returns nothing for a clean PR", async () => {
    expect(await runRules(mockDanger())).toEqual([])
  })

  it("collects findings from every rule at its default level", async () => {
    expect(await levels()).toEqual(["fail", "fail", "warn", "warn", "warn"])
  })

  it("skips rules that are off and uses the configured levels", async () => {
    const rules = { leftovers: "off", tests: "off", title: "fail" } as const
    expect(await levels({ rules })).toEqual(["fail", "fail", "warn"])
  })
})
