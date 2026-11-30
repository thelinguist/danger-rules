import { afterEach, describe, expect, it, vi } from "vitest"
import { defaults, runDanger } from "./index"

function stubDanger(pr: { title: string; body: string }) {
  let scheduled: Promise<void> | undefined
  const fail = vi.fn()
  const warn = vi.fn()
  vi.stubGlobal("fail", fail)
  vi.stubGlobal("warn", warn)
  vi.stubGlobal("schedule", (fn: () => Promise<void>) => {
    scheduled = fn()
  })
  vi.stubGlobal("danger", {
    git: {
      modified_files: [],
      created_files: [],
      deleted_files: [],
      structuredDiffForFile: async () => null,
      JSONDiffForFile: async () => ({}),
    },
    github: {
      pr: { ...pr, base: { ref: "main", sha: "a" }, head: { sha: "b" } },
    },
  })
  vi.stubEnv("GITEA_ACTIONS", "")
  return { fail, warn, done: () => scheduled }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("runDanger", () => {
  it("reports each finding with fail() or warn()", async () => {
    const { fail, warn, done } = stubDanger({ title: "stuff", body: "" })
    runDanger()
    await done()
    expect(fail).toHaveBeenCalledWith(
      expect.stringContaining("add a PR description"),
    )
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"stuff"'))
  })

  it("passes options through", async () => {
    const { fail, warn, done } = stubDanger({ title: "stuff", body: "" })
    runDanger({ rules: { description: "off", title: "off" } })
    await done()
    expect(fail).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })

  it("exports the defaults", () => {
    expect(defaults.maxChangedLines).toBe(500)
  })
})
