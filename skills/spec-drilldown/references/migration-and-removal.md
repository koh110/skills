# 追加・移行・削除のpitfall

component追加や既存機能削除を伴うspecで、実装結果を分岐させる確認点を列挙する。

## 既存capabilityのinventory

新component・新CLIを設計する前に、現dependencyの既存versionが同じcapabilityを提供していないか確認する。npm packageの追加は既存APIで代替できないことが確認できてから候補化する。「APIに無さそう」ではなく、packageの公開API・type definition・公式docsを根拠にする。

既存export関数、CLI command、DB schema、state tableはinventoryしてから仕様へ書く。会話やdesign docの記憶だけで「使われていない」と断定しない。

## Invariantは全code pathへ

new implementationへ不変条件（接続close、cleanup、validation）を課すとき、同一resourceをtouchするmigration path・compat path・例外pathにも同じ不変条件が適用されるかを列挙してspecに書く。normal pathだけの仕様はremove/migration後の残存bugを残す。

## 削除手順

1. 削除対象のexports・call sites・CLI・DB rowsをsearchで列挙する（trackedだけでなくworktree内の未commit fileも含める）。
2. 削除planはexport側とcaller側を両方含む。exportだけ消してorphan callerを残す、またはその逆を「削除完了」と呼ばない。
3. 削除後も残るimport元・型参照・fixtureを削除完了後に再検索して確認する。

## Intermediate stateの追跡

component置換はinput/outputだけでなく、担当していたintermediate state（status table、queue row、lock row等）の行方を確認する。旧componentが担当していたstateを新designが担当するのか、削除で消えるのかをspecに明示する（例: run status tableをheartbeat tableへ置き換える際、run statusのintermediate表示責務の行方）。

## Delivery計画の参照

実装inputとして複数のPR・branch・issueへ分割する計画を持つ場合、分割や順序の再編成はdecisionとして記録し、会話中で暗黙に変えない。PR body / branch名のようなdelivery artifactの記載がhistoryにstale化するリスクがあるため、persistentな意思決定と根拠はissue/comment側へ保つ。
