---
name: spec-drilldown
description: '新規機能やarchitectureの実装前に、materialな曖昧さを解消し、実装可能なcanonical specificationを作るときに使う。明確なbugfixや既に十分な仕様があるtaskでは使わない。'
---

## Package overlays

このskillをloadしたら、同じskill directory内の追加layerを次の規則で適用する。

- `policies/default.md` が存在する場合は読む。
- current runtimeを特定でき、`adapters/<runtime>.md` が存在する場合だけ読む。
- exact active model identityを特定でき、対応する `profiles/<provider>/<exact-model>.md` が存在する場合だけ読む。
- runtime/modelを推測して近似adapter/profileを適用しない。


# Spec Drilldown

## Goal

実装結果を分岐させる曖昧さを解消し、**別のagent/modelへ渡しても同じacceptance criteriaを実装できるcanonical specification** を作ります。

このskillは仕様化のsemantic contractを定義します。いつ仕様を必須にするか、質問をどの程度積極的に行うか、どのreviewer tierを必須にするかはworking agreement/model profileの責務です。

## Workflow

1. **Known facts**: 依頼、既存コード、schema、関連docsから既に決まっていることを抽出する。依頼の目的と、この変更がその目的に必要な理由を先に書く。目的に直接効かない前提整備から着手しない。
2. **Investigate**: repository、currentな公式資料、SDK/type、利用可能な実データを調べ、自分で解消できる未決事項を閉じる。同じ要求を既に満たしている仕組み（platformのnative機能、organizationの共通基盤、他teamの運用）がrepositoryの外にないかも調べる。
3. **Decision boundary**: reversibleな局所判断はassumptionとして明記できる。product/design/security/data semanticsなど、結果が長く残る複数案はユーザー決定として残す。
4. **Canonical spec**: Inputs/Outputs、Data Model、Interface、Error Handling、Non-functional Requirements、Out of Scope、Acceptance Criteria、Assumptionsを文書化する。
5. **Technical verification**: 外部service/API/runtime capabilityに依存する方式は、仕様へ固定する前に実現可能性を検証する。詳細は [references/technical-investigation.md](references/technical-investigation.md)。
6. **Lifecycle / migration pitfall check**: runtime境界・process lifecycle、component追加・移行・削除が関わる設計は、参照先のpitfall確認をspecの決定として扱う。詳細は [references/runtime-boundary-and-lifecycle.md](references/runtime-boundary-and-lifecycle.md) と [references/migration-and-removal.md](references/migration-and-removal.md)。
7. **Adversarial review**: reviewが要求される場合、spec単体で実装できるかを独立contextで検査する。contractは [references/adversarial-review.md](references/adversarial-review.md)。
8. **Handoff**: material decisionとrequired reviewが閉じたcanonical specを実装入力にする。

## Questions to the user

ユーザー判断が必要なときは、実装を分岐させる項目だけを質問します。固定の質問数や往復回数をこのskillでは定義しません。調査で決まることをユーザーへ転送しないことを優先します。

## Exit Criteria

canonical specは少なくとも次を満たします。

- [ ] 目的と、この変更がその目的に必要な理由がOverviewに書かれている
- [ ] 新規に作るcomponentごとに、platformのnative機能と既存の運用では満たせない理由が記録されている
- [ ] 起動trigger、発火頻度、複数回または同時に起動した場合の挙動、既存の実行経路との重複が確定している
- [ ] 入力と出力が具体例付きで定義されている
- [ ] 永続dataがある場合、data model/schemaが確定している
- [ ] 技術stackとruntimeが確定している
- [ ] 外部service/API/runtime capabilityのmaterialな前提が検証されている
- [ ] operational shape（resident / periodic / per-invocation）とparent/child所有権、clock semanticsが確定している
- [ ] component追加・削除・migrationが既存exports / call sites / intermediate statesへ与える影響を確認している
- [ ] 主要なerror/edge caseの挙動が定義されている
- [ ] Out of Scopeが明記されている
- [ ] 検証可能なAcceptance Criteriaが列挙されている
- [ ] assumptionとユーザー決定が区別されている
- [ ] spec単体を別agent/modelへ渡しても、会話履歴から情報を補わず実装できる
- [ ] working agreementが要求するreview gateがある場合、その結果が追跡できる

## Spec Document

repositoryに慣習があれば従い、なければ `docs/spec/<slug>.md` を使います。

推奨構成:

- Overview
- Inputs & Outputs
- Data Model
- Tech Stack
- Interface
- Error Handling
- Non-functional Requirements
- Out of Scope
- Acceptance Criteria
- Assumptions
- Technical Investigation
- Adversarial Review（要求される場合）

実装中にmaterialな仕様変更が発生したら、会話内だけで処理せずcanonical specを更新します。
