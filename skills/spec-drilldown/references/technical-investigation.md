# Technical investigation

仕様書に採用する外部service、API、runtime capabilityは、実装フェーズへ渡す前に実現可能性を確認します。

## Sources

優先順:

1. currentな公式documentation
2. installed SDK/type definition/schema
3. side effectを起こさない検証command/probe
4. verified repository implementation

training knowledgeだけを根拠にcurrentな外部contractを固定しません。

## Procedure

- 必要なAPI/capabilityが現在存在するか確認する。
- 見つかった制約に後継service/new featureがないか確認する。
- 容量・size limit（stdin/stdout、payload上限等）をspecへ書くときは、実装済みの値とescape/encoding込みのbyte数を測って基準にする。上限変更を検討する場合、将来の変更可否も併せてユーザーへ確認する。
- authentication、quota、runtime、region、delivery semantics等、設計を分岐させる制約を記録する。
- 検証結果とsource URL/path/commandをspecへ残す。
- 実装時判断へ保留する場合は、候補・判断基準・調査方法をspecへ残す。

技術制約を未検証のまま回避architectureへ固定しないでください。

## 現行実装の実測基準点

drill-down の「現行実装/観測事実」節は、push 対象にする exact head（fetch 後の PR target/base branch。未指定なら remote default branch）で実測する。session 内の要約・古い checkout からの事実をそのまま引用しない。type 名・export・常量は rename され得るため、引用前に現 head の grep/read で確認する。すでに提出済みの文書と事実が食い違ったら、置き換える側の本文に新旧と測定 head を明記する。

## 既存capabilityの再利用

外部packageや新componentを提案する前に、現在のdependency構成が同じcapabilityを提供していないか、公開API・type definition・公式docsから確認する。既存versionで足りるcapabilityへ新しいpackageやwrapperを追加しない。

repositoryの外も同じ対象にする。platformのnative機能、organizationの共通基盤、他teamが運用する仕組みが同じ要求を満たしていないかを、公式docsと管理元の定義から確認する。結果は要求項目ごとの対応表（native機能 / 既存の運用 / 新規実装）としてspecへ残し、新規実装が残る項目だけを設計対象にする。

## Durable recordとsecret

Issue本文・comment・log等のdurable recordへ診断情報を書き込むdesignでは、secret値のコピー可否をdesign decisionとして明示する。秘密の参照（source path・コマンド・id）だけで足りるかを確認してから、値の永続化を仕様へ入れる。
