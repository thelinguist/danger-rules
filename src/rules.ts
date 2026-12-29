import { existsSync } from "node:fs"
import { join, matchesGlob } from "node:path"

// --- Options -----------------------------------------------------------------

export type Level = "off" | "warn" | "fail"
export type RuleName =
  | "description"
  | "title"
  | "baseBranch"
  | "size"
  | "tests"
  | "lockfile"
  | "leftovers"
export type PackageManager = "pnpm" | "bun" | "npm" | "yarn"

export type Options = {
  minDescriptionLength: number
  /** Keeps descriptions a high-level summary. */
  maxDescriptionLength: number
  maxChangedLines: number
  defaultBranch: string
  packageManager: PackageManager
  /** Files whose changes don't count towards the PR size. */
  sizeIgnoreGlobs: string[]
  sourceGlobs: string[]
  testGlobs: string[]
  /** Matches `sourceGlobs` but isn't runtime code. */
  notSourceGlobs: string[]
  titlePattern: RegExp
  rules: Record<RuleName, Level>
}
/** What callers pass: each option replaces its default; `rules` merges per rule. */
export type UserOptions = Partial<Omit<Options, "rules">> & {
  rules?: Partial<Record<RuleName, Level>>
}

const LOCKFILES: Record<PackageManager, string> = {
  pnpm: "pnpm-lock.yaml",
  bun: "bun.lock",
  npm: "package-lock.json",
  yarn: "yarn.lock",
}

/** The first package manager whose lockfile is in `dir`; npm if none is. */
export function detectPackageManager(dir = process.cwd()): PackageManager {
  const found = Object.entries(LOCKFILES).find(([, lockfile]) =>
    existsSync(join(dir, lockfile)),
  )
  return (found?.[0] as PackageManager | undefined) ?? "npm"
}

function defaultsFor(packageManager: PackageManager): Options {
  return {
    minDescriptionLength: 10,
    maxDescriptionLength: 640,
    maxChangedLines: 500,
    defaultBranch: "main",
    packageManager,
    sizeIgnoreGlobs: [`**/${LOCKFILES[packageManager]}`, "**/dist/**"],
    sourceGlobs: ["**/src/**/*.{ts,tsx,js,jsx}"],
    testGlobs: ["**/*.{test,spec}.{ts,tsx,js,jsx}", "**/__tests__/**"],
    notSourceGlobs: ["**/*.stories.tsx", "**/*.d.ts"],
    titlePattern:
      /^(\[[^\]]+\] )?(feat|fix|docs|chore|refactor|test|ci|build|perf|style|revert)(\([\w\-/]+\))?!?: \S/,
    rules: {
      description: "fail",
      title: "warn",
      baseBranch: "warn",
      size: "warn",
      tests: "warn",
      lockfile: "warn",
      leftovers: "fail",
    },
  }
}

/** The defaults for the package manager detected in the current directory. */
export const defaults: Options = defaultsFor(detectPackageManager())

export function resolveOptions(options: UserOptions = {}): Options {
  const base = defaultsFor(options.packageManager ?? detectPackageManager())
  return { ...base, ...options, rules: { ...base.rules, ...options.rules } }
}

const FOCUSED_TEST = /\b(describe|it|test)\.only\(/
const CONSOLE_LOG = /\bconsole\.log\(/
const DEBUGGER = /^\s*debugger;?\s*$/

// --- Types: the slice of Danger's DSL the rules read -------------------------

type Change = { type: "add" | "del" | "normal"; content: string }
export type DangerLike = {
  git: {
    modified_files: string[]
    created_files: string[]
    deleted_files: string[]
    structuredDiffForFile(
      file: string,
    ): Promise<{ chunks: { changes: Change[] }[] } | null>
    JSONDiffForFile(file: string): Promise<Record<string, unknown>>
  }
  /** Absent under `danger local`; PR-metadata rules are skipped then. */
  github?: {
    pr?: { title: string; body: string | null; base: { ref: string } }
  }
}
export type Finding = { level: "fail" | "warn"; message: string }
/** Returns one message per problem found. */
type Rule = (danger: DangerLike, options: Options) => Promise<string[]>

// --- Helpers -----------------------------------------------------------------

const matchesAny = (file: string, globs: string[]) =>
  globs.some((glob) => matchesGlob(file, glob))
const isTest = (file: string, o: Options) => matchesAny(file, o.testGlobs)
const isSource = (file: string, o: Options) =>
  matchesAny(file, o.sourceGlobs) &&
  !matchesAny(file, o.notSourceGlobs) &&
  !isTest(file, o)
const touchedFiles = ({ git }: DangerLike) => [
  ...git.modified_files,
  ...git.created_files,
]

async function changes(danger: DangerLike, file: string) {
  const diff = await danger.git.structuredDiffForFile(file)
  return (diff?.chunks ?? []).flatMap((chunk) => chunk.changes)
}

// --- Rules -------------------------------------------------------------------

export const checkDescription: Rule = async ({ github }, o) => {
  if (!github?.pr) return []
  const length = (github.pr.body ?? "").trim().length
  if (length < o.minDescriptionLength) {
    return [
      "Please add a PR description: what changed, why, and how you verified it.",
    ]
  }
  if (length > o.maxDescriptionLength) {
    return [
      `The PR description is ${length} characters, over the ${o.maxDescriptionLength}-character limit. Keep it a high-level summary: what changed, why, and how you verified it.`,
    ]
  }
  return []
}

export const checkTitle: Rule = async ({ github }, o) => {
  if (!github?.pr || o.titlePattern.test(github.pr.title)) return []
  return [
    `PR title "${github.pr.title}" isn't a semantic commit message. Squash merges use it as the commit, so rename it like \`fix(ui): scroll new item into view\`.`,
  ]
}

export const checkBaseBranch: Rule = async ({ github }, o) => {
  const base = github?.pr?.base.ref
  if (!base || base === o.defaultBranch) return []
  return [
    `This PR targets \`${base}\`, not \`${o.defaultBranch}\`. Ignore this if it's part of a stacked series; otherwise change the base branch.`,
  ]
}

export const checkSize: Rule = async (danger, o) => {
  const files = [...touchedFiles(danger), ...danger.git.deleted_files]
  let added = 0
  let deleted = 0
  for (const file of files) {
    if (matchesAny(file, o.sizeIgnoreGlobs)) continue
    for (const change of await changes(danger, file)) {
      if (change.type === "add") added++
      if (change.type === "del") deleted++
    }
  }
  // Deleted lines only count when added lines replace them: pure removals
  // are skimmed, rewrites have to be compared line by line.
  const counted = added + Math.min(added, deleted)
  if (counted <= o.maxChangedLines) return []
  return [
    `This PR adds ${added} and deletes ${deleted} lines (lockfiles excluded), which counts as ${counted}: over the ${o.maxChangedLines}-line limit. Consider splitting it into a stacked series.`,
  ]
}

export const checkTests: Rule = async (danger, o) => {
  const files = touchedFiles(danger)
  const sources = files.filter((file) => isSource(file, o))
  if (sources.length === 0 || files.some((file) => isTest(file, o))) return []
  return [
    `Source files changed but no tests did (${sources.join(", ")}). Add or update a colocated \`*.test.ts\`, or say in the description why none is needed.`,
  ]
}

export const checkLockfile: Rule = async (danger, o) => {
  const lockfile = LOCKFILES[o.packageManager]
  const manifestGlobs = ["**/package.json"]
  const dependencyKeys = [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
    "packageManager",
  ]
  if (o.packageManager === "pnpm") {
    manifestGlobs.push("pnpm-workspace.yaml")
    dependencyKeys.push("pnpm")
  }
  const files = [...touchedFiles(danger), ...danger.git.deleted_files]
  const hasLockfile = files.includes(lockfile)
  const manifests = files.filter((file) => matchesAny(file, manifestGlobs))
  if (manifests.length === 0 && hasLockfile) {
    return [
      `\`${lockfile}\` changed without any \`package.json\` change. If that's not an intentional dependency update, revert it.`,
    ]
  }
  if (hasLockfile) return []
  const messages: string[] = []
  for (const file of manifests.filter((m) => m.endsWith("package.json"))) {
    const diff = await danger.git.JSONDiffForFile(file)
    const keys = dependencyKeys.filter((key) => key in diff)
    if (keys.length === 0) continue
    messages.push(
      `\`${file}\` changed ${keys.join(", ")} but \`${lockfile}\` didn't. Run \`${o.packageManager} install\` and commit the lockfile.`,
    )
  }
  return messages
}

export const checkLeftovers: Rule = async (danger, o) => {
  const messages: string[] = []
  for (const file of touchedFiles(danger)) {
    const checks: [RegExp, string][] = isTest(file, o)
      ? [[FOCUSED_TEST, "a focused test (`.only(`)"]]
      : isSource(file, o)
        ? [
            [CONSOLE_LOG, "a `console.log`"],
            [DEBUGGER, "a `debugger` statement"],
          ]
        : []
    if (checks.length === 0) continue
    const added = (await changes(danger, file))
      .filter((change) => change.type === "add")
      .map((change) => change.content.slice(1))
    for (const [pattern, what] of checks) {
      if (!added.some((line) => pattern.test(line))) continue
      messages.push(`\`${file}\` adds ${what}. Remove it before merging.`)
    }
  }
  return messages
}

export const RULES: Record<RuleName, Rule> = {
  description: checkDescription,
  title: checkTitle,
  baseBranch: checkBaseBranch,
  size: checkSize,
  tests: checkTests,
  lockfile: checkLockfile,
  leftovers: checkLeftovers,
}

/** Runs every rule that isn't "off", at its configured level. */
export async function runRules(
  danger: DangerLike,
  options: UserOptions = {},
): Promise<Finding[]> {
  const o = resolveOptions(options)
  const results = await Promise.all(
    Object.entries(RULES).map(async ([name, rule]) => {
      const level = o.rules[name as RuleName]
      if (level === "off") return []
      const messages = await rule(danger, o)
      return messages.map((message) => ({ level, message }))
    }),
  )
  return results.flat()
}
