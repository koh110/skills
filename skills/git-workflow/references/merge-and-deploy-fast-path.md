# Existing PR merge/deploy fast path

## Scope

この手順は、**既存PR 1件に特定でき、code/PR metadataの編集を伴わず、merge・deployのどちらかまたは両方だけを依頼された場合**に使う。複数候補なら対象を一度だけ確認する。

- merge依頼は、ユーザーが対象PRのmergeを明示した場合だけ実行する。PRがすでにmerge済みならmergeを再実行しない。
- deploy-only依頼からmerge許可を推測しない。PRがmerge済みなら`mergeCommit`をdeploy targetにする。PRが未mergeで、ユーザーがunmerged deployを明示している場合だけ、対象repositoryのunmerged-release手順を一度使う。それ以外はmergeせず停止・報告する。
- mergeとdeployの両方が依頼された場合は、merge後にread-backしたmerge SHAだけをdeployする。merge前のheadをdeployしない。
- `git-workflow` package overlay（`policies/default.md`）と適用されるrepository/user policyは一度適用し、そこで要求される必須gateを省略しない。このfast pathが除外するのは無関係なscenario手順と重複確認であり、required gateではない。

このfast pathを選んだら、PR作成・本文編集・Issue/Project intake・CI failure diagnosis・全repo auditの手順を読み込んだり実行したりしない。実際の変更、head更新、または具体的なpolicy/provider blockerがある場合だけ、その事象に必要な手順を追加する。

## 1. 対象と既存stateを一度に確認

`gh pr view -R <owner/repo> <number> --json url,state,isDraft,mergedAt,mergeCommit,baseRefName,headRefName,headRefOid,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup`でPR identity・state・head・merge metadata・check rollupを一括取得する。taskでURL/番号とrepositoryが一意ならそれを使い、同じtargetを再特定しない。

- **open PRのmerge依頼**: `isDraft=false`、対象head OID、repository/user policy上のrequired checks/review、mergeabilityを確認する。check rollupが欠落・曖昧、または具体的なfailureがある場合だけ`gh pr checks -R <owner/repo> <number>`等でそのgateを調べ、同じstateをpollし直さない。`pending`、`skipped`、不明をPASSに読み替えず、`--admin`や`--auto`で迂回しない。
- 既存check/reviewは、head OIDが変わらず、policy上も有効な場合だけ再利用する。headが変わった場合は、そのcandidateに対して必要なrepository gateだけを再確認する。
- **merge済みPRのdeploy-only依頼**: `mergedAt`と`mergeCommit`を使い、target merge SHAを固定する。すでに有効なmerge evidenceを全test/reviewの再実行で置き換えない。
- **open PRのdeploy-only依頼**: mergeせず、明示されたunmerged-release path以外のmerge gateを追加しない。
- `mergeable=false/未確定`、policy gate failure、merge conflict、target mismatchなど具体的な阻害条件が出た場合だけ、示された理由を一度掘り下げる。理由が分かったら停止する。

## 2. Mergeとread-back（merge依頼の場合だけ）

merge methodは、ユーザーが明示した方式を適用policyが許す場合はそれに従う。ユーザー指定がなければrepository/user policyの必須方式を使い、それもなければrebaseを既定にする。ユーザー指定とpolicyが衝突する、または選んだ方式を利用できない場合は停止して確認する。

対象baseでmerge queueが必須かは適用policyまたは該当base branchのruleから確認する。そこに記載がない場合だけ対象baseに適用されるbranch ruleを一度取得し、全branch/repositoryの広域auditはしない。merge queueが必須で選択CLI/APIがqueue投入やauto-merge有効化を暗黙に行う場合、それは即時mergeとは別の遅延操作である。ユーザーがqueue/auto-mergeも明示的に許可していなければそのコマンドを実行せず停止する。明示許可がありqueueへ投入した場合も、queue状態はmerge完了ではない。`mergedAt`とexact `mergeCommit`をread-backするまでdeployしない。

直接mergeがpolicyで許可され、上記gateが通った場合だけ実行する。GitHub CLIが`--match-head-commit`をサポートしない場合は、未guardedなmergeへfallbackせず停止する。

```bash
gh pr merge -R <owner/repo> <number> --rebase \
  --match-head-commit <verified-head-sha>
```

上記は方式未指定時の既定例である。policyまたは明示依頼が別方式を選んだ場合は、`--rebase`を`--merge`または`--squash`へ置き換え、選んだ方式を明示する。

直後にPRの`state`、`mergedAt`、`mergeCommit`、実際の`baseRefName`を一度read-backする。適用policyがbranch OIDの追加証跡を要求する場合だけ、そのPRの`baseRefName`のOIDを確認し、常にdefault branchを取得しない。merge済みとexact merge SHAを確認したら、同じ事実を別skillで再検証しない。`--auto`、`--admin`、manual branch deletion、worktree cleanup、Issue closeは別操作であり、対象を示す明示依頼なしに実行しない。repository-configured automatic head-branch deletionは明示的なmergeの一部として尊重し、停止条件にせず、結果をread-backして報告する。

## 3. Deploy（依頼された場合だけ）

- open PRをこの手順でmergeした場合は、read-backしたexact merge SHAを使う。PRがすでにmerge済みなら既存`mergeCommit`を使う。明示されたunmerged deployなら、mergeせずexact PR headに対するrepository-specific unmerged-release procedureへ分岐する。
- repositoryの既存deploy entrypointを対象SHAに対して一度実行する。merge時に自動deploy workflowが始まった場合はそのrunを使い、同じcandidateを手動deployし直さない。
- clean checkoutが必要なら、既存checkoutがcleanかつexact SHAなら再利用する。新しいworktree、full local test suite、dry-runはwrapper/repository policyまたは変更面が要求するときだけ用意・実行する。
- 全deployment targetで、target-specific procedureの**一つのauthoritative active-release/deployment read-back**と、repository/requestで定義された**一つのlive acceptance contract**を確認する。手段がない場合はdeploy command successとlive acceptance未確認を分けて報告し、live成功を推定しない。
- Cloudflare Workerではprovider上のactive Versionとtarget SHAの対応、およびrepositoryで定義された1つのexact URL response contractをread-backする。Queue/R2/D1等はこのreleaseで変更したbindingか明示acceptanceに含まれるbindingだけ、route/DNS/authは設定を変更したかacceptanceで指定された場合だけ確認する。
- `post-merge-repository-verification`、`safe-deployment-closure`、`deployment-closure-review`を通常deployの二つ目のchecklistとして読み込まない。広域監査、release機能の実装、deployment automationのreviewが実際のscopeの場合だけ使う。

## 4. Blockerと報告

required gate failure/pending、headが変わった、merge conflict、認証不足、deploy failure、active release mismatch、指定URL不一致など最初の具体的blockerで停止する。別の監査や反復調査を追加しない。PR、required gate、merge、deployment、live acceptanceを別stateとして、確認済みSHAと未完了stateを短く報告する。
