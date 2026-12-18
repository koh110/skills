# CI Troubleshooting

一般的なtest/lint/type/build failureの診断はここに書かない。logから原因を取り違えやすいpatternだけを置く。

CI auto-fixの試行は最大3回までとし、解消しなければユーザーへ戻します。permission/auth failureの修正としてworkflowの `permissions:` を変更する場合は、auto-fixせずユーザー判断へ戻します。

## Secret-Scanning Failures

**Diagnosis:**
1. Confirm the failed run's exact head SHA and matched file/line. Secret scanners often mask the matched value in logs; redaction proves a rule matched, not that a live credential was exposed.
2. Inspect the exact checked-out tree and trace how the value is used. Distinguish an actual credential from a deliberately synthetic test fixture.
3. If the pull-request workflow tests a synthetic merge commit, verify the command and configuration from that merged tree. A head-only checkout may not contain base-branch scanner configuration or scripts.

**Common fixes:**
- When a test needs a token-shaped fake, construct it at runtime from fragments or repeated characters, and keep tests that prove its shape and redaction behavior.
- Keep the scanner enabled. Do not add broad fixture-path ignores or weaken scanner rules to suppress a false positive; use a narrow exception only when repository policy explicitly permits it.

**Local verification:**
- Run the exact CI scanner command from an isolated PR worktree/checkout that matches the CI tree.
- Before running a repository-wide glob such as `**/*` from a primary checkout, check whether `.worktree/` contains sibling worktrees. Some scanners include those local files and produce unrelated findings; isolate the run rather than converting local contamination into a committed ignore rule.
- When Gitleaks runs from a linked worktree, also inspect which refs the shared Git common directory exposes. Extra local branches or tags can add unrelated history findings; reproduce the CI checkout's ref set in an isolated clone instead of adding exceptions for those commits.
- For a policy-approved exception in `.gitleaks.toml`, keep default rules with `[extend] useDefault = true` and add rule-specific `[[rules.allowlists]]` entries. Use `condition = "AND"` with exact commit SHA(s), anchored path regexes, and `regexTarget = "line"` plus a narrow code-line regex; Gitleaks has no dedicated line-number field. Avoid path-only exceptions, and avoid global commit allowlists because a matching global commit can skip every rule in that commit.
- Run the same Gitleaks version and full-history command against the exact candidate tree with redaction enabled; verify the expected scan count and zero remaining findings. In an isolated scratch repository, also add a synthetic match for the same rule in an allowlisted path under a different commit and confirm it is still detected. Choose a canary that actually matches that rule, and keep its value and raw scanner output out of logs.

## AWS OIDC token validation vs. IAM authorization

When `aws-actions/configure-aws-credentials` reports `The web identity token provided could not be validated`, AWS rejected the web identity token before the action obtained role credentials. Do not treat this as interchangeable with `Not authorized to perform sts:AssumeRoleWithWebIdentity`, which points to a role authorization/trust mismatch.

1. Verify the job requests `id-token: write`, the configured audience matches the IAM OIDC provider client ID, and the role trust expects the workflow's issuer and event/subject claims. Use sanitized claim metadata; never print or copy the raw JWT into logs or chat.
2. Read the complete failed step and compare runs for the same head and other revisions. A repeated token-validation error is not evidence that application source or broader role trust is the fix; inspect the authorized AWS OIDC provider/role configuration and runner environment before changing workflow permissions or trust conditions.
3. If those AWS settings are outside the available read-only scope, do not add long-lived credentials, broaden trust, or claim a repository fix. Report the exact failed step and sanitized error, and stop for an authorized infrastructure investigation.
4. Rerun only when evidence supports a transient token/issuer failure; do not blindly retry a repeated validation error.

## Oversized Dependency Cache Restore

**Signatures in logs:**
- A setup/cache step spends most of the job restoring a very large dependency archive, or times out before installation/build begins.

**Diagnosis:**
1. Read the exact cache step logs; distinguish restore duration and archive size from the later install/build time.
2. Inventory every job and workflow using the same cache configuration/key; one workflow may restore the cache independently in multiple jobs.

**Common fixes:**
- Disable caching only in affected jobs when restore cost exceeds a deterministic fresh install.
- Keep the lockfile-based install and required safety flags (for example, `npm ci --ignore-scripts` where required); do not skip installation or weaken script policy.
- Preserve unrelated caches that are not implicated in the failure.

**Verification:**
- Rerun the exact head and verify every affected job, not just the first job edited.
- After removing the bottleneck, inspect all newly reached steps; treat a separate failure as a new root cause and do not blindly retry it.

## Expired Artifacts After Delayed Jobs or Reruns

**Signatures in logs:**
- An artifact download fails although the producing job previously uploaded it successfully.
- The consumer starts after the artifact's retention window, often after a long self-hosted-runner queue or a rerun of only failed jobs.

**Diagnosis:**
1. Compare workflow run attempts and producer/consumer job timestamps; do not assume a successful dependency was rerun.
2. Inspect artifact creation/expiration metadata when available and confirm the download step's run ID.
3. Distinguish the stale-artifact failure from errors in later steps reached after the download succeeds.

**Common fixes:**
- Set artifact retention long enough to cover realistic queue and rerun delays, balancing storage and data sensitivity.
- If an expired run-level artifact cannot be restored by rerunning failed jobs, start a fresh workflow run so the producer creates a fresh artifact; do not blindly repeat the same failed-job rerun.

**Verification:**
- Confirm both upload and download succeed in a fresh run, then inspect any later failure as a separate cause.

## CI pitfall: rebasing onto a newer workspace can activate a base-branch lint failure

When a rebase brings a newly added workspace or base-branch path into a PR's shared lint override, a previously green PR can fail on pre-existing code that is outside the PR's original diff. Confirm the failure on the rebased head, inspect which config change activated the path, and prefer the smallest contract-preserving fix: scope the rule to packages that implement the relevant convention, or add the missing implementation only when the repository's architecture requires it. Do not silently weaken the rule for all packages or claim the old CI result still covers the rebased head. Run the affected workspace's exact CI commands locally, then push and verify the new remote checks.

## CI pitfall: frontend E2Eがschema生成前提のworkspace importを解決できない

フロントエンドE2Eがworkspace内の生成済みschema（例: `schema/src/index`）をimportする場合、依存関係のinstallだけでは生成ファイルが存在せず、CIのVite起動時にimport解決エラーになることがある。ローカルで生成物が残っていると見落としやすい。

安全な修正パターン:

1. E2E jobをクリーンcheckout相当の状態で再現する。
2. `npm install`の後、E2E実行前にschema生成コマンド（例: `npm run build -w schema`）を明示的に実行する。
3. 生成後にPlaywrightを実行し、ローカルでも同じ順序で検証する。
4. schema生成が必要なfrontend CIのpath filterにschemaとworkflowを含め、生成漏れを別PRで見逃さないようにする。

## CI pitfall: dependency-bump PRs that accidentally tighten TypeScript frontend config

In JavaScript/TypeScript monorepos, a dependency-update PR may also change frontend `tsconfig.json` settings such as `strict`, `moduleResolution`, `rootDir`, or DOM libs. When CI starts failing with a very large wave of unrelated frontend type errors immediately after the bump, the safest fix is often to separate configuration tightening from package upgrades.

Safe fix pattern:

1. Inspect the diff for frontend `tsconfig.json` alongside the dependency updates.
2. If the PR intent is dependency refresh rather than a strictness migration, revert the newly tightened `tsconfig` options to the pre-bump settings first (for example removing newly added `strict`, restoring `dom.iterable`, or switching `moduleResolution` back to the previous value).
3. Re-run the exact frontend CI commands locally (for example `npm run build:tsc -w packages/frontend`, `npm run build -w packages/frontend`, `npm run lint -w packages/frontend`).
4. Only start touching application source files if errors remain after the config rollback.
5. Push the minimal config-only fix and confirm the rerun GitHub checks go green.

This avoids turning a package-maintenance PR into a risky cross-cutting type-migration.

## CI pitfall: a newly added `workflow_dispatch` file is not dispatchable before merge

GitHub only receives `workflow_dispatch` events for workflow files that exist on the default branch. A new manual bootstrap workflow added only on a PR/head branch therefore cannot be started with `gh workflow run`, even when passing `--ref <head-branch>`.

Safe pre-merge bootstrap pattern:

1. Reuse the path of an existing manual workflow that is already present on the default branch.
2. Add a temporary typed choice input such as `operation: [deploy, bootstrap]` on the PR branch.
3. Put bootstrap and deploy in separate jobs with explicit `github.ref`, input, and least-privilege job-level `permissions` conditions.
4. Dispatch the existing workflow path with `--ref <head-branch>` and select the bootstrap operation; GitHub resolves the workflow definition from that ref.
5. Remove the temporary key-based bootstrap input/job after the new authentication path is verified.

Do not merge an unverified bootstrap workflow merely to make it dispatchable, and do not leave a legacy credential path reusable after migration.

## Verification pitfall: local generation can dirty tracked artifacts

CI commands that generate registries, sitemaps, manifests, or verification metadata may leave tracked files changed even when tests pass. Before committing or pushing, inspect `git status --short` and `git diff`; distinguish intended PR changes from test-generated output, restore only known generated files that are not part of the PR, and require a clean worktree. Never push unreviewed generator output.

## CI pitfall: self-hosted runner待ちでstep未開始のcancelled run

dynamicなself-hosted runnerのlabelを `runs-on` に使うworkflowで、jobが長時間 `queued` のまま、または `steps: []`・`runner_name: ""` のままcancelledになった場合、source failureのログが存在しないrunner provisioning/availability問題として扱う。失敗stepがない状態でアプリケーションコードを推測修正しない。

1. exact head SHAを確認してから、対象runを一度だけ安全にrerunする。
2. rerun後もrunnerが割り当てられずpendingなら、job label、runner APIの利用可能数、`gh run view` の状態を記録する。
3. code fix成功とは報告せず、CIは再実行待ち／外部runner障害として報告する。

## Verification pitfall: local infra unavailable, remote CI still required

If the root cause is clear and the code fix is complete, but local Docker/service access is blocked by the execution environment, do not stop at "could not verify locally" if you can still safely progress.

Instead:

1. Verify the highest-signal local subset that does not require the missing infra.
2. Push the fix to the PR head branch when permitted.
3. Re-check the GitHub PR checks and wait for the new run.
4. Report both facts clearly: what you verified locally, and that final validation came from real GitHub CI.

This keeps the workflow grounded in real execution without inventing local success.
