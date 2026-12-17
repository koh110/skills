# GitHub Delivery Reference

このreferenceは、`git-workflow` packageのうち、PR/Issueの作成・更新、Issue/Project intake、複数PR fan-in、CI statusの確認の手順です。CI failureの診断と修正は [ci-troubleshooting.md](ci-troubleshooting.md)、fast path以外のmergeと明示的なauto-merge有効化は [merging.md](merging.md)、定期実行のPR maintenanceは [scheduled-pr-maintenance.md](scheduled-pr-maintenance.md) にあり、そのscenarioのときだけ読みます。既存PR 1件のdirect merge/deployのみで、今回のtaskがcode/PR metadataを編集しない場合は`merge-and-deploy-fast-path.md`を使い、このreferenceを読み込まないでください。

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

CI failureの診断と修正（auto-fixの試行上限を含む）は [CI troubleshooting](ci-troubleshooting.md) を参照します。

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
- 「ある変更がbaseに入っているか」に答える前に、remoteを取得し直し、remote default branchの内容とmerged/open PRの検索で確かめる。localのbranchやremote-tracking refは古い可能性があり、それだけを根拠に「入っていない」と断定しない
- pushによって設計・scope・挙動の説明が変わる場合は、同じ作業の中でPRのtitleと本文を読み戻して更新する。古い説明のままのPRを残さない
- review対応の途中でPRのscopeが当初の目的を超えて広がったら、pushを続ける前に、追加分を別PRへ分けるかをユーザーに確認する
- review commentやreviewの回を参照するときは、通し番号ではなくcomment/reviewのIDかURLと対象commit SHAで指す。通し番号はcontextの要約をまたぐとずれる
- `mergeable`、`mergeStateStatus`、CI、review、deployは別の状態として報告する。`pending`、`skipping`、`no checks reported`をPASSへ読み替えない
- PR を新規作成・更新したら、報告にその事実と PR URL・状態を明示する。既存 PR への追加だけを「同じ PR に入れた」と伝え、PR を作成・更新したことが報告から読み取れない状態にしない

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

### CI pitfall: `gh run list --branch` が空でも check run が存在する

PRの `statusCheckRollup` や `gh pr checks` にcheckが表示されるのに `gh run list --branch <head>` が空の場合、CI未実行とは判定しない。CLIのbranch/event filterとPR checkの表示対象が一致しないことがある。

1. `gh pr checks` のdetails URL、または `statusCheckRollup` のdetails URL / REST check-runから対象run IDを確定する。
2. `gh run view <RUN_ID> --log-failed` と `gh api repos/<owner>/<repo>/actions/runs/<RUN_ID>/jobs` で実行状態・job・step開始有無を確認する。
3. push後に `gh pr view` のGraphQL snapshotが旧 `headRefOid` / `UNKNOWN` を返すことがある。`git ls-remote` のhead branch OIDと `gh api repos/<owner>/<repo>/pulls/<n>` の `head.sha` を照合し、CIはそのexact SHAで `gh pr checks` またはREST check-runsから分類する。baseの最新OIDは `gh api repos/<owner>/<repo>/branches/<base>` で別途確認し、PRの `base.sha` snapshotだけで新しさを判断しない。mergeabilityが `UNKNOWN` なら固定時間待って一度再読込し、RESTで `mergeable=true` かつ `mergeable_state=clean` を確認するまでmutationしない。不一致/UNKNOWNが続く場合は停止し、短間隔pollを続けない。
