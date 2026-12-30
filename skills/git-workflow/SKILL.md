---
name: git-workflow
description: 'Git repositoryで後からcommit/reviewされるfileを編集する前（最初のfile editの前）と、branch/worktree、commit/rebase/push、conflict、GitHubのPR/CI read-back、cleanupを行うときに使う。'
---

## Package overlays

このskillをloadしたら、同じskill directory内の追加layerを次の規則で適用する。

- `policies/default.md` が存在する場合は読む。
- current runtimeを特定でき、`adapters/<runtime>.md` が存在する場合だけ読む。
- exact active model identityを特定でき、対応する `profiles/<provider>/<exact-model>.md` が存在する場合だけ読む。
- runtime/modelを推測して近似adapter/profileを適用しない。


# Git Workflow

Git操作のportableな安全contractです。一般的なGitの注意は書かず、取り違えると変更の消失や誤ったremote更新につながる規則だけを置きます。

## Read only the scenario you need

- 既存PR 1件のdirect merge/deployだけで、taskがcode/PR metadataを編集しない → `references/merge-and-deploy-fast-path.md` だけを読む。
- PR/Issueの作成・本文更新、Issue/Project intake、複数PR fan-in、CI statusの確認 → `references/github-pr-workflow.md` を読む。
- CI failureの診断と修正 → `references/ci-troubleshooting.md` を読む。
- fast path以外のmerge、明示的なauto-merge有効化 → `references/merging.md` を読む。
- 定期実行のPR maintenance（conflict rebaseの自動化） → `references/scheduled-pr-maintenance.md` を読む。
- 別scenarioのprocedureを重ねて適用しない。

root checkoutの利用可否、worktreeの要否と置き場所、branch naming、署名失敗時のunsigned commit可否、既存PRの分割可否はpolicyで決める。policyを読むことはすべてのGitHub操作で必須。

## Working checkout

- 作業場所とbranchを選ぶのはlocal file/branch writeがある場合だけ。既存PRへのremote-only read/mergeではlocal checkoutを作らず、explicit `--repo` とremote PR metadataを使う。
- cwdがroot checkoutであることだけを理由に、そこを作業場所にしない。独立した変更や並行作業は、policyが許可しない限り専用linked worktreeで行う。`git switch -c` は作業場所を分離しない。
- primary checkoutの既存変更をstash/reset/branch-switchで片付けない。誤ったcheckoutで編集した場合はpatchで移し、両側のstatus/diffを確認してからsource側を消す。shared stash stackを移植元の特定なしに `pop` しない。
- 最初のlocal file/branch writeの前に、repository root、選んだworktree path、branch、HEAD、statusを確認する(remote-only PR read/mergeは除く)。
- linked worktreeかどうかはpathや作成元ではなく `git-dir` と `git-common-dir` の比較で判定する。`git worktree list` と矛盾したらwriteを止める。
- PR headのrebase/push前に `git worktree list --porcelain` を全件確認する。repository root外や別runtime管理下のworktreeも検索対象に含め、対象branchを使うworktreeはHEAD・tracked/untracked/ignored状態・diffを調べる。別worktreeをclean/reset/checkout/rebaseせず、その未コミット状態を壊さないことを確認する。変更の対象・由来・関係が不明、またはcandidateと競合して安全に保持できない場合は、履歴を書き換える前に停止する。
- 新しいworktreeには必ずlocal branchを付ける。用途を問わず `--detach`、raw SHA単独、remote-tracking ref単独でdetached HEADを作らない。
- detached HEADのままcommit/rebase/pushしない。必要ならその場でlocal branchを作り、既存変更がstatus/diffに残っていることを確認する。
- baseは明示されたPR targetか、remote defaultをauthoritative metadataから解決する。`main` / `master` を推測しない。

## Verify meaning, not just Git success

- 削除・置換のcall site確認には `git grep --untracked` を使う。`git grep` だけでは未追跡fileを取りこぼす。ignore対象を黙って除外しない。
- `git grep` のpathspecは、wildcardを含むとpath全体と照合される。`'packages/*/src'` は配下のfileに一致せず、errorも出さずに0件になる。`'packages/*/src/*'` のように末尾まで書き、0件のときは、あるはずの語が同じ指定で見つかることを確かめる。
- staged diffを見ずにcommitしない。automationで適用したcommitは、表示ではなく `HEAD^{tree}` と対象path集合でレビュー済み差分と照合する。
- commit messageやPR/Issue本文をfileで渡すときはtaskごとに新しいpathへ書き、書き込みの成功を確認してから、別の呼び出しで `git commit -F` や `--body-file` を使う。同名fileが残っていると書き込みだけが拒否され、後続の操作は古い内容を使う。push前に `git log -1 --format=%B`、本文の公開後はremoteの本文を読み戻す。
- rebase後は、conflictがなくても新baseとの差分を確認し、typecheck/build/focused testなどの意味検証を通してからpushする。
- conflictで意味判断が必要なら自動解決を続けない。機械的に解決した場合も `git diff --check`、conflict markerの検索、statusを確認する。`rebase --skip` をrecoveryのdefaultにしない。continuationで別errorが出たら状態を保存して止まる。
- 署名failureを自動でunsigned commitへ変えない(可否はpolicy)。

## Push and history rewrite

- protected/default branchへforce pushしない。通常のfast-forward pushにはforce optionを付けない。
- history rewriteが許可された場合も、事前にremote OIDとrollback refを記録し、exact OIDの `--force-with-lease` を使う。lease rejectionをblind retryしない。
- squash merge済みのcommitを含むbranchを新しいbaseへ載せ替えるときは、`git pull --rebase` ではなく `git rebase --onto <base> <旧tip>` を使うか、新しいbranchを切り直す。旧commitを再適用するとconflictが多発する。
- 子PRを親branchへ順にmergeしたあと親PRをdefault branchへ載せるとき、子PRのheadはrebaseのcopyになるため親PRのheadはdefaultのancestorにならない。push前に別worktreeで親PRのcommit群をdefaultへrebaseするrehearsalを行い、統合前の親PRのtreeとrebase後のtreeの一致・author/subjectの一致・全gateを通してから、defaultのOIDが動いていないことを確認してから exact OIDのleaseでpushする。rebase merge後のsource branchの `-d` 拒否は、tree同価の実測が済んだ場合に限り force 昇格してよい（`Cleanup` の例外と同じ条件）。
- push後はremote refを再取得し、expected HEADと一致することを確かめる。exit codeだけで反映を推測しない。

## Cleanup

- 削除の直前に、tracked/untracked/ignored、worktree registration、HEAD、remote merge evidence、同branchを使う別worktreeの有無を確かめる。read-only snapshotだけを根拠に削除しない。
- 変更が残るworktreeを `git reset --hard` や強制removeで片付ける前に、`git stash create` が返すcommitを `git update-ref refs/backup/<task> <SHA>` で記録する。作業treeもstash listも変えずに、staged（`<SHA>^2`）と未stageの両方を残せる。記録が無いと、stagedの内容はblobとして残っても、どのpathの版だったかはindexと一緒に失われ、後から復元を確かめられない。未追跡fileは含まれず、conflict中は失敗し、変更が無ければ空を返すので、SHAが返ったことを確かめてから記録する。
- `git clean` や `git branch -D` をdefaultにしない。local branchは `git branch -d` だけを使い、失敗してもforceへ昇格しない。例外: rebase merge後はsource branchのSHAがtargetのancestorにならず、contentが完全に反映済みでも `-d` が拒否する。force昇格の前に `git diff <branch> <target> -- <対象path>` がempty（またはtree同価）であることを実測で確認する。worktreeは可能なら `git worktree move` でquarantineしてから再確認してremoveする。
- `git worktree remove <target>`は削除対象外のcheckoutから実行し、cleanup後のread-backもそのcheckoutから行う。対象worktreeがshellのcurrent working directoryだとremove後にcwdが失われ、同じcommandの後続処理や検証が失敗する。
- remote branchの削除と未merge PRのworktree削除は、明示されたworkflow(branch rollback計画を含む)でのみ行う。merge evidenceとcompletion evidenceを保存した後、作成したworktreeは放置せずremoveする。

## Completion evidence

完了前に、操作に応じてrepository/worktree identity、current branch、working tree/staged diff、commit SHA、新規worktreeの `symbolic-ref`、push後のremote OID、cleanup後のworktree registrationを再確認する。
