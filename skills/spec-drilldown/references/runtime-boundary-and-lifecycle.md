# Runtime境界とlifecycle

canonical specが扱うcomponentのruntime境界・process lifecycleの曖昧さは、実装結果を直接分岐させる。調査で確定し、specへ明記する。

## Operational shape

採用方式がresident daemon / 周期execution / invocationごとprocessのどれかを、稼働実績またはprovider公式資料から確認する。推測で「常駐しているはず」と仮定しない。既存workerのstartup方法・scheduling（systemd unit、cron、platform trigger）を調査してspecへ記録する。

## 境界の優先順位

abort（cancel / shutdown）path、cleanup（lock・socket・subprocess等の解放）、completion（成果物の確定）の優先順位と、cleanupが走る条件を仕様で明示する。「abort時はcleanupしない」のような暗黙の分岐を残さない。

## Clock semantics

同一system内で複数のhandlerが異なるclock source（wall clock / monotonic / platform-provided now()）を参照している場合、境界判定はhandlerごとに使用するclockを確定させる。monotonicityの保証と、テストで時刻を進める方法（fake clockの注入可否）をspecに書く。SQLite `CURRENT_TIMESTAMP` 等のruntime既定値を使う場合は、実測でformatとtimezoneを確認してから境界比較へ採用する。

## Parent / child所有権

- 親の生存確認は`process.ppid`に依存しない。起動時に親のpid（またはsession id）を明示的に渡し、そのidの生存を判定する。
- 親の死に方（正常exit、kill -9、crash）ごとにchild processの生存状態と、socket / lock / broker connection / DB sessionの残りを列挙する。
- 兄弟processが同一lock・socket・broker connectionを共有する場合、parent/child関係だけでなく、そのresourceをtouchしうる全subprocessを列挙してcleanup責務を割り当てる。
- 同一subprocess typeが複数のcall siteから起動されている場合、cleanup対象のscopeをcall siteごとに確認する（1箇所の修正で全起動経路をカバーできると仮定しない）。

## Dependency runtimeのself-close

使用する外部runtime（broker connection、SDK client等）がidle・timeout・内部errorで自らcloseする仕様かを公式資料で確認し、closeを検知して再確立するdesignをspecへ含む。closeしない前提のdesignは採用しない。

## 新しいwaiting path

lock、retry、heartbeat、wait loopなど新しいwaiting pathを設計したら、そのpath自体のfailure handling（待ち続けるときの停止条件、timeout、watchdog）を定義する。resource cleanupの議論と区別せず、waiting path側のfailureもexit criteriaに含める。

## Detached process

起動後のprocessが参照するCLI・script・socket pathはabsolute pathで渡す。相対pathは起動環境のcwdに依存し、worker cwdがdev環境と異なる場合にfailする。specへpath解決規則（config由来のabsolute化）を記録する。

## Durable recordのsecret policy

Issue本文・comment・log等のdurable recordへ診断情報を保存する際、secret値そのものをコピーするか、値を含まない参照（source path、コマンド、id）だけを保存するかをspecのdesign decisionとして扱う。秘密のコピーを前提にしたdiagnostic designを黙って採用しない。

## 外部mutationの再実行

designが「externalなplace / create / post」を行う場合、re-execution時に既存対象を検出してskipする条件を持たせる。providerのidempotencyに委譲する場合は、keyのscope・有効期間・衝突時の挙動を検証済みで記録する。未検証のprovider guaranteeを重複防止の根拠にしない。途中失敗した試行の再実行は、この検出条件またはユーザーの明示確認のどちらかを必須とし、無確認のblind re-runをdefaultにしない。
