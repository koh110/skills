# Merging and auto-merge

既存PR 1件の明示的なmerge/deploy依頼は`merge-and-deploy-fast-path.md`を使います。PR作成、CI failure対応、複数PR fan-inなど別scenarioの確認を追加しません。

- 適用されるrepository/user policyを一度確認し、required gateを省略しない。merge methodはユーザー指定がpolicyで許されればそれを使い、指定がなければpolicyの必須方式、次にrebaseを既定とする。方式がpolicyと衝突するか利用できない場合は停止する。
- direct mergeは、対象PRのmergeが明示依頼され、確認済みhead SHAを`--match-head-commit`で固定できる場合だけ行う。
- merge queueが必須でCLI/APIがqueue投入またはauto-merge有効化を暗黙に行う場合は、遅延操作の別個の明示依頼がない限り実行しない。queue状態はmerge完了ではなく、実際の`mergedAt`とexact `mergeCommit`をread-backするまでdeployしない。
- `--auto`によるauto-merge有効化、`--admin`、remote branch削除、local worktree cleanupも別操作であり、対象を示す明示依頼なしに実行しない。deployだけの依頼からmerge許可を推測しない。

## Enable Auto-Merge (`gh api graphql`)

このGraphQL mutationは、ユーザーが**対象PRのauto-merge有効化**を明示的に依頼した場合だけ実行する。通常の「mergeして」という依頼、review通過、deploy依頼から遅延mergeの許可を推測しない。明示された場合は対象PRを確認し、直接mergeと同じmerge method選択ルール（ユーザー指定がpolicyで許されればそれ、未指定ならpolicy必須方式、どちらもなければREBASE）を適用する。required checks/reviewsは迂回せず、GitHubのgateが通るまでmergeを待つ。

mutation前にPRの`node_id`、`state`、`head.sha`を取得し、対象が`open`であることを確認する。取得したhead SHAをGraphQL mutationの`expectedHeadOid`へ渡して固定する。mutation応答の`errors`が空で、payloadに対象PRがあることを確認する。続けて同じPRを一度read-backし、`state`、`headRefOid`、`mergedAt`、`mergeCommit.oid`、`autoMergeRequest.enabledAt`、`autoMergeRequest.mergeMethod`を確認する。`OPEN`ならheadとmethodが一致し、auto-mergeが有効になったことを確認して「enabled, not merged」と報告する。すでに`MERGED`なら完了状態とexact merge SHAを別に報告し、deployは明示依頼がある場合だけ行う。GraphQL error、payload欠落、head/method mismatch、その他の状態は停止して報告する。
