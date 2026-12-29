# @thelinguist/danger-rules

[Danger](https://danger.systems/js/) is a robot reviewer that runs on every pull request. It catches the small things people forget, like a missing description, a stray `console.log`, a `.only` that silently skips the other tests, or a PR too big to review. It leaves one comment that explains each fix, so human reviewers can focus on the design.

This package is a ready-made set of those checks. It works on GitHub and on Gitea.

## Quick start

**1. Install** (Danger is a peer dependency):

```sh
pnpm add -D danger @thelinguist/danger-rules
bun add -d danger @thelinguist/danger-rules
npm install -D danger @thelinguist/danger-rules
```

**2. Add `dangerfile.ts`** at the repo root:

```ts
import { runDanger } from "@thelinguist/danger-rules"
runDanger()
```

**3. Add `.github/workflows/danger.yml`:**

```yaml
name: Danger
on:
  pull_request:
    types: [opened, synchronize, reopened, edited] # edited: re-run on title/description changes
permissions:
  contents: read
  pull-requests: write # the PR comment
  statuses: write # the commit status (GitHub only)
jobs:
  danger:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0 # the Gitea adapter diffs against the base branch
      - uses: thelinguist/danger-rules@v1
```

The action detects your package manager from the lockfile, installs your dependencies, and runs `danger ci`. You can set these inputs:

- `package-manager`: `pnpm`, `bun` or `npm`.
- `node-version`: the Node.js version. The default is `26`.

For pnpm, set the `packageManager` field in `package.json` (for example, `"packageManager": "pnpm@10.14.0"`).

Open a PR. Danger comments on it, and the job goes red if any rule **fails**. **Warnings** show up only in the comment.

## Rules

| Rule          | Checks                                                                                                                                                                         | Default | Why it matters                                                                | How to fix it                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `description` | The PR description is 10 to 640 characters long.                                                                                                                               | fail    | Reviewers need to know what changed, why, and how it was tested, at a glance. | Write those three things in the description, as a high-level summary. Editing it re-runs Danger.                                         |
| `leftovers`   | No added line in a source file has `console.log(` or a bare `debugger`, and no added line in a test file has `describe.only(`, `it.only(` or `test.only(`.                     | fail    | Debug output ships to users, and `.only` silently skips every other test.     | Delete the line and push. Only added lines count, so existing code doesn't trigger it.                                                   |
| `title`       | The title is a semantic commit message, `type(scope)!: summary`. The scope and `!` are optional, and a `[series 1/3] ` prefix is allowed.                                      | warn    | Squash merges use the title as the commit message.                            | Rename the PR, for example `fix(ui): scroll new item into view`. Types: `feat fix docs chore refactor test ci build perf style revert`.  |
| `baseBranch`  | The PR targets `main`.                                                                                                                                                         | warn    | A wrong base merges your work into the wrong place.                           | Change the base branch. If it's a stacked PR, leave it as is.                                                                            |
| `size`        | The PR changes at most 500 lines: every added line, plus deleted lines only where added lines replace them. A pure deletion counts as 0. The lockfile and `dist/` don't count. | warn    | Big PRs get skimmed instead of reviewed.                                      | Split the PR into a stacked series of smaller PRs, each based on the one before.                                                         |
| `tests`       | If a source file changed, a test file changed too.                                                                                                                             | warn    | Untested changes break later without anyone noticing.                         | Add or update a test next to the code, or explain in the description why no test is needed.                                              |
| `lockfile`    | The lockfile and `package.json` change together.                                                                                                                               | warn    | A stale lockfile installs different versions in CI than on your machine.      | If only the lockfile changed, revert it unless you meant to update. If dependencies changed, run `<pm> install` and commit the lockfile. |

A **source** file matches `**/src/**/*.{ts,tsx,js,jsx}`, but not `*.stories.tsx`, `*.d.ts` or a test. A **test** file matches `**/*.{test,spec}.{ts,tsx,js,jsx}` or `**/__tests__/**`. You can change both, as shown below.

**Known false positive:** `leftovers` reads raw added lines, so a test that has `test.only(` inside a string trips it. Build the string in pieces instead, for example `"test" + ".only("`.

## Configuration

Pass options to `runDanger()`. Each option **replaces** its default. To extend a default instead, spread it:

```ts
import { defaults, runDanger } from "@thelinguist/danger-rules"

runDanger({
  sourceGlobs: [...defaults.sourceGlobs, "apps/cloud/{app,lib,bin}/**/*.ts"],
  testGlobs: [...defaults.testGlobs, "apps/cloud/api-test/**"],
  rules: { baseBranch: "off", size: "fail" }, // the other rules keep their default level
})
```

| Option                 | Default                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `minDescriptionLength` | `10`                                                                                                               |
| `maxDescriptionLength` | `640`                                                                                                              |
| `maxChangedLines`      | `500`                                                                                                              |
| `defaultBranch`        | `"main"`                                                                                                           |
| `packageManager`       | Detected from the lockfile: `pnpm-lock.yaml`, `bun.lock`, `package-lock.json` or `yarn.lock`. npm if there's none. |
| `sizeIgnoreGlobs`      | The detected lockfile and `**/dist/**`                                                                             |
| `sourceGlobs`          | `["**/src/**/*.{ts,tsx,js,jsx}"]`                                                                                  |
| `testGlobs`            | `["**/*.{test,spec}.{ts,tsx,js,jsx}", "**/__tests__/**"]`                                                          |
| `notSourceGlobs`       | `["**/*.stories.tsx", "**/*.d.ts"]`                                                                                |
| `titlePattern`         | The semantic-commit regex described above                                                                          |
| `rules`                | Each rule's level: `"off"`, `"warn"` or `"fail"`. Defaults are in the rules table.                                 |

## Running it locally

```sh
npx danger local --base main
```

- It only checks **committed** changes, so commit first.
- There's no PR locally, so the `description`, `title` and `baseBranch` rules are skipped.
- It exits 0 even when a rule fails, so read the `## Failures` section of the output.

## Gitea

The same workflow works on Gitea Actions. `uses: thelinguist/danger-rules@v1` is fetched from github.com by default. Danger has no Gitea platform, so it talks to Gitea through its GitHub platform. The action points it at `${{ github.api_url }}`.

What's different on Gitea:

- **There's no separate `Danger` commit status.** Gitea doesn't support the `statuses` token scope, so the job's own status is the check. To require it, add `Danger / danger (pull_request)` under **Settings → Branches → Status check patterns**.
- **Gitea's PR API returns no diffs.** This package detects Gitea and reads each file's diff with `git diff` instead. That's why the checkout needs `fetch-depth: 0`.
- **The comment footer shows the PR's oldest commit**, not the newest. It's cosmetic and doesn't affect any rule.

The runner needs `git`, internet access to github.com and your package registry, and a Node.js version the action can install.

## Security

The workflow uses `pull_request`, **never `pull_request_target`**. The job runs code from the PR: your dependencies' install scripts and the `dangerfile.ts`. `pull_request_target` would run a fork's code with a write token it could steal.

The trade-off: on a PR from a fork, Danger gets a read-only token, so it can't post its comment. A failing rule still turns the check red. The fork's author can run `npx danger local --base main` to see what failed.

## License

MIT
