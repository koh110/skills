---
name: development-frontend
description: 'TRIGGER when: creating or editing .tsx/.jsx/.css/.scss files, creating or editing React components, writing JSX with conditional rendering, modifying pages/layouts in Next.js, or debugging responsive frontend layout. Enforces zod/mini validation, shared UI conventions, React best practices including Activity for show/hide, useEffect restrictions, component patterns, and effective responsive CSS verification.'
---

## General Guidelines

- 共通UIを優先して利用する
- 同じデザインの重複を見つけたら共通UIへの切り出しを提案する。依頼されていないリファクタリングは行わない
- 各ガイドラインのNG/OKコード例は [references/react-patterns.md](references/react-patterns.md) にある

## Zod Guidelines

- zodを利用する場合は `zod/mini` を利用する
  - `import * as z from 'zod/mini'`
  - ref: https://zod.dev/packages/mini

## Responsive Layout Verification

- レスポンシブUIの変更では、media queryやselectorの宣言が存在するだけで完了扱いにしない。source order、specificity、`!important`、DOM順序を含むcascade後の実効値を確認する
- `!important`は原則使わない。必要に見える場合はselectorの責務・コンポーネント境界・cascadeを見直す
- 対象ブラウザ範囲で安定して利用できる最新の標準CSS機能を優先する。コンポーネント自身のサイズに応じたレスポンシブ挙動には、viewport全体に依存するmedia queryよりcontainer query（`container-type` / `@container`）を基本とする
- `container-type`はcontainmentによってintrinsic sizingや`@container`の適用範囲に影響するため、導入時はcontainer自身のサイズ計算と子要素の実効styleを確認する
- 対象となる狭い幅・短い高さ・長い文言などのviewport条件を明示し、computed styleまたはDOMの実測geometryで、主要な操作対象・本文・ダイアログが重ならず到達可能であることを確認する
- breakpointやlayout geometryに影響しないCSS変更（色、typography tokenなど）にはgeometry検証は不要。CSS/レイアウト変更がある場合のcascade実効値確認は省略しない
- 色変更が含まれる場合は、実ページのcomputed foreground/backgroundを通常・hover・focusで確認し、テキスト・操作要素のコントラストとfocus indicatorの視認性を評価する。themeやCSS cascadeを考慮し、source tokenだけでPASSにしない
- CSS/build pipelineがcompiled assetを生成する場合は、最終build後のassetが検証したsourceと一致することを確認する

## React Guidelines

- ReactのコンポーネントはArrow Functionではなく通常のFunctionを利用する
- useEffectを変更検知で利用することを禁じる
  - 下記のドキュメントを参考に必要な場合に限りuseEffectを利用
  - ref: https://react.dev/learn/you-might-not-need-an-effect
- useEffectでAPI Callすることを禁じる
- useCallback, useMemoの利用を避ける
  - パフォーマンスに問題が発生した場合のみ利用を検討する
- propsはinterfaceではなくtypeで定義する
- 既に存在する型は再定義を禁じ推論で導出する（propsに限らずコンポーネント内のすべての型に適用）
  - 導出元の優先順と判断フローは [references/type-inference.md](references/type-inference.md) にある
- コンポーネント表示/非表示の制御はActivityコンポーネントを利用する
  - `import { Activity } from 'react'`（React 19.2+）
  - `<Activity mode={condition ? 'visible' : 'hidden'}>` パターンを使用する
  - `{condition && <Component />}` のような条件付きレンダリングではなく Activity を優先する
  - 例外1: type が絞り込めないケース（例: `null` から non-null への型ナローイング）のみ Activity を利用しない
  - 例外2: プロジェクトの react バージョンが Activity 未対応（< 19.2）の場合は条件付きレンダリングを使う（存在しない API を import して build を壊さない）
- コンポーネントをArray.prototype.mapで描画する場合のcallback関数は必ず `{}`, `return` を用いて記述する
- client sideでのformはreact-hook-formを利用する
- React Native の `multiline` TextInput で `blurOnSubmit` を使う場合、Enter-to-submit はデスクトップ（物理キーボード前提）だけで有効にする。iOS/Android のソフトウェアキーボードの Return は Shift 修飾を持たず、`blurOnSubmit` が truthy だと常に送信扱いになり改行できない。`Platform.OS === "web"` でゲートし、ネイティブモバイルは Discord 同様に Return=常に改行・送信は専用ボタンのみとする
- componentのresetは対象コンポーネントのkeyを変更して行う

## React Hook Form Guidelines

- formデータの保持にuseStateを利用せず、react-hook-formの機能を活用する
- checkboxやselect等のフォーム要素は `register` で直接バインドし、`watch` + `setValue` による手動ハンドリングを禁じる
- input, select 等のtagを利用する共通コンポーネントは `value` での制御ではなく `defaultValue` を使用する（`value` はユーザー操作を上書きする可能性がある）
  - 既存の `defaultValue` ベースの共通コンポーネントを `value` 制御へ変更しない（破壊的 API 変更になり他の利用箇所を壊す）
  - 値のクリアやリセットは `value=''` 制御ではなく React の `key` 更新による再マウントで行う
- checkbox配列の `defaultValues` はDOM valueと型を一致させる（DOM valueは常に `string` のため、`string[]` で定義する）
  - submit時に `data.organizationIds.map(Number)` 等で数値変換する
- フォーム全体のリセットは `reset()` ではなく、React の `key` を更新してコンポーネントを再マウントする

## Next.js Guidelines

- ページ単位でのみ共通のUIは各pageをバーチャルルートで共通化し、`{pagedir}/_components/index.ts` にまとめる
- API通信パターン
  - **GET（データ取得）**: Server Actions（`actions.ts`）で実装する
    - `'use server'` + `server-only` で認証・キャッシュタグ管理をサーバーサイドで行う
    - `Result<T, string>` 型で返す
  - **POST/PUT/DELETE（データ変更）**: Proxy経由のクライアントサイド関数で実装する
    - `features/` 配下のclient.tsにAPI関数を定義し、`/proxy/api/...` 経由でリクエストする
    - ダイアログコンポーネントでは `onSubmit` で送信し、送信中・errorなどのsubmit状態だけを `useState` で持つ（formの値はreact-hook-formで持つ）。成功時は `onSuccess` コールバックで親に通知する
