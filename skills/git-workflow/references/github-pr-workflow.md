# GitHub Delivery Reference

このreferenceは、`git-workflow` packageに統合されたGitHub deliveryの詳細手順です。今回のtaskにPR作成/更新、Issue/Project intake、CI failure、複数PR fan-inがある場合は該当sectionだけを読みます。明示的なauto-merge有効化は`Enable Auto-Merge` sectionだけを読みます。既存PR 1件のdirect merge/deployのみで、今回のtaskがcode/PR metadataを編集しない場合は`merge-and-deploy-fast-path.md`を使い、この詳細reference全体を読み込まないでください。

PR操作はGit操作から独立した作業ではありません。親skillで確定したcandidate、base、headを維持します。複数scenarioが含まれる場合も必要なsectionだけを使い、このreferenceを別の完全な手順として重ねてbranchやcommit手順を二重適用しないでください。

## Delivery state model

次の状態を混同しません。

1. **Candidate** — intendedなtracked / untracked / generated filesが特定されている
2. **Verified locally** — candidateに対するrepository-native verificationが完了している
3. **Reviewed** — 独立reviewが明示的に要求された場合だけの状態。exact final candidateに対する独立reviewがverdictを返している
4. **Committed** — named local branch上の既知のcommitに意図した変更が入っている
5. **Published** — remote branchがそのcommitを指している
6. **PR verified** — PR metadataとchanged-file listがremote headと一致している
7. **Remote CI determined** — 各checkがpass / fail / pending / skipped / absentに分類されている
8. **Merged/deployed** — 独立した認可とread-backが必要な別状態

PR作成・更新の依頼は、指定されたdelivery mutationだけを認可します。merge、auto-merge、deploy、release、Issue close、Project変更、無関係なcleanupは含みません。

## Issue/Project intake and scope recovery

Issue/Project起点では、本文・acceptance criteria・現在のthread・repository instructionsを読み、各criteriaをtestまたは明示的なverificationへ対応付けます。既存PRや最近のcommitをIssue番号とcomponent/symptomの複数表現で検索し、重複作業を作らないようにします。

既存PR更新やscope recoveryでは、対象repository、PR state、base/head branch、開始時点のhead OID、expected pathsをfreezeします。candidateはtracked、deleted、staged、unstaged、generated、untrackedの全状態を含めて確認し、delegated summaryや成功報告だけを根拠にしません。scopeが異なる変更は、同じbranchへ混ぜずにcandidateを分離します。

CI failureの個別patternは [CI troubleshooting](ci-troubleshooting.md) を参照します。

## Prerequisites

- 親skillのrepository/worktree/branch preflightが完了している
- 対象を`owner/repo#number`またはfull PR URLで固定している。新規PRの場合もowner/repo、base、head branchを明示する
- `gh auth status`が成功している、または承認済みのGitHub API credential pathを使える。tokenを平文ファイルから推測・表示・ログ出力しない
- base branchがGitHub上に存在し、作業開始時に確認したbase ref/OIDと整合している
- PRを作成・更新・comment・mergeする外部mutationは、依頼された操作だけを実行する。PR作成やCI PASSからmerge承認を推測しない

## Target and state rules

- 複数repository、worktree、PRが存在する場合、mutation直前に対象を再読込する
- pushしたbranch、remote branch、PR `headRefOid`は別々にread-backし、同じOIDであることを確認する
- 既存PRのbranchへpushする前に、PRの`state`を単独のcommandで読む。`OPEN`でなければpushしない(merge後に削除されたbranchが再作成され、既存PRは再openも再targetもされない)。state確認とpushを1つのcommandに連結しない。`CLOSED`/`MERGED`なら、新規PRが必要かを判断する
- PRを新規作成する前に、同じfileを変更するopen PRを検索する。同じ問題を扱うPRがあれば作成せずに報告する
- 長く止まっていたPRを再開またはmergeする前に、現在のbaseをlocalで取り込んでtestを実行する。古いheadで通ったCIと`mergeable`は、進んだbaseとの意味的な衝突を検出しない
- PR baseが進み、候補の変更範囲に影響する場合は、親skillのbase/OID検証、rebaseまたはmerge、全local gate、再pushをやり直す。独立reviewが明示的に要求されている場合は、新しいcandidateでreviewもやり直す
- `mergeable`、`mergeStateStatus`、CI、review、deployは別の状態として報告する。`pending`、`skipping`、`no checks reported`をPASSへ読み替えない

## 1. Creating or Updating a PR

### PR-facing language

- Write the PR title and body in the user-requested language, or the repository convention when none is given, and keep that language consistent when editing an existing body unless the target PR intentionally uses another language.
- Keep commit messages in the project's existing convention. Do not change commit-message language merely to match the PR body.

### PR body reset and safe-update rule

PR/Issue titles, bodies, and comments are remote writes. Apply the repository/user authorization policy before changing them.

- Use a temporary file with `--body-file` for body text; do not embed multiline Markdown, backticks, code fences, or shell-sensitive content in an inline `--body` argument.
- Before editing an existing body, read and save its exact current text and `updatedAt`. By default, change only the requested section and preserve all unrelated content, including `<details>` blocks and automation-managed text. Rewrite the whole body only when the user explicitly asks for a full rewrite or to start over.
- Immediately before writing, read the body and `updatedAt` again. `updatedAt` can change for non-body activity, so compare the body bytes with the saved snapshot: if the body changed, reconcile it or stop; if only `updatedAt` changed, rebuild from the latest snapshot and recheck. Wait for known automation updates to settle. This is optimistic conflict detection, not an atomic compare-and-set, so serialize writers when concurrent edits are possible.
- After writing, fetch the remote body again and compare it byte-for-byte with the intended file (for JSON API output, use `jq -j` so a formatter-added newline does not alter the comparison). Also read back the object URL and state. For comments, retain the created comment URL/ID and read back its exact body.
- Apply the same file-based and read-back rules to Issue bodies and comments.

### Base branch existence check

Before creating or retargeting a PR, verify that the intended base branch currently exists on GitHub, not only as a stale local `origin/<branch>` remote-tracking ref. Use `git ls-remote --heads origin <branch>` and/or `gh api repos/<owner>/<repo>/branches/<branch>`. If GitHub reports the base branch is missing, do not create a replacement branch or retarget the PR without explicit user direction; report that the dependency branch was deleted and that the dependent changes must wait for the dependency to reach an existing base branch.

### Base divergence and mergeability gate

Before creating or updating a PR, compare the candidate head with the current remote base. If the branches have diverged, check the GitHub PR mergeability instead of assuming the old branch point is still clean. When base changes touch the candidate's files, merge or rebase the current `origin/<base>` into the PR head, resolve conflicts while preserving both the base feature and the requested change, rerun the full local gates, push the updated head, and re-read `mergeable`, `mergeStateStatus`, `headRefOid`, and checks. Do not report a PR as ready while it remains `DIRTY`/`CONFLICTING`; do not claim the updated PR head was live-deployed unless that exact SHA was deployed.

### Repo targeting rule

When `gh` appears to be pointing at the wrong repository context, do not assume the current checkout is enough.

- Verify the intended repo with `gh repo view <owner>/<repo>` or by checking the remote explicitly. (`gh repo view` takes the repository as a positional argument; it does not support `-R`.)
- Pass `--repo <owner>/<repo>` (or `-R <owner>/<repo>` where that specific `gh` subcommand supports it) to `gh pr create`, `gh pr edit`, `gh pr view`, and similar commands when the repo context is ambiguous or a sibling repo/default branch is involved.
- Treat "Head sha can't be blank", "No commits between <base> and <branch>", or a surprising default repo name as a signal to re-run the command with an explicit `--repo` and `--head`.

### Multi-PR / multi-repo safety harness

When the session contains more than one active PR or more than one repository, the default failure mode is to act on the wrong target. Make the target explicit before every mutation.

- Re-read the target with `gh pr view -R <owner/repo> <number>` immediately before mutation.
- After mutation, re-fetch the same PR and confirm the URL, repo, branch, and body match the intended target.
- Never reuse a PR number from another repository without an explicit `-R` flag.
- If the user names a repository, treat that repository as the only valid target until the task is complete.

## 2. Monitoring CI Status

### PR作成直後のcheck一覧を再確認する

- PRのhead SHAを `gh pr view <n> --json headRefOid --jq .headRefOid` で記録する。matrix jobの開始後に別workflow jobが追加されることがあるため、初回の一覧やpartial tableだけで「CI完了」「CIなし」と判断しない。
- finiteな実行budgetを設けて `gh pr checks <n> --watch` を実行する。Linuxなら例として `timeout 30m gh pr checks <n> --watch` を使い、実測durationに合わせてbudgetを調整する。budget超過は未完了として扱う。
- watch後に `gh pr checks <n> --json name,bucket,state,startedAt,completedAt,link,workflow` でjobを再列挙する。`bucket=pending` が残る場合や一覧が増えた場合は、job名を再確認してwatchを続ける。exit code 8はpendingを示すため成功扱いしない。手作業で短い間隔のpoll loopを回さない。
- 完了と報告する前にhead SHAを再取得し、開始時と一致すること、期待するworkflow/checkが列挙され、pendingが0件であることを確認する。保存する結果はPR番号、exact head SHA、job名、bucket/state、start/end、linkの一覧とする。SHA変更またはbudget超過時はCI完了を断言しない。

## 3. Diagnosing and Fixing CI Failures

CI auto-fixの試行は最大3回までとし、解消しなければユーザーへ戻します。permission/auth failureの修正としてworkflowの `permissions:` を変更する場合は、auto-fixせずユーザー判断へ戻します。

### CI pitfall: rebasing onto a newer workspace can activate a base-branch lint failure

When a rebase brings a newly added workspace or base-branch path into a PR's shared lint override, a previously green PR can fail on pre-existing code that is outside the PR's original diff. Confirm the failure on the rebased head, inspect which config change activated the path, and prefer the smallest contract-preserving fix: scope the rule to packages that implement the relevant convention, or add the missing implementation only when the repository's architecture requires it. Do not silently weaken the rule for all packages or claim the old CI result still covers the rebased head. Run the affected workspace's exact CI commands locally, then push and verify the new remote checks.

### CI pitfall: frontend E2Eがschema生成前提のworkspace importを解決できない

フロントエンドE2Eがworkspace内の生成済みschema（例: `schema/src/index`）をimportする場合、依存関係のinstallだけでは生成ファイルが存在せず、CIのVite起動時にimport解決エラーになることがある。ローカルで生成物が残っていると見落としやすい。

安全な修正パターン:

1. E2E jobをクリーンcheckout相当の状態で再現する。
2. `npm install`の後、E2E実行前にschema生成コマンド（例: `npm run build -w schema`）を明示的に実行する。
3. 生成後にPlaywrightを実行し、ローカルでも同じ順序で検証する。
4. schema生成が必要なfrontend CIのpath filterにschemaとworkflowを含め、生成漏れを別PRで見逃さないようにする。

### CI pitfall: dependency-bump PRs that accidentally tighten TypeScript frontend config

In JavaScript/TypeScript monorepos, a dependency-update PR may also change frontend `tsconfig.json` settings such as `strict`, `moduleResolution`, `rootDir`, or DOM libs. When CI starts failing with a very large wave of unrelated frontend type errors immediately after the bump, the safest fix is often to separate configuration tightening from package upgrades.

Safe fix pattern:

1. Inspect the diff for frontend `tsconfig.json` alongside the dependency updates.
2. If the PR intent is dependency refresh rather than a strictness migration, revert the newly tightened `tsconfig` options to the pre-bump settings first (for example removing newly added `strict`, restoring `dom.iterable`, or switching `moduleResolution` back to the previous value).
3. Re-run the exact frontend CI commands locally (for example `npm run build:tsc -w packages/frontend`, `npm run build -w packages/frontend`, `npm run lint -w packages/frontend`).
4. Only start touching application source files if errors remain after the config rollback.
5. Push the minimal config-only fix and confirm the rerun GitHub checks go green.

This avoids turning a package-maintenance PR into a risky cross-cutting type-migration.

### CI pitfall: a newly added `workflow_dispatch` file is not dispatchable before merge

GitHub only receives `workflow_dispatch` events for workflow files that exist on the default branch. A new manual bootstrap workflow added only on a PR/head branch therefore cannot be started with `gh workflow run`, even when passing `--ref <head-branch>`.

Safe pre-merge bootstrap pattern:

1. Reuse the path of an existing manual workflow that is already present on the default branch.
2. Add a temporary typed choice input such as `operation: [deploy, bootstrap]` on the PR branch.
3. Put bootstrap and deploy in separate jobs with explicit `github.ref`, input, and least-privilege job-level `permissions` conditions.
4. Dispatch the existing workflow path with `--ref <head-branch>` and select the bootstrap operation; GitHub resolves the workflow definition from that ref.
5. Remove the temporary key-based bootstrap input/job after the new authentication path is verified.

Do not merge an unverified bootstrap workflow merely to make it dispatchable, and do not leave a legacy credential path reusable after migration.

### Verification pitfall: local generation can dirty tracked artifacts

CI commands that generate registries, sitemaps, manifests, or verification metadata may leave tracked files changed even when tests pass. Before committing or pushing, inspect `git status --short` and `git diff`; distinguish intended PR changes from test-generated output, restore only known generated files that are not part of the PR, and require a clean worktree. Never push unreviewed generator output.

### CI pitfall: `gh run list --branch` が空でも check run が存在する

PRの `statusCheckRollup` や `gh pr checks` にcheckが表示されるのに `gh run list --branch <head>` が空の場合、CI未実行とは判定しない。CLIのbranch/event filterとPR checkの表示対象が一致しないことがある。

1. `gh pr checks` のdetails URL、または `statusCheckRollup` のdetails URL / REST check-runから対象run IDを確定する。
2. `gh run view <RUN_ID> --log-failed` と `gh api repos/<owner>/<repo>/actions/runs/<RUN_ID>/jobs` で実行状態・job・step開始有無を確認する。
3. push後に `gh pr view` のGraphQL snapshotが旧 `headRefOid` / `UNKNOWN` を返すことがある。`git ls-remote` のhead branch OIDと `gh api repos/<owner>/<repo>/pulls/<n>` の `head.sha` を照合し、CIはそのexact SHAで `gh pr checks` またはREST check-runsから分類する。baseの最新OIDは `gh api repos/<owner>/<repo>/branches/<base>` で別途確認し、PRの `base.sha` snapshotだけで新しさを判断しない。mergeabilityが `UNKNOWN` なら固定時間待って一度再読込し、RESTで `mergeable=true` かつ `mergeable_state=clean` を確認するまでmutationしない。不一致/UNKNOWNが続く場合は停止し、短間隔pollを続けない。

### CI pitfall: self-hosted runner待ちでstep未開始のcancelled run

dynamicなself-hosted runnerのlabelを `runs-on` に使うworkflowで、jobが長時間 `queued` のまま、または `steps: []`・`runner_name: ""` のままcancelledになった場合、source failureのログが存在しないrunner provisioning/availability問題として扱う。失敗stepがない状態でアプリケーションコードを推測修正しない。

1. exact head SHAを確認してから、対象runを一度だけ安全にrerunする。
2. rerun後もrunnerが割り当てられずpendingなら、job label、runner APIの利用可能数、`gh run view` の状態を記録する。
3. code fix成功とは報告せず、CIは再実行待ち／外部runner障害として報告する。

### Verification pitfall: local infra unavailable, remote CI still required

If the root cause is clear and the code fix is complete, but local Docker/service access is blocked by the execution environment, do not stop at "could not verify locally" if you can still safely progress.

Instead:

1. Verify the highest-signal local subset that does not require the missing infra.
2. Push the fix to the PR head branch when permitted.
3. Re-check the GitHub PR checks and wait for the new run.
4. Report both facts clearly: what you verified locally, and that final validation came from real GitHub CI.

This keeps the workflow grounded in real execution without inventing local success.

## 4. Merging

既存PR 1件の明示的なmerge/deploy依頼は`merge-and-deploy-fast-path.md`を使います。PR作成、CI failure対応、複数PR fan-inなど別scenarioの確認を追加しません。

- 適用されるrepository/user policyを一度確認し、required gateを省略しない。merge methodはユーザー指定がpolicyで許されればそれを使い、指定がなければpolicyの必須方式、次にrebaseを既定とする。方式がpolicyと衝突するか利用できない場合は停止する。
- direct mergeは、対象PRのmergeが明示依頼され、確認済みhead SHAを`--match-head-commit`で固定できる場合だけ行う。
- merge queueが必須でCLI/APIがqueue投入またはauto-merge有効化を暗黙に行う場合は、遅延操作の別個の明示依頼がない限り実行しない。queue状態はmerge完了ではなく、実際の`mergedAt`とexact `mergeCommit`をread-backするまでdeployしない。
- `--auto`によるauto-merge有効化、`--admin`、remote branch削除、local worktree cleanupも別操作であり、対象を示す明示依頼なしに実行しない。deployだけの依頼からmerge許可を推測しない。

### Enable Auto-Merge (`gh api graphql`)

このGraphQL mutationは、ユーザーが**対象PRのauto-merge有効化**を明示的に依頼した場合だけ実行する。通常の「mergeして」という依頼、review通過、deploy依頼から遅延mergeの許可を推測しない。明示された場合は対象PRを確認し、直接mergeと同じmerge method選択ルール（ユーザー指定がpolicyで許されればそれ、未指定ならpolicy必須方式、どちらもなければREBASE）を適用する。required checks/reviewsは迂回せず、GitHubのgateが通るまでmergeを待つ。

mutation前にPRの`node_id`、`state`、`head.sha`を取得し、対象が`open`であることを確認する。取得したhead SHAをGraphQL mutationの`expectedHeadOid`へ渡して固定する。mutation応答の`errors`が空で、payloadに対象PRがあることを確認する。続けて同じPRを一度read-backし、`state`、`headRefOid`、`mergedAt`、`mergeCommit.oid`、`autoMergeRequest.enabledAt`、`autoMergeRequest.mergeMethod`を確認する。`OPEN`ならheadとmethodが一致し、auto-mergeが有効になったことを確認して「enabled, not merged」と報告する。すでに`MERGED`なら完了状態とexact merge SHAを別に報告し、deployは明示依頼がある場合だけ行う。GraphQL error、payload欠落、head/method mismatch、その他の状態は停止して報告する。

## 5. Scheduled PR Maintenance / Conflict-Rebase Automation

When setting up recurring automation for PR maintenance (for example, nightly checks that rebase conflicting PR branches), bake the safety constraints into the cron prompt instead of relying on implicit judgment:

1. Scope PR discovery narrowly: list only open PRs by the intended author (for the authenticated user). Treat any pre-run summary, cached target list, or prior-run count as advisory only; re-run the live search in the current run and hydrate every result before acting or reporting totals. Start with a minimal `gh search prs --json repository,number,title,url,isDraft --limit 100` query because `gh search prs --json` field support varies by CLI version. In particular, some builds reject fields such as `headRepositoryOwner`, `headRefName`, `baseRefName`, `mergeStateStatus`, or `merged` with `Unknown JSON field`. Treat that as a version-compatibility signal, not a fatal error: re-run the search with the minimal field set, then hydrate each candidate with `gh pr view -R <owner/repo> <number> --json headRefName,baseRefName,mergeStateStatus,maintainerCanModify,headRepositoryOwner,...` and only act on PRs whose merge state clearly indicates conflicts (for GitHub, `mergeStateStatus` such as `DIRTY`; follow up on `UNKNOWN` before acting). If `gh pr view` fails with a transient GraphQL/API 503, do not classify the PR as failed yet: hydrate it through REST with `gh api repos/<owner>/<repo>/pulls/<number>` and inspect `mergeable`, `mergeable_state`, `head.sha`, and `base.ref`; use the corresponding REST commit `check-runs` and `status` endpoints for CI classification.
2. Confirm `gh auth status` and git availability at the start of each run.
3. Only modify head branches where the authenticated user has push rights. Never push to, rebase, or merge the base branch.
4. If rewriting history, use `git push --force-with-lease` and only to the PR head branch.
5. After rebase, compare `HEAD^{tree}` with the current remote base tree. If they are equal, inspect the original PR-only changes and confirm their intended behavior is already in the base before updating the remote head. A force-push of the base tree can cause GitHub to close an empty PR; read back `state`, `mergedAt`, and head/base OIDs, and report a closed-but-unmerged PR as such. If any intended behavior is not accounted for, stop instead of dropping the PR changes.
6. If a conflict cannot be resolved confidently, or auth/permissions/test setup are unexpected, stop for that PR and include the reason in the final cron report. Do not post a PR comment by default; post one only when the active task explicitly authorizes comments and does not prohibit them.
7. Keep temporary checkouts, logs, downloads, and generated intermediates under a temporary directory. Put only artifacts intended for later human resumption in the repository's designated artifact directory. For parallel development, use the dedicated-worktree rules in `../policies/default.md` and do not work in the root checkout.
8. If `gh`/git are configured for SSH and cloning fails with `Permission denied (publickey)` despite valid `gh auth status`, use an approved HTTPS credential helper or the repository's documented transport fallback. Do not embed tokens in remote URLs, shell history, logs, or committed files; keep the configured `origin` unchanged unless explicitly requested.
9. Cron jobs should report: checked PR count, conflict target count, successful PR URLs + verification, skipped/failed PR URLs + reasons, and important error excerpts.
10. For npm-workspace rebases where `package-lock.json` conflicts, resolve the workspace manifests first, then regenerate the lockfile only from the correct repository root inside its dedicated worktree (for example, `npm install --package-lock-only --ignore-scripts --no-audit --no-fund`). Never run npm from a parent scratch directory that is not the repository root. Validate the JSON, lockfile version, every workspace's dependency maps against its lock entry, absence of unmerged entries/conflict markers, and the staged path set against the original commit before continuing. If a lockfile-only commit may already be represented by the regenerated lock, inspect the original commit's complete diff and verify the workspace/link entries and dependency specs; skip it only after proving its sole effect is redundant, never as a default conflict shortcut.
