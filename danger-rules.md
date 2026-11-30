# Plan: `@thelinguist/danger-rules`, a public, reusable Danger rule set

## Goal
Pull the Danger PR-check rules out of `thelinguist/whyo4` and into a public GitHub repo, published to npmjs.com. Any repo can then add PR checks with two lines:

```ts
// dangerfile.ts
import { runDanger } from "@thelinguist/danger-rules"
runDanger()
```

whyo4's config ends up as:

```ts
import { defaults, runDanger } from "@thelinguist/danger-rules"
runDanger({
  sourceGlobs: [...defaults.sourceGlobs, "apps/cloud/{app,lib,bin}/**/*.ts"],
  testGlobs: [...defaults.testGlobs, "apps/cloud/api-test/**", "packages/e2e/**"],
})
```

## Source material (read first)
Gitea `thelinguist/whyo4`, at $GITEA_URL. noctilumad has push access. Clone with the token header, as described in skill gitea-codebase.
- `packages/danger-rules/src/rules.ts` and `rules.test.ts` on `main`: the 7 rules and their tests (444 lines).
- `dangerfile.ts` on branch `ci/danger` (PR #23): the glue code and the **Gitea diff adapter**. Gitea's `pulls/{n}/files` returns no `patch`, so the adapter reads each file's diff with `git diff base...head` (the CI checkout needs `fetch-depth: 0`).
- `.github/workflows/danger.yml` on `ci/danger`: the working workflow. It drives Gitea through Danger's GitHub platform with `DANGER_GITHUB_API_BASE_URL=${{ github.api_url }}`. Read its comments on token permissions and fork PRs.
- PR #23's description: the Gitea differences. There's no separate commit status, and the job status is the check. The comment footer shows the oldest sha, which is cosmetic.
- Branch `docs/danger` (PR #27): the rule docs, which are the starting point for the README's rules table.

## Decisions already made (don't revisit)
- **Hosting:** source code in a public GitHub repo `thelinguist/danger-rules`. The npm package goes to **npmjs.com**, not GitHub Packages, because GitHub Packages needs an auth token even for public installs.
- **API:** one entry point, `runDanger(options?)`, plus an exported `defaults` object.
  - Options *replace* the defaults. To extend one, spread it: `[...defaults.sourceGlobs, ...]`.
  - `danger` is a **peerDependency**.
- **Defaults** are what the whyo4 values become once the repo-specific parts are removed:

  | Option | Default |
  |---|---|
  | `minDescriptionLength` | 10 |
  | `maxChangedLines` | 500 |
  | `defaultBranch` | `"main"` |
  | `packageManager` | auto-detected from the lockfile in the checkout: `pnpm-lock.yaml`, `bun.lock`, `package-lock.json` or `yarn.lock`. It decides the lockfile name, the manifest globs (`pnpm-workspace.yaml` only for pnpm), the dependency keys (the `pnpm` key only for pnpm), and the install command quoted in messages. |
  | `sizeIgnoreGlobs` | the detected lockfile plus `**/dist/**` |
  | `sourceGlobs` | `**/src/**/*.{ts,tsx,js,jsx}` |
  | `testGlobs` | `**/*.{test,spec}.{ts,tsx,js,jsx}`, `**/__tests__/**` |
  | `notSourceGlobs` | `**/*.stories.tsx`, `**/*.d.ts` |
  | title check | the current conventional-commit regex, which allows an optional `[series n/m] ` prefix |
  | `rules` | `{ description, title, baseBranch, size, tests, lockfile, leftovers }`, each `"off" \| "warn" \| "fail"`. The defaults are the current levels. |

- **Gitea adapter:** built in. It turns on only when running in CI against Gitea (detect it from `GITEA_ACTIONS` or the API URL) and stays off on GitHub and under `danger local`.
- **Workflow reuse:** a **composite action** in the same repo (`action.yml` at the root). Gitea Actions resolves `uses: thelinguist/danger-rules@v1` from github.com by default, so the same line works on GitHub and on the Gitea runner.
  - Inputs: `package-manager` (pnpm | bun | npm, default auto), `node-version` (default 26).
  - The action installs dependencies and runs `danger ci` with the GitHub-platform env vars.
  - The caller's workflow still owns the `on:`, `permissions:` and `actions/checkout` (with `fetch-depth: 0`) parts. Document a copy-paste workflow of about 10 lines.
  - Keep plain `pull_request`. Never use `pull_request_target`, and document why: fork PRs run untrusted code.
- **Toolchain:** follow skill **code-in-js** (new project):
  - Bun for package management and scripts; Vitest with a 90% coverage threshold; ESLint and Prettier; semantic commits.
  - CI on GitHub Actions: lint, format check, typecheck, tests.
  - Publish compiled ESM plus `.d.ts` files (`dist/`) so consumers on any runtime can import it. Danger loads dangerfiles through Node.
- **License:** MIT.

## Who does what
- **Bryce must:**
  1. Create the empty GitHub repo `thelinguist/danger-rules` and give `noctilumad` write access.
  2. Own the npm scope: create an npm account or org named `thelinguist`. The name `@thelinguist/danger-rules` was free on 2026-11-29.
  3. Add the `NPM_TOKEN` repo secret (an npm granular automation token).
  4. Push the first release tag himself, or approve it.

  The agent never publishes from its own account and never handles the token.
- **The agent does everything else,** through PRs.

## PR plan (one small PR at a time; stop for review after each one)
Each PR passes lint, format, typecheck and tests on its own, stays under about 600 changed lines (lockfiles excluded), and has a description covering what changed, the local check results, and the open decisions.

1. **PR 1, `thelinguist/danger-rules`: scaffold and rules.**
   - Bun project, tooling, and GitHub CI.
   - Port `rules.ts` and its tests. Turn the constants into the options and defaults above, add `packageManager` detection, and add the per-rule `off`/`warn`/`fail` switches.
   - Unit-test the option handling: replace vs. spread, detection for each lockfile, and rules switched off.
2. **PR 2: `runDanger` and the Gitea adapter.**
   - The entry point that calls Danger's `schedule`/`warn`/`fail`.
   - Port the diff adapter with unit tests on a canned `git diff` output, plus a test that it stays off outside Gitea.
3. **PR 3: composite action, release workflow and README.**
   - `action.yml`.
   - `release.yml`, triggered by a `v*` tag: builds, runs `npm publish --provenance --access public` with `NPM_TOKEN`, and moves the major tag (`v1`).
   - README (outline below).
   - Validate the action locally with `act` if you can; otherwise say in the PR that it's untested until the first release.
4. **Stop. Bryce publishes v1.0.0.**
5. **PR 4, `thelinguist/whyo4` (Gitea): switch to the package.**
   - Replace `packages/danger-rules` and `dangerfile.ts` with the 5-line config above.
   - Change `danger.yml` to use `thelinguist/danger-rules@v1`.
   - Base the PR on `main` once #23 is merged, or stack it on `ci/danger` if #23 is still open, and say which you did.
   - Prove the result is the same: run `danger local --base main` on a branch that triggers each rule, before and after the switch, and paste both outputs.
   - Update PR #27's docs, or close it, with a pointer to the README.
6. **PR 5, `thelinguist/money-crawler` (Gitea): adopt it.**
   - `bun add -d danger @thelinguist/danger-rules`, add `dangerfile.ts` with `runDanger()`, and add the workflow.
   - Do this only after its existing PRs are merged, or stack it and say so.

## README (for junior developers)
1. **What Danger is and why it helps,** in one short paragraph: a robot reviewer on every PR. It catches the small things people forget (no description, a stray `console.log`, a `.only` that silently skips the other tests, a PR too big to review) and leaves one comment explaining the fix, so human reviewers can focus on the design.
2. **Quick start:** the install command for pnpm, bun and npm; the 2-line dangerfile; the copy-paste workflow.
3. **Rules table:** rule, what it checks, default level, why it matters, **how to fix it**. The fix column matters most to the target reader.
4. **Configuration:** every option with its default, and a "spread to extend" example (the whyo4 config).
5. **Running it locally:** `danger local --base main`.
6. **Gitea:** what works, what differs (no commit status; the job status is the check), and the runner needs.
7. **Security:** why the workflow uses `pull_request` and not `pull_request_target`.

Keep it short: a junior should get it running in 5 minutes.

## Constraints
- Load skills **code-in-js** and **gitea-codebase**.
  - Git identity: noctilumad / noctilumad@users.noreply.local.
  - Pass the token via `-c http.extraHeader`, never in remote URLs.
  - The GitHub token is `GITHUB_TOKEN` (user noctilumad).
- Keep the code straight-line, with no extra abstraction layers. Bryce reads code size as design quality.
- Report the real CI state after each push. The Gitea runner exists now (#23's Danger jobs ran on it), but check it.
- Never print secrets. whyo4's `.env.dev` holds a registration code.
