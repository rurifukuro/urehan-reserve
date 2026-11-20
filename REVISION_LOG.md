# REVISION_LOG — urehan-reserve（取り置き予約・一般参加者向け Web）

レジさぽっ！（urehan）の「取り置き予約」機能の買い手側。サークルが公開したお品書きを
`/#/r/<slug>` で表示し、一般参加者がニックネーム＋品・個数を入力して取り置きを予約できる。
バックエンドは とれはんっ！／レジさぽっ！と共通の Supabase（migration `0019_reservations.sql`）。

> 🔴 **Rev 番号の採番は Rev15 を境に変わっている**（2026-08-26 に git log で実測して判明）。
> - **Rev1〜Rev15**: 本アプリで独立採番していた（旧方針）。
> - **Rev84 以降**: **urehan 本体の Rev 番号をそのまま使う**。買い手ページの変更は
>   ほぼ必ず本体（サーバー／売り手アプリ）の変更と対になって出るため、番号を割ると
>   「どの本体 Rev と一緒に出たのか」が追えなくなる。
> - 独立採番へ戻さない＝**Rev16〜Rev83 は永久に欠番**。番号の穴を埋めようとしないこと。
>
> 1指示 = 1Rev = 1コミット ＋ 本ログ追記を徹底する。

---

## Rev9 — 予約送信エラーに品目名・上限詳細を表示（migration 0026 連携）（2026-07-01）

一般参加者（買い手）が「取り置きを予約する」を押した際、サーバー側で `item_limit_per_person_exceeded` / `item_max_qty_exceeded` が発火した時に **どの品目がどの上限に何点超えたか** を画面に明示する。

### 背景
- サーバーは migration 0024（本番適用 2026-07-01）で品目別限数を検査していたが、英字コードだけを返していた。
- Rev7 の onSubmit にはこれら新エラー種の分岐が **無く**、既定の「予約の送信に失敗しました。通信状況をご確認ください。」に落ちていた。
- 買い手側から見ると「限数バグが直っていない」ように見えた（実際はサーバー側で正しく弾かれていた）。
- migration 0026（本番適用 2026-07-01）でサーバーが日本語詳細文言を返すよう改修。本 Rev はそれを画面表示する。

### 変更（src/pages/ReservePage.tsx）
- `onSubmit` の catch 節：
  - `msg.includes('item_limit_per_person_exceeded')` → コロン以降の詳細文言をそのまま `setSubmitError` に渡す。旧サーバー用に汎用文言フォールバックも残す。
  - `msg.includes('item_max_qty_exceeded')` → 同上。
- 表示例：「「新刊小説A」はお一人様1点までです（既に1点予約済み、今回1点追加）」
- 「「アンソロジーZ」は頒布上限15点に達しました（既に15点予約済み、今回1点追加）」

### 動作確認
- `tsc -b && vite build` 通過（EXIT=0・新バンドル `index-BGd5dxLu.js` 446.36 kB）。
- サーバー側 REST 直叩き（`P0001 "page not found"`）で schema cache が 0026 版で生きていることを確認済み。
- 実存ページでの発火は本番 Pages デプロイ後にユーザー端末で再現テスト。

## Rev8 — 品目別限数/頒布上限の表示・ステッパー制限を追加（2026-07-01・記録追いつき）

migration 0024 の品目別 `limitPerPerson`/`maxQty` に対応する UI を追加。

### 変更（src/pages/ReservePage.tsx / src/lib/types.ts）
- `PageItem` 型に `limitPerPerson?: number | null` / `maxQty?: number | null` を追加（サーバー戻り値の追加フィールドに整合）。
- `itemMaxQty(it)` helper：品目ごとの上限（limitPerPerson＞0なら限数、それ以外は 99）を返す。
- `setItemQty` を上限クランプ付きに変更。
- ステッパーの「＋」ボタンに `disabled={n >= max}` を追加。
- 品目名下に `.item-limits`（`.limit-tag`）でタグ表示：
  - 「（お一人様N点まで）」（limitPerPerson＞0）
  - 「（頒布上限 N点）」（maxQty＞0）
- catch 節に `item_limit_per_person_exceeded` / `item_max_qty_exceeded` の汎用文言分岐を追加（Rev9 で詳細版に上書き）。

### 記録追いつき理由
- Rev8 のコミット時（`c063442`）に本 LOG へのエントリ追加を忘れていた。1指示=1Rev=1コミット＋本ログ追記のルールに反していたので Rev9 のコミット内でまとめて追いつく。

## Rev7 — 取り置き予約にパスワード保護・上限・警告強調・受取番号ディープリンク転送を追加（A-1/A-2/A-4/C-1）（2026-07-01・記録追いつき）

migration 0023 の password_hash / max_reservations 追加と、`get_reservation_page` の戻り値追加（has_password / max_reservations）に整合する買い手側 UI。

### 変更
- `src/lib/types.ts`：`ReservationPage` に `has_password: boolean` / `max_reservations: number | null` を追加。
- `src/pages/ReservePage.tsx`：
  - `page.has_password` の場合にパスワード入力欄を表示。空欄で送信すると `password_required` を分岐表示。誤入力は `password_mismatch` で「パスワードが正しくありません。」。
  - `reservation_limit_reached` を「予約が上限に達しました。」で分岐表示。
  - 受取番号の表示を強調＋警告ボックス（「スクリーンショット保存を強くおすすめします」）。
  - Rev5/6 のディープリンク（`torehan://reserve?slug=…&rno=<受取番号>`）に受取番号 `rno` を付与し、とれはんっ！側で照合できるように。
- `src/lib/api.ts`：`createReservation` に `password?` 引数追加、`p_password: password || null` を渡す（migration 0023 の 6-arg シグネチャに整合）。

### 記録追いつき理由
- Rev7 のコミット時（`929d69d`）に本 LOG へのエントリ追加を忘れていた。Rev8 と同時に Rev9 で追いつく。

## Rev6 — とれはんっ！起動ディープリンクの未起動フォールバックを追加（横断設計レビュー指摘D）（2026-06-30）

3アプリ横断の設計レビューで挙がった「ディープリンク導線が未インストール時に無反応で行き止まりになる」点を強化。
Rev5 の `torehan://reserve?slug=…` は `<a href>` でアプリ起動を試みるが、アプリ未導入だとカスタムスキームが
無反応になり、ユーザーが「押しても何も起きない」状態で詰まる懸念があった。

### 変更（ReservePage.tsx の TorehanCta）
- `<a href>` のネイティブ遷移はそのまま走らせる（`preventDefault` しない＝モバイルで最も確実）。`onClick` で起動を試み、
  **1.8秒後もページが前面（`document.visibilityState === 'visible'`）なら未起動の可能性が高い**と判定して、
  入手導線（ポータルへのボタン）を目立つカードで表示する。
  - アプリを起動できた人にはブラウザが hidden になるため**フォールバックは出ない**（誤爆抑制）。
- CTA 文に「インストール済みの方は下のボタンで開けます」の注記を追加。
- `src/index.css`：`.torehan-cta-note`／`.torehan-cta-fallback`／`.torehan-cta-fallback-text` を追加。

### 動作確認
- `tsc -b && vite build` 通過（EXIT=0・新バンドル `index-C4RPRmAS.js`）。
- ⚠ **デプロイ（GitHub Pages 再公開）は WEB9 承認後**。Rev6 を反映して公開する。

## Rev5 — 予約完了画面に「とれはんっ！」起動導線を追加（項目3）（2026-06-30）

取り置き完了後、予約したサークルの頒布物を買い手向けアプリ「とれはんっ！」の自分のお品書きリストへ
そのまま登録できる導線を追加。完了画面（受取番号の下・取消ボタンの上）に CTA カードを設置。

- `src/pages/ReservePage.tsx`: `TorehanCta`（新規・同ファイル内）を完了画面に追加。
  - 「とれはんっ！で開く」ボタン＝`<a href="torehan://reserve?slug=<slug>">`。モバイルのカスタムスキーム起動が
    `<a>` で最も確実。とれはんっ！側が slug を受けて `get_reservation_page` でこのサークル＋お品書きを取得し
    ローカル登録する想定（とれはんっ！本体の受信処理は別リポジトリで対応）。
  - アプリ未導入の人向けにポータル `https://rurifukuro.github.io/torehan/` への案内リンクを併記。
  - とれはんっ！の機能紹介文（無料お品書き管理／当日の買い回り・予算管理）も掲載。
- `src/index.css`: `.torehan-cta`/`.torehan-cta-title`/`.torehan-cta-text`/`.btn-as-link`/`.torehan-install` を追加。

### 動作確認
- `npx tsc -b` 通過（EXIT=0）。
- ⚠ **デプロイ（GitHub Pages 再公開）は未実施＝WEB9 で承認後にまとめて公開（Rev4＋Rev5 を1回で）。**

## Rev4 — 取り置きページの品目重複表示を防ぐ重複排除（項目2）（2026-06-30）

売り手側（レジさぽっ！ Rev21）でセット名の 🎁 二重付加を是正したのと対で、買い手ページにも
**key 基準の重複排除**を防御的に追加。二重公開・絵文字重複などで同じセットが複数行に増えて
見えるのを防ぐ（`it.key || it.name` を一意キーに先頭優先で残す）。

- `src/pages/ReservePage.tsx`: 表示用 `items` の安定ソート前に dedup を挿入。

### 動作確認
- `npx tsc --noEmit` 通過（エラーなし）。
- ⚠ **デプロイ（GitHub Pages 再公開）は未実施＝項目3（完了画面のとれはんっ！導線）も入れてから1回でまとめて承認依頼（WEB9）。**

## Rev3 — 自動〆切（close_at）超過時に「受付終了」を表示（2026-06-28）

売り手が設定した自動〆切（`close_at`・migration 0020）の定刻を過ぎたら、買い手の予約フォームを出さず
「受付は締め切られています」を表示する。**サーバーも `create_reservation` で同条件を弾く**ので二重の安全。
ここは押す前に受付終了を見せる**表示用ガード**（押してエラーになる前にUIで止める）。

- `types.ts`: `ReservationPage` に `close_at: number | null` を追加（get_reservation_page が返す列・0020）。
- `api.ts`: `close_at` を数値へ正規化（PostgREST が bigint を文字列で返す場合に備える・不正値は null）。
- `ReservePage.tsx`: `closed = !is_open || (close_at != null && now >= close_at)` を導入。手動締切と自動〆切超過を
  まとめて「受付締切」ボックス表示に分岐（従来は `!is_open` だけ判定していた）。

### 動作確認
- `npx tsc --noEmit -p tsconfig.app.json` 通過（EXIT=0）。
- ⚠ **デプロイ（GitHub Pages 再公開）は未実施＝ユーザー承認待ち（WEB9: Web公開は許可制）。**

## Rev2 — 公開お品書きの並び順を「セット上・単品下」に統一（2026-06-28）

レジさぽっ！本体 Rev6 と同じ並びへ揃えた。`ReservePage` で表示用 `items` を安定ソートする
（`kind === 'bundle'`＝セットを上・`'product'`＝単品を下、同種内は公開時の順序を維持）。
予約フォーム・完了画面の内訳もこの順に従う（`selected` は表示順から生成されるため）。

### 動作確認
- `npm run build`（tsc -b && vite build）通過（EXIT=0）。
- preview（ライブ DB）で格納順 [単品A, セットX, 単品B, セットY] のページを開き、
  表示が [セットX, セットY, 単品A, 単品B] になることを確認。検証データは後始末済み。

### 公開（2026-06-28・ユーザー承認済み）
- GitHub リポジトリ `rurifukuro/urehan-reserve`（public）を作成し `main` を push。
- GitHub Pages を「GitHub Actions」ソースで有効化 → `Deploy to GitHub Pages` ワークフロー成功。
- 公開URL **https://rurifukuro.github.io/urehan-reserve/** が HTTP 200（title「取り置き予約」、
  アセットは `/urehan-reserve/` 配下）。レジさぽっ！本体が生成する買い手URL
  `…/urehan-reserve/#/r/<slug>` の **404 が解消**。
- 検証用テストページ `__sort_test__` を本番 SQL Editor から削除（後始末完了。REST で rows=0 確認）。

---

## Rev1 — 取り置き予約 Web アプリ 初期実装＋ベースライン（2026-06-28）

concafe-yoyaku の Vite 雛形（React19 + TS strict + HashRouter + GitHub Actions Pages デプロイ）を
土台に、買い手向け取り置きページを新規実装した。

### 画面
- `/#/r/:slug` … 取り置きページ。`get_reservation_page` でお品書き（単品＋セット）を表示 →
  個数ステッパー → ニックネーム（任意）→「取り置きを予約する」で `create_reservation` を呼び、
  **受取番号**を発行・大表示。完了画面から本人キャンセル（`cancel_reservation`）も可能。
  受付締切（is_open=false）・品物0件・ページ未存在・通信失敗の各状態を出し分け。
- `/` … slug 無しの案内（個別URLからアクセスする旨）。

### 構成
- `src/lib/supabase.ts` … 共通 Supabase（anon/publishable・公開安全値）。Auth セッション無し。
- `src/lib/api.ts` … 3 RPC（get_reservation_page / create_reservation / cancel_reservation）の口。
  集合返し RPC の戻りは配列＝先頭行を取る。合計はサーバー再計算（クライアント値を信用しない）。
- `src/lib/installId.ts` … 本人キャンセル照合用の端末ID（localStorage・個人特定しない）。
- `src/lib/types.ts` / `src/lib/format.ts` … 型と金額表示。
- `src/pages/ReservePage.tsx` / `HomePage.tsx`、`src/index.css`（モバイルファースト）。
- `.github/workflows/deploy.yml` … `main` push で Pages へ（`VITE_BASE_PATH=/urehan-reserve/`）。
  CI で `.env` を再生成（anon キーは公開安全値）。`VITE_SUPABASE_URL` も注入。

### 動作確認
- `npm run build`（tsc -b && vite build）通過（EXIT=0）。
- preview（dev server）で実画面確認:
  - `/` 案内ページ描画 OK。
  - `/#/r/<未適用slug>` … migration 0019 未適用のため `get_reservation_page` が PGRST202 →
    「読み込みに失敗しました」エラーカードを正しく表示（ルーティング＋RPC配線＋例外処理を確認）。
  - 一時デモモック（確認後に撤去済み・痕跡なしを grep 検証）で、フォーム（ステッパー／合計の
    リアクティブ更新 ¥3,600／ニックネーム入力）と完了画面（受取番号・内訳・合計¥6,200・取消）の
    描画をモバイル幅で確認。コンソールエラー無し。

### 適用・検証ログ（2026-06-28 追記）
- **migration 0019 本番適用 完了**: `とれはんっ！/supabase/migrations/0019_reservations.sql` を
  Supabase SQL Editor（プロジェクト vuazrgebojcnyjcnhpuq / PRODUCTION）で実行＝Success。
  非破壊（新規テーブル2＋RPC6＋RLS の追加のみ。既存 とれはんっ！ 資産は無変更）。
- **REST/RPC 再検証 合格**: anon キー経由で upsert→get→create→list の一連、別トークン list の
  token mismatch（HTTP 400）拒否、テーブル直アクセス（HTTP 401 permission denied）を確認。
  `get_reservation_page` は `owner_token_hash` を返さない（秘密非漏洩）ことも確認。
- **Web 買い手 end-to-end 合格**: preview（ライブ DB）で実 slug `__e2e_demo__` を開き、
  UI から数量入力→合計 ¥2,900 のリアクティブ更新→予約→**受取番号「1」**発行、を確認。
  売り手側 `list_reservations` に nickname/内訳/合計/pending が反映。検証データは後始末済み。
- **残（要ユーザー操作）**:
  - レジさぽっ！アプリ（Rev11）UI 側からの「公開」「取り置き一覧」表示は実機での最終確認が未了
    （RPC 配線自体は上記で実証済み・アプリは tsc 通過）。
  - **GitHub Pages 公開**: 2026-06-28 ユーザー承認のうえ実施済み（Rev2「公開」節を参照）。公開URL は HTTP 200・404 解消済み。

---

## Rev10（2026-07-02）— 予約ページから「頒布上限」表示を除去（ユーザー指摘④）

### 背景
Rev8 で品目ごとに「（頒布上限 N点）」タグを表示していたが、在庫数を買い手に見せない方針の指摘を受け除去。
（「表示しないように」の指摘に対し Rev9 時点で残存していたものの是正）

### 変更
- `ReservePage.tsx`: `maxTag`（頒布上限 N点）の生成・表示を削除。「（お一人様N点まで）」の limitTag は維持。
- **ステッパーの上限制御（`itemMaxQty` による＋ボタン disabled）は機能として維持**＝表示だけを消し、
  上限超過の予約自体は従来どおり不可（サーバー側 RPC の上限チェックも Rev9 のまま）。

### 動作確認
- `npx tsc --noEmit` EXIT=0・`npm run build` 成功。
- GitHub Pages 再デプロイ（push → Actions）＋実 HTTP 検証は本 Rev コミット後に実施。

---

## Rev11（2026-07-02）— 予約完了画面のとれはんっ！連携リンクに予約品目 key を追加（ユーザー指摘⑤）

### 目的
「予約ページからとれはんっ！を開いてローカルリストに保存した際、自分が予約した物に最初から
欲しいチェックが入っているようにして欲しい」への対応（送信側）。

### 変更
- `ReservePage.tsx`:
  - `TorehanCta` に `reservedKeys`（買い手が実際に予約した品目の key 群 = `orderedItems.map(it => it.key)`）を追加。
  - ディープリンクを `torehan://reserve?slug=…&rno=…&items=key1,key2`（URL エンコード済みカンマ区切り）に拡張。
    key は urehan 側の品目識別子 `'p<productId>'` / `'b<bundleId>'`（英数字のみ＝カンマ安全）。
  - 予約 0 件（理論上ない）の場合は `items=` を付けない＝旧リンク互換。
- 受信側はとれはんっ！ Rev233（`parseReserveLink` で `items=` をパースし、一致品目を `is_checked: 1` で登録）。

### 動作確認
- `npx tsc --noEmit` EXIT=0・`npm run build` 成功。
- GitHub Pages 再デプロイ＋実 HTTP 検証は本 Rev コミット後に実施（Rev10 検証と合わせて実施）。

---

## Rev12（2026-07-02）— 受取番号の再表示（提案1）

### 目的
受取番号が「その場限りの表示」で、ページを閉じる・ブラウザが落ちると番号を確認できなくなっていた。
予約結果を端末（localStorage）へ保存し、同じ端末・ブラウザで再訪したときに完了画面を復元する。

### 変更
- `src/lib/lastReservation.ts`（新規）: slug 単位キー `urehan_reserve_last_v1:<slug>` に
  `{reservation_id, pickup_no, items, savedAt}` を保存/復元/削除。TTL 30日（同じ slug が別イベントへ
  再利用された場合の混同防止）。localStorage 不可（プライベートブラウズ等）でも例外を握って動作継続。
- `ReservePage.tsx`:
  - ページ読込成功時に `loadLastReservation(slug)` → あれば `result`/`orderedItems` を復元し完了画面を表示。
  - 予約成功時に `saveLastReservation(slug, r, selected)`。
  - キャンセル成功時に `clearLastReservation(slug)`（取り消した番号は再表示しない）。
  - 完了画面の合計を `orderedTotal`（確定内訳 `orderedItems` 由来）へ変更。従来は選択中 qty 由来の
    `total` を表示しており、復元表示では qty が空＝¥0 になってしまうため。
  - 注意文言を「同じ端末・ブラウザで開き直すと再表示できます／別端末に備えてスクショ推奨」へ更新
    （「この画面にしか表示されません」は Rev12 以降は不正確）。

### 動作確認
- `npx tsc --noEmit` EXIT=0・`npm run build` 成功。
- GitHub Pages 再デプロイ＋実 HTTP 検証（WEB5）を本 Rev コミット後に実施。

---

## Rev13（2026-07-02）— お品書き画像プレビュー＋拡大表示、ディープリンクに予約個数（記録追いつき）

※ 実装・コミット（`0220ff3`）は 2026-07-02 に完了していたが REVISION_LOG への記録が漏れていた。
Rev15 の記録ドリフト是正で追記（実体の変更なし・コミット内容から復元）。

### 変更
- `ReservePage.tsx`: 予約ページにお品書き画像ギャラリーを追加＋タップでライトボックス拡大表示。
  フォーム画面・完了画面の両方に配置。
- `TorehanCta` のディープリンクを `key:qty` 形式へ変更＝**予約した個数**まで とれはんっ！ 側へ転写。
  （Rev11 は key のみだったため、受信側が「1個」でしか登録できなかった）
- `src/index.css`: ギャラリー／ライトボックスのスタイル（+72行）。

---

## Rev14（2026-07-02）— お品書きギャラリーを中央配置（記録追いつき）

※ コミット `e7c0697`。Rev13 と同じく記録漏れを Rev15 で追記。

### 変更
- `src/index.css`: ギャラリーの並びを左寄せ→中央寄せへ（2行）。画像が1〜2枚のとき左に寄って
  見栄えが崩れていたため。

---

## Rev15（2026-07-31）— 公開ページ全画面に削除依頼の窓口（UGC-PATH / App Store 1.2(d)）

### 目的
レジさぽっ！本体の批判的チェック（Rev71 ラウンド5）で検出した **UGC-PATH 違反の Web 側** の是正。
この取り置き予約サイトは **アプリ未導入の第三者でも URL さえ知っていれば閲覧できる公開面** で、
サークル名・頒布物名・**お品書き画像**が載る。にもかかわらず、掲載された当事者（例: 自分の作品を
無断で載せられた人）が運営へ連絡する手段がページ上に一切無かった。
「連絡先はアプリ内の問い合わせにある」は **アプリを持っていない当事者には届かない**＝
App Store ガイドライン 1.2(d)（公開された連絡先）を公開ページ側で満たしていなかった。

### 変更
- `src/components/SiteFooter.tsx`（新規）: 削除・修正依頼の窓口を示す共通フッター。
  連絡先は `rurifukuro@gmail.com`（R17＝ストア掲載のサポート窓口と同一。窓口を分岐させない）。
  `mailto:` にしたのは、閲覧者がアプリ・アカウント無しで即座に連絡できる唯一の手段だから。
  対応方針（原則24時間以内に確認し不適切なものを削除）も明記。
- `src/pages/ReservePage.tsx`: インライン定義していたフッターを上記コンポーネントへ移し、
  **4分岐すべて**（予約フォーム／完了画面／`notfound`／`error`）に結線。
- `src/pages/HomePage.tsx`: カード末尾に結線。
- `src/index.css`: `.site-footer`（上マージン20px・上パディング12px・上境界線1px）。

### 横断展開（批判的チェック 大原則5）
着手時点では予約フォームと完了画面の2分岐にしか入っておらず、**「ページが見つかりません」に
着地した人＝まさに掲載を取り下げてほしかった人**が連絡先へ一切たどり着けなかった。
このサイトが返しうる画面を全列挙して5箇所すべてへ結線した。
新しい画面／ルートを足すときは `SiteFooter` への結線を**同じ Rev で**行うこと（コメントにも明記）。

### 動作確認
- `npm run build`（`tsc -b && vite build`）成功＝`✓ 69 modules transformed` /
  `dist/assets/index-XLcfs6rE.js 448.75 kB`。
- ローカル dev（`http://localhost:5174`）で実 HTTP 取得し、ホーム画面にフッター本文が
  レンダリングされることを確認（WEB5/7）。
- GitHub Pages への反映は本 Rev の push で GitHub Actions が自動デプロイ（WEB9＝ユーザー承認済み）。

### 記録ドリフト是正
本 Rev の着手時、`git log` の HEAD が Rev14 なのに REVISION_LOG の最終記録が Rev12 だった
（Rev13/Rev14 が未記録）。上記の通り2件を追記して 3点（git HEAD / REVISION_LOG / 実装）を一致させた。

---

## 記録追いつき（2026-08-26 実測）— Rev84 / Rev86 / Rev87 / Rev88

Rev151 の着手時に3点照合したところ、**git HEAD が Rev88 なのに本ログの最終記録は Rev15** だった。
＝Rev84 以降の4件が未記録のまま10日以上放置されていた（[[feedback_rev_record_drift_guard]] の実被弾と同型）。
本文の再構成は行わず、**コミットから読み取れる事実だけ**を後追いで残す（推測を書かない）。

| Rev | commit | 内容 |
|---|---|---|
| Rev84 | `246e00b` | 取り置き予約 Web の冪等キー・タイムアウト・保存失敗の可視化 |
| Rev86 | `e87db6f` | `PageItem` から `maxQty` を削除（サーバー側 0064(B) と対） |
| Rev87 | `25e9ecc` | 公開ページのお品書き画像 URL を表示の直前で origin 検証（本体 Rev87 ラウンド18 J-1） |
| Rev88 | `2271ac4` | 批判的チェック19ラウンド目: 冪等キーを持ったまま内容だけ変わるのを防ぐ／締切判定を端末時計で閉じない |

※ Rev85 に相当するコミットはこのリポジトリに無い（本体側だけの Rev）。
※ `b858567` は「レジさぽっ！Rev83」名義のコミット（当日は会場の価格・税設定で会計する旨の明記）。

---

## Rev151（2026-08-26）— 予約フォームに「備考（任意）」を足す

**ユーザー指示（verbatim・レジさぽっ！本体セッション）**:
「**取り置きページに取り置き予約をする人からの備考も記載できるようにし、アプリ側でもその備考を見れるようにする**」

本体側は urehan の Rev151。ここは**買い手が入力する側**。

### 出す順序（🔴 逆にすると予約が1件も通らなくなる）

`create_reservation` の引数が1つ増える＝**サーバー（migration 0113）を先に本番へ上げる**。
逆順にすると、新しい Web が旧サーバーへ 8 引数で投げて **PGRST202** で全滅する。
0113 は 2026-08-26 に適用済みで、`p_buyer_note` が **DEFAULT NULL** のため
**旧7引数の呼び出しも同じ関数で解決される**ことを PostgREST の無害プローブで実測している。

### 変更

| ファイル | 何をしたか |
|---|---|
| `src/lib/api.ts` | `createReservation` に `buyerNote?` を追加し `p_buyer_note` を送る。**空文字は送らず null**（サーバーも `nullif(btrim(...),'')` で寄せているが、`''` を送ると「備考あり（中身は空）」に見える経路が1つ増える） |
| `src/lib/lastReservation.ts` | `SavedReservation.buyer_note?`。復元時に**型が違えば黙って捨てる**（復元の失敗で受取番号ごと消さない） |
| `src/pages/ReservePage.tsx` | `NOTE_MAX_LEN = 200` の `<textarea>`＋文字数カウンタ、完了画面に「お送りした備考」 |
| `src/index.css` | `.textarea`（`font-family: inherit`＝既定の等幅を止める・縦だけリサイズ可）／`.field-count`／`.mynote-box` |

### 決めたことと理由

- **上限 200 はサーバーと Web の2箇所にある**。`NOTE_MAX_LEN` の JSDoc で 0113 の `left(...,200)` と
  同じ値であることを縛った。片方だけ変えると**「入力できたのに黙って切られる」**＝
  買い手は伝えたつもりで伝わっていない、という気づけない壊れ方をする。
  `maxLength` は親切であって防御ではない（別クライアントから外せる）＝**切るのはサーバー**。
- **`disabled={contentLocked}`**（Rev88 O-3 と同じ理由）。送信結果が不明な間に備考を書き換えると、
  冪等キーで返ってくる1回目の予約（＝古い備考）と手元の控えが食い違う。
- **控えは「入力中の値」ではなく「送った値」**（`orderedNote`／`orderedItems` と同じ立て付け）。
- **完了画面に控えを出す**のは、買い手には**この画面以外に確認する手段が無い**から
  （ログインも履歴も無い＝「ちゃんと伝わったか」を確かめられるのはここだけ）。
- **注意書きに「個人情報は書かないでください」を入れた**。連絡先を取らない設計なのに
  備考へ電話番号を書かれると、**取らないと明記したデータが実際には届いてしまう**。
- `.mynote-box` は**無彩色**（サークルからのお知らせ `.note-box` はアンバー）＝
  「自分が書いたもの」と「相手からのお知らせ」を色で分ける。
  `overflow-wrap: anywhere` で、空白の無い200字がカードから溢れないようにした。

### 動作確認

- `npm run build`（`tsc -b && vite build`）＝**EXIT=0**（70 modules / `dist/assets/index-B_fC81qw.js` 453.86 kB）
- ⏳ **GitHub Pages への再デプロイは未実施**（WEB9＝Web 公開は許可制）。
  **これを出すまで備考欄は買い手に届かない**（アプリ側は先に出ても「備考なし」に倒れるだけで無害）。

---

## Rev156（2026-08-26）— GitHub Pages へ再デプロイ（Rev83〜Rev88 を本番へ）＋備考欄は出荷フラグで伏せる

### 指示（verbatim）

> まずすべて回答してまとめて自走して欲しい

判断ゲート【A3】への回答＝**「今すぐ再デプロイする」**。

### 着手して分かったこと（実測）

**① 本番は6コミット遅れていた。** `git rev-list --left-right --count origin/main...main` = `0 6`。
つまり公開中の `https://rurifukuro.github.io/urehan-reserve/` は **Rev83 より前**の状態で、
次の5件が**一度も本番に出ていない**:

| Rev | 内容 | 出ていないことの意味 |
|---|---|---|
| Rev83 | 当日は会場の価格・税設定で会計する旨を明記 | 買い手が「表示額で買える」と思ったまま当日を迎える |
| Rev84 | 冪等キー・タイムアウト・保存失敗の可視化 | 電波が切れた時に**二重予約**が起こりうる／失敗が無反応 |
| Rev86 | `PageItem` から `maxQty` を削除（サーバー 0064(B) と対） | サーバーが返さなくなった値を本番の Web はまだ見ている |
| Rev87 | お品書き画像 URL を表示直前に origin 検証 | 公開ページに**別ドメインの画像を差し込める**穴が空いたまま |
| Rev88 | 冪等キーを持ったまま内容だけ変わるのを防ぐ／締切判定を端末時計で閉じない | 買い手の控えと売り手の一覧が食い違う／端末時計をずらすと締切を越えられる |

＝**再デプロイは急ぐべきだった**（A3 の回答は正しい）。

**② ただし Rev151（備考欄）だけは、今出すと壊れる。**
備考を**読んで売り手に見せる**のはレジさぽっ！アプリ側（`ReservationManagerModal.tsx`・Rev151）で、
この Web ではない。旧版アプリは `buyer_note` を読まないので:

- サーバー（0113）は受け取って保存する＝**エラーは出ない**
- 売り手の画面には**何も出ない**
- 買い手には「送れた」ように見える

＝**失敗が誰の目にも触れない**まま、当日「備考に書いたのに」で揉める。

実測: レジさぽっ！ `app.json` の `version` は **1.0.6**。`git log -S'"version"' -- app.json` は
**Rev1 の1件だけ**＝一度も繰り上げていない。**備考を読める版（1.0.7 以降）はまだビルドすらされていない**
＝備考を読めるアプリは**1台も存在しない**。

### 是正

`src/pages/ReservePage.tsx` に**出荷フラグ `SHOW_BUYER_NOTE`（既定 false）**を置いた。

- 入力欄の JSX をフラグで囲む＝**欄ごと出さない**
- `onSubmit` の `const note` もフラグを見る＝**画面に無いのに送られる経路を作らない**
  （欄を隠すだけだと、state に残った値が飛びうる）
- 定義側の docblock に **①なぜ隠すのか ②今 false である根拠（上の実測） ③true にしてよい条件**を書いた

**なぜコミットを分けて `Rev88` までを push する方式を採らなかったか**: それだと
「次に何も考えず `git push` したら備考欄が本番に出る」＝**サイレントな事故**になる。
フラグなら出すのに `false → true` という明示的な行為が要る。

**逆順（アプリを先に出す）は無害**＝新版アプリは `buyer_note` が null なら何も表示しないだけ。
だから順序は **アプリ 1.0.7 配信 → 浸透 → このフラグを true → Web 再デプロイ** で固定する。

⚠ Rev151 節の末尾に「これを出すまで備考欄は買い手に届かない」と書いてあるのは**事実だが、
早く出す理由にはならない**（届かないのは Web が無いからではなく、**読む側のアプリがまだ無い**から）。
歴史の記録なのでその行は書き換えず、ここに読み方を残す。

### 変更ファイル

- `src/pages/ReservePage.tsx` … `SHOW_BUYER_NOTE` 新設・入力欄と送信をフラグ配下へ
- `src/lib/api.ts` … `createReservation` のデプロイ順序コメント（Rev151 で書きかけていた分をコミット）
- `REVISION_LOG.md` … 本節

### 動作確認

- `npm run build`（`tsc -b && vite build`）＝**EXIT=0**
- 本番反映は `.github/workflows/deploy.yml`（`main` への push でトリガ）

### 次にやること

- ⏳ **`SHOW_BUYER_NOTE` を true にするのは 1.0.7 が両ストアで配信され浸透してから**。
  条件は定義側の docblock が正（R74＝その時点で ASC / Play を API で数える）。
  忘れないようメモリ `project_urehan_reserve_next_fixes.md` の残TODO にも1件だけ起票した（W24-D）。

---

## Rev182（2026-09-01）— 備考欄を本番で開ける（`SHOW_BUYER_NOTE` を true）

### 指示

ユーザー指示 verbatim「**② 条件待ち（今は動かせない）⇒これは全て適用してしまう**」。
Rev156 で伏せた出荷フラグを開ける、という決定。

### 🔴 解除条件①は未達のまま開けている（見落としではない）

Rev156 の docblock が定めた解除条件は「**Rev151 を含む版（1.0.7 以降）が iOS / Android の
両ストアで配信中**であること」。この日の実測（R74・ASC / Play を API で取得）は次のとおりで、
条件は**明確に未達**である。

| 面 | 実測 |
|---|---|
| iOS App Store | 配信中は **1.0.4**。`appStoreVersions` は 1.0.4 と 1.0 の2件だけ＝**1.0.5〜1.0.7 は版そのものが無い** |
| iOS TestFlight | 1.0.7 build 11（VALID・2026-08-30） |
| Google Play production | **リリース 0 件**（クローズドテスト中） |
| Google Play alpha | 1.0.7 / versionCode 6 / completed |

＝**備考を読めるアプリは、この時点でまだ 1 台も配信されていない**。
この実測を添えたうえでユーザーが「全て適用」と判断したので、指示どおり開けた。

**開けてよいと判断した根拠**は、この Rev の直後にアプリ側 **1.0.8**（備考を読む Rev151 と
Rev181 を含む）を両ストアへ出す作業が続くこと。Rev156 が警告した失敗
（買い手は送れたつもり／旧版アプリの売り手には見えない）は**消えたのではなく、
アプリが行き渡るまでの窓として残っている**。窓が閉じるのは 1.0.8 の配信が始まり旧版が入れ替わった時。

### 変更ファイル

- `src/pages/ReservePage.tsx` … `SHOW_BUYER_NOTE` を `false` → `true`。
  **Rev156 の「false である根拠」は消さずに残し、その下へ 2026-09-01 の実測と決定を追記**した
  （消すと、次に false へ戻したくなった時に何を天秤にかけた決定だったのか分からなくなる）。
- `REVISION_LOG.md` … 本節

### 動作確認

- `npm run build`（`tsc -b && vite build`）＝**EXIT=0**
- 本番反映は `.github/workflows/deploy.yml`（`main` への push でトリガ）

## Rev220（2026-10-01）— とれはんっ！LP への案内リンクに `?src=urehan_reserve` を付ける

### 指示

ユーザー質問 verbatim「**今ってレジさぽっ！の取り置きページ経由でとれはんっ！をDLした人って別に分かるようになってる？**」
→ 調査結果（区別できない）と1行の是正案を示し、ユーザー verbatim「**デプロイ進めてOK**」。

### 変更前の挙動（書き出し）

- 予約完了画面の「とれはんっ！を入手する」（未起動フォールバック）と「アプリをお持ちでない方・〜」の2リンクは
  `https://rurifukuro.github.io/torehan/` へ飛ぶ。`?src=` 無し＋`rel="noreferrer"`。
- LP 側（`rurifukuro.github.io/public/analytics.js`）は `src` が無いので閲覧記録の `p_src` が null、
  ストアボタンの App Store `ct` ／ Play `utm_source` は既定値 `portal`＝**直打ち・ブックマーク等と同じ扱い**。

### 変更ファイル

- `src/pages/ReservePage.tsx` … `TOREHAN_PORTAL` を `https://rurifukuro.github.io/torehan/?src=urehan_reserve` へ（理由のコメントつき）。
  `rel="noreferrer"` とディープリンク（`torehan://reserve?…`）は変えていない。
- `REVISION_LOG.md` … 本節

### 効果（反映後の分だけ。過去分は遡れない）

- LP 閲覧記録の src 列＝`urehan_reserve`
- App Store キャンペーンリンク `ct=urehan_reserve`（ASC の獲得 → キャンペーン）
- Play `referrer=utm_source=urehan_reserve&utm_medium=portal`
- アプリの再提出は不要（Web のみの変更。とれはんっ！／レジさぽっ！どちらのバイナリにも触れない）。

### 動作確認

- `npm run build`（`tsc -b && vite build`）＝**EXIT=0**・バンドル `index-CZnOw_c7.js` に `torehan/?src=urehan_reserve` を確認
- 本番反映は `.github/workflows/deploy.yml`（`main` への push でトリガ）

## Rev226 — 予約の拒否理由「頒布物の内容が変更されました」を出し分ける（批判的チェック R6-03）（2026-10-02）

- `src/pages/ReservePage.tsx` … サーバーの `item_not_in_catalog`（とれはんっ！ migration 0113 L198）を `serverRejected` に足し、専用の分岐でサーバーの文言を表示する。
  旧実装は「原因不明」に落ちて内容を凍結したまま押し直しを促していた＝同じ理由で拒否され続ける。
- 検証: `npx tsc --noEmit -p tsconfig.app.json` 0。**未デプロイ**（`main` への push で公開＝WEB9・許可制）。
- 本体の記録は urehan `REVISION_LOG.md` Rev226。
- → 2026-11-09 に公開済み（このコミット `d1fb65f` は Rev252 `bc8ef8f` の祖先＝Rev252 の公開に含まれる）。Rev290 で追記（批判的チェック ラウンド4 C4-5）。

## Rev243 — とれはんっ！へのディープリンクに予約ID（rid=）を付ける（2026-11-07）

- `src/pages/ReservePage.tsx` … 完了画面の「とれはんっ！で開く」の `torehan://reserve?…` に `&rid=<reservation_id>` を足した。
  とれはんっ！が「抽選結果のお知らせ」プッシュをこの予約に紐づけるため（とれはんっ！ migration 0157 `reservation_push_links`・本体 Rev241/242 の決定8）。
- rid は推測できない32桁の乱数。取り消しには端末IDの一致も要る＝rid だけでは取り消せない。旧版のとれはんっ！は知らない引数を読まないだけ。
- 検証: `npx tsc --noEmit -p tsconfig.app.json` 0。**未デプロイ**（`main` への push で公開＝WEB9・許可制）。
- 本体の記録は urehan `REVISION_LOG.md` Rev243。
- → 2026-11-09 に公開済み（このコミット `e0accc1` は Rev252 `bc8ef8f` の祖先＝Rev252 の公開に含まれる）。Rev290 で追記（批判的チェック ラウンド4 C4-5）。

## Rev252 — 取り置き限定の抽選の応募・結果表示と、予約者による個数の修正（2026-11-08）

### 指示（逐語）

- 「文言はそれでOKなので実装して欲しい」（指示書 urehan `docs/LOTTERY_UI_BRIEF_20261108.md` §1-B・仕様の正典は決定 1〜21／とれはんっ！ migration 0158）

### 変更

- `src/lib/api.ts` / `types.ts` … `get_reservation_lottery_public`・`get_my_reservation`・`update_reservation_qty` の呼び出しと型を追加。`createReservation` は `p_lottery_keys`（空なら null）を送る。
- `src/lib/lastReservation.ts` … 控えに応募した抽選（key・名前・種類・個数）を保存。個数を直したら控えの `items` も更新する（`updateLastReservationItems`）。
- `src/pages/ReservePage.tsx` 予約フォーム
  - ページと並行して抽選の設定を読む。失敗してもページは出す（通常の予約はできる）＝一覧の上に「抽選の情報を読み込めませんでした」＋再読み込み。
  - 抽選の商品はステッパーの代わりに「抽選」バッジ・種類（購入権／おまけ）・当選数・当選者1人あたりの個数・締切。**応募数は出さない**（決定19）。
  - 購入権／おまけ（応募する人）は「応募する」チェック。おまけ（指定商品の取り置きで自動応募）はチェックを出さず「対象の商品を取り置きすると自動で応募されます」。締切後は「受付終了」、抽選済みは「抽選済み」でチェックなし。
  - 抽選の商品があるページだけ、一覧の上に朱記「抽選の商品は、応募後・当選後とも個数を直せません（辞退は取り消しのみ）」（決定14）。
  - 合計は抽選以外の商品だけ＋「抽選の当選分は別途」。おまけだけの応募は送る前に止める（決定16）。
  - 抽選の拒否 8 種（`lottery_closed` / `lottery_auto_entry` / `lottery_already_entered` / `lottery_bonus_only` / `lottery_not_found` / `lottery_item_in_items` / `lottery_installation_required` / `lottery_keys_invalid`）を個別の文言にし、`serverRejected` にも同じ 8 つを足した（1対1）。設定が変わったと分かる 4 種では抽選だけ読み直す。送信結果が不明な再送では、1回目と同じ抽選の key を送る（Rev88 O-3 と同じ理由）。
- 同 完了画面（再訪時の復元も同じ）
  - `get_my_reservation` で最新状態を読み、抽選の行に「抽選待ち／当選／落選／無効」。当選分は商品の行に「当選」バッジ。読めないあいだは控えを出し、抽選は「応募済み」。
  - 取り消し済み（購入権の落選で何も残らなかった場合を含む）は取り消し表示＋抽選の結果。購入権の落選が理由なら一文で理由を出す。控えも消す（手で取り消したときと同じ）。
  - 「個数を直す」→ 抽選以外の商品だけステッパー（増減とも・上限はサーバーが再検査）→「この内容で更新」（`update_reservation_qty`・変えた行だけ送る）。抽選の行は直せない旨を赤字。受け取り済み・取り消し済みは修正ボタンを出さない。拒否理由は個別の文言。
- `src/index.css` … 朱記・抽選バッジ・結果バッジ・チェックの見た目（文字色はコントラスト比 4.5 以上の値で選んだ＝DS24）。
- 文言は日本語だけ（このリポジトリに多言語の仕組みが無い）。

### 確認

- `*.tsbuildinfo` を消してから `npx tsc -b` 0・`npm run build`（`tsc -b && vite build`）0。
- サーバーには触っていない（migration・deploy・SQL なし）。本番の取り置きページに応募・抽選・個数修正は打っていない（W19）。ブラウザ・実機では見ていない（ユーザー決定＝スモーク不要）。

### 決めていないこと（Claude 案で実装・判断待ち）

- 「日時を指定」の締切は端末の時計で「受付終了」を出す（サーバーが締切後かどうかを返さない）。最終の可否はサーバー（`lottery_closed`）。Rev88 CLOCK-TRUST とは逆の向き＝時計が進んでいる端末では締切前に応募できなくなる。
- 抽選の読み込みに失敗したときは、どれが抽選か分からない＝全商品をステッパーで出す（抽選の商品を選ぶとサーバーが `lottery_item_in_items` で弾く）。
- おまけの価格欄は「おまけ（無料）」、応募する型のおまけには「おまけの抽選だけでは応募できません（ほかの商品の取り置きが必要です）」を添える。自動応募のおまけには対象の商品名を出す。
- 完了画面の合計はサーバーの合計（当選分を含む）。未抽選の購入権があるときだけ「抽選の当選分は別途」。
- 個数を直した後、とれはんっ！へのリンク（items=）も新しい個数になる。受け取り済みでも「取り消す」ボタンは従来どおり出る（サーバーが弾く）。

### Web 公開

- **未実施**（`main` への push で公開＝WEB9・許可制）。push もしていない。
- → 2026-11-09 に公開済み（urehan Rev261・本番バンドルとのバイト一致を確認済み）。Rev287 で追記（批判的チェック ラウンド3 C-1）。

## Rev281 — 取り消し後の見出しと、本文受信中の時間制限（批判的チェック ラウンド1 是正・2026-11-20）

### 指示

- レジさぽっ！3 経由（2026-11-15）テイトさん「批判的チェックループの起動をお願い／これは私が止めてと言うまで止めなくていいよ」。バグ・穴・UI の小さな変更は自走。記録の対は urehan Rev281。

### 変更

- **S3-6【D・高】** `src/pages/ReservePage.tsx` 予約完了画面の見出し … 取り消された予約（自分で取り消した／購入権の抽選に落選して何も残らなかった）でも「🎫 取り置き完了」のままだった → 取り消し済みのときは「🎫 取り置き（取り消し済み）」と出す。下の赤い箱の文言は変えていない。取り消すたびに必ず起きる。
- **S3-7【C・低】** `src/lib/fetchTimeout.ts` の `timeoutFetch` … 応答ヘッダーが届いた時点で時間制限の timer を外していた＝本文の受信が途中で止まると supabase-js の `res.json()` が無期限に待ち、画面が「送信中…」のまま戻らない。→ 本文を読み切るまで timer を掛け、読み切った本文を新しい `Response` に詰め直して返す（204/205/304 は本文なし）。回線が本文の途中で詰まったときだけ起きる＝起こりやすさは低。

### 検証

- `npx tsc -p tsconfig.app.json --noEmit` 0。
- 手元の HTTP サーバーで実測（Node 24 で `fetchTimeout.ts` を直接読み込み・制限 500ms）: 通常応答＝201・ヘッダー・本文とも保持／204＝空本文で返る／本文の途中で止まる応答＝**502ms で TimeoutError**／外からの中断＝AbortError のまま。**直す前の版は同じ止まる応答で 8 秒の打ち切りまで返らない**ことも確認。
- push（GitHub Pages への公開）はしていない＝テイトさんの直接の承認待ち。

## Rev283 — 予約ページの批判的チェック ラウンド2 是正（2026-11-20）

指示: 批判的チェック収束ループ（2026-11-15「批判的チェックループの起動をお願い／これは私が止めてと言うまで止めなくていいよ」）のラウンド2 で、予約ページを担当した班③の指摘を裏取りして直した。サーバーには何も出していない（push・Web 公開は未実施＝テイトさんの承認待ち）。

| ID | 段 | 起こりやすさ | 何が起きていたか | 根拠 | 是正 |
|---|---|---|---|---|---|
| R2-3-2 | B | 低（同じタブで URL の slug を書き換える／戻る・進むで2つの予約ページを行き来した時） | A で予約した後に同じタブで B を開くと、A の受取番号と取り消しボタンが B の見出しの下に残る。取り消しを押すと A の予約が消える（A の控えは残り、次に A を開いた時に取り消し済みとして出てから消える＝Rev287 で訂正。当初は「B の控えも消える」と書いていたが、B の控えはもともと無い） | `src/App.tsx` の Route が `<ReservePage />` を使い回す／`src/pages/ReservePage.tsx` の読み込み effect に `saved` が無い時の初期化が無い | slug を key にした `KeyedReservePage` で包み、slug が変わったら作り直す |
| R2-3-1 | C | 中（会場の回線が混むと普通に起きる） | タイムアウトの判定が一度も当たらず、取り消し・個数変更で「もう一度押してください」の案内が出ない | `src/lib/fetchTimeout.ts` の `startsWith('TIMEOUT:')`／postgrest-js が返す文は `TimeoutError: TIMEOUT: …`、`src/lib/api.ts` が `new Error(error.message)` で包み直す | 先頭の `名前: ` を許す正規表現にした（実測: `TimeoutError: TIMEOUT:` と `TIMEOUT:` は当たり、途中の `TIMEOUT:` は当たらない） |
| R2-3-3 | C | 低（保存領域が壊れた・手で書き換えた時） | 控えの内訳に崩れた要素があると描画中に例外が出て、その slug のページが開かない | `src/lib/lastReservation.ts` が `Array.isArray(v.items)` しか見ていない（抽選の控えは要素ごとに見ている） | 内訳も要素ごとに形を見て、崩れた要素だけ捨てる（受取番号は残す） |
| R2-3-4 | C | 低（`lottery_item_locked` の直後にすぐ更新を押し直した時） | 読み直しと次の更新が並び、古い読み直しの応答が新しい個数を画面上で上書きする（サーバーは正しい） | `src/pages/ReservePage.tsx` onUpdateQty の `lottery_item_locked` 分岐だけ `setEditing(false)` が無い | ほかの読み直し分岐と同じく編集を閉じてから読み直す |

段は本体が裏取りの後に決めた（班は R2-3-2 を「重要」と出した。到達経路を App.tsx→ReservePage の effect→onCancel で確認し、S/A に至る条件が揃う＝ B）。
検証: `npx tsc -b --noEmit` 0。UI の見た目は変わらない（文言の追加なし）。
R2-3-5（申告文書の「個数」）は urehan 側の文書なので urehan の Rev284 で直す。

## Rev285 — フッターにプライバシーポリシーへのリンクを足す／Q3-2・Q3-3 は今のまま（是正対象外）／Rev281 の公開記録（2026-11-20）

指示: 批判的チェック R1 の ⏳ へのテイトさん本人の回答（2026-11-20・AskUserQuestion・決定台帳 project_urehan_user_decisions.md に記録）。

**Q3-1「フッターに足す」**＝全画面に出る `SiteFooter` に公開プライバシーポリシー（`https://rurifukuro.github.io/urehan/privacy.html`）へのリンクを1行足した。
- 根拠: 予約ページは受取番号・端末に残す控えなどを扱うのに、ページ上からプラポリへたどる道が無かった（R1 で指摘）。リンク先は HTTP 200 を実測し、本文に「予約ページの公開」節があることを確認した（予約ページ専用の文書は作らない）。
- 変更: `src/components/SiteFooter.tsx`（`PRIVACY_URL` と2つ目の段落）、`src/index.css`（`.site-footer p.site-footer-privacy` の上余白 8px）。新しいタブで開く（`rel="noopener noreferrer"`）。
- UI の見た目: フッターの削除依頼の文の下に「プライバシーポリシー」のリンクが1行増える（小さな UI 変更）。
- 公開: **未 push**（Q3-1 の公開はまだ承認されていない＝別に伺う）。

**是正対象外（テイトさん決定・再提案しない）**
| ID | 内容 | 決定 | 理由（台帳の記録から） |
|---|---|---|---|
| Q3-2 | 購入権の抽選に落ちて何も残らなかった取り置きは、結果を1回だけ見せて控えを消す | 今のまま | とれはんっ！のお知らせ欄に結果が残る。同じブラウザで再予約できる |
| Q3-3 | 同じブラウザでは取り置き予約が1件だけ（2件目の予約の導線が無い） | 今のまま | 抽選の「1人1口」と食い違うため、2件目の導線は足さない |

**Rev281 の公開記録（WEB9・テイトさん決定「ラウンド2の確認後に push」）**
- 条件の確認: ラウンド2 で Rev281 の退行は 0 件。Rev283 の R2-3-1（タイムアウト判定）は Rev84 からある判定式の欠陥で、Rev281 の変更（本文を読み切るまで時間制限を掛ける）とは別の行。
- `bf11a36` だけを別の作業ツリーで `tsc -b` 0・`vite build` 成功を確かめてから `git push origin bf11a36:main`（bc8ef8f..bf11a36）。Rev283（f62698e）は push していない。
- GitHub Actions「Deploy to GitHub Pages」run 44663533586 が success（36 秒）。公開中のバンドル `assets/index-D5ntaiXT.js` に「取り置き（取り消し済み）」と `arrayBuffer` が入り、「プライバシーポリシー」は入っていない（Rev285 未公開）ことを確認した。

検証: `npx tsc -b --noEmit` 0。

## Rev287 — 批判的チェック ラウンド3 の是正（取り消しが通らなかった時の読み直し・README の RPC 表と取得情報・記録 2 件の訂正・2026-11-20）

指示: 批判的チェック収束ループ（2026-11-15「批判的チェックループの起動をお願い／これは私が止めてと言うまで止めなくていいよ」）のラウンド3 で、班C（予約ページと文書）の指摘を裏取りして直した。ラウンド全体の件数と表は urehan Rev286 の節が正。push・Web 公開は未実施（テイトさんの承認待ち）。

| ID | 段 | 起こりやすさ | 何が起きていたか | 根拠 | 是正 |
|---|---|---|---|---|---|
| C-3 | C | 低（ページを開いたまま、売り手が受取済みにした後で「取り消す」を押した時） | 取り消しが false でも画面を読み直さないので、「取り置き完了」と「取り消す」のまま残り、押すたびに同じ alert が出る。「受け取り済みです」の表示も出ない | `src/pages/ReservePage.tsx` onCancel の false 分岐／とれはんっ！ `supabase/migrations/0019_reservations.sql:192-197`（`status <> 'collected'` なら取り消し済みでも true） | false の時も `retryMyRes()` で読み直す。通信失敗の文言に「少し待ってからもう一度お試しください」を足した（小さな UI 変更）。alert の「受取済みの可能性」は、false になるのが受取済みか予約が見つからない時だけなので事実に合う＝残した |
| C-1 | D | 中（文書を読む人だけ） | Rev252 の「Web 公開」が「未実施」のまま | 本ファイル Rev252 の「Web 公開」節／urehan `docs/PROJECT_DIGEST.md`・urehan Rev261 | Rev252 の節に公開済みの追記を足した |
| C-2 | D | 低（記録だけ） | Rev283 の R2-3-2 で「B の控えも消える」と書いたが、B の控えはもともと無い。残るのは A の控えで、次に A を開いた時に取り消し済みとして出てから消える | `src/pages/ReservePage.tsx` の onCancel（取り消した slug の控えだけ消す）と読み込み effect（`status === 'cancelled'` で控えを消す） | Rev283 の表の文を訂正した |
| C-5 | D | 中（文書を読む人だけ） | README の RPC 表が 7 引数のままで、抽選・自分の予約・個数修正の 3 本が無い。取得する個人情報が「ニックネームのみ」（実装は備考も送る） | `src/lib/api.ts` の `rpc(` 6 本／`src/pages/ReservePage.tsx` の `SHOW_BUYER_NOTE = true` | RPC 表を 6 本・9 引数に、取得情報を「ニックネームと備考（どちらも任意）」に直した |

- 訂正: urehan Rev286 の表の C-3 の行は「売り手が取り消した／購入権の抽選に落ちて自動で取り消された時」に false になると書いたが、サーバーは取り消し済みの行にも true を返す（上の根拠）。起きるのは「受取済み」か「予約が見つからない」時。次のラウンドの urehan 側の節でも訂正する。
- 検証: `npx tsc -b --noEmit` エラー 0。
- push・Web 公開はしていない。

## Rev290 — 批判的チェック ラウンド4 の是正（取り消し後の抽選表示・拒否理由 2 件・取り消し／個数修正の読み直し・お品書きの形の検査・文書）（2026-11-20）

指示＝テイトさん「批判的チェックループの起動をお願い／これは私が止めてと言うまで止めなくていいよ」（2026-11-15）。バグ・穴・事実と違う文言の是正＝自走の範囲。

| ID | 段 | 起こりやすさ | 中身 | 根拠（パス:行） | 是正 |
| --- | --- | --- | --- | --- | --- |
| C4-1 | C | 中（抽選つきの取り置きを、抽選の前に取り消した人は必ず見る） | 取り消し後も抽選の応募が「抽選待ち」と出る。取り消しは応募を void にしない（void は抽選を引く時）＝当選の見込みがあるように読める。完了時のコメントも事実と違っていた | とれはんっ！ `supabase/migrations/0168_reservation_lottery_auto_draw.sql:131-136`・`0185…:133`／`src/pages/ReservePage.tsx` onCancel・lotteryRows | 取り消し済みのときは pending を「無効（取り消し済み）」と出す。コメントを訂正 |
| C4-2 | C | 低（正規の画面からは送らない形） | `duplicate_item_key`（0163）と `too_many_items`（0158/0163）が serverRejected と文言の分岐に無い＝内容が凍結されたまま「送信に失敗」と出る | とれはんっ！ `0163_create_reservation_dup_key.sql:111`・`:283`／`ReservePage.tsx` serverRejected | 両方を serverRejected と分岐へ 1 対 1 で追加 |
| C4-3 | C | 中（通信が混む会場でのタイムアウト時） | 取り消しのタイムアウト・個数修正のタイムアウト後に「やめる」を押した時、サーバー側で通っていても表示が古いまま | `ReservePage.tsx` onCancel の catch・「やめる」ボタン | どちらも最新の状態を読み直す（`retryMyRes`） |
| C4-4 | C | 低（売り手アプリが作る値＝通常は整っている） | お品書きの items を形を確かめずに取り込む＝崩れた要素 1 つで合計が NaN になる | `src/lib/api.ts` getReservationPage | key・name が文字列、price が有限の数の要素だけ取り込む |
| C4-5 | C | 中（文書を読む人だけ） | README の必要 migration に 0158・0163 が無い／api.ts のコメントが v9 止まり／Rev226・Rev243 が「未デプロイ」のまま | `README.md`／`src/lib/api.ts`／本ファイル Rev226・Rev243 | 追記・訂正（0163 は とれはんっ！ Rev856 で未適用が 0114 のみと記録＝適用済み） |

- UI の見た目が変わるもの: C4-1（取り消し後の抽選の行の表示「抽選待ち」→「無効（取り消し済み）」）・C4-2（新しいエラー文言 2 つ）。
- urehan 側 Rev289 の記録表の ID・段・起こりやすさの書き違いは、urehan の Rev291 コミットで訂正する（リポジトリが別のため）。
- 検証: `npx tsc -b` 0／`npx vite build` 成功。**未公開**（push は WEB9＝テイトさんの承認待ち）。

## Rev297 — 取り置きの「渡し済み（handed）」の表示と個数修正のロック（A4-2・2026-11-20）

- 指示：テイトさん決定 A4-2「未受取に戻す (Recommended)」（2026-11-20）。実装依頼はセッション「とれはんっ！6」から（コミットまで・公開しない）。売り手アプリ側は urehan Rev296（28e2f45）。
- なぜ要るか（A・起こりやすさ 中＝とれはんっ！ 0188 適用後、当選品が既存の取り置きへ足された回に必ず起きる）：0188 は既にある品へ `"handed": true` を付け、
  `update_reservation_qty` は渡し済みの行の個数変更を `handed_item_locked` で弾く。このページは handed を読み捨てていたため、
  ①渡し済みの行にステッパーが出て、押すと英字コードのまま「個数を直せませんでした」になる ②合計（全額）しか出ず、ブースで払う額が分からない。
- 判定は `item.handed === true` の 1 本だけ＝フィールドが無い行は今までどおり。
- 変更（`パス:行`）：
  - `src/lib/types.ts:88` `MyReservationItem.handed?: boolean`。
  - `src/lib/api.ts:223` `normalizeItems` が `handed === true` を残す（表示と個数修正のロックに使う）。
  - `src/pages/ReservePage.tsx:526-527` `isLotteryLine`（従来の判定）と `isLockedLine`＝抽選 or 渡し済み。編集の初期値（:540）・送信（:553）・「個数を直す」の出し分け（canEdit）は isLockedLine 経由で渡し済みを外す。
  - `:586` `handed_item_locked` の文言「受け取り済みの商品は個数を変更できません。」＋編集を閉じて読み直す（lottery_item_locked と同じ扱い）。
  - `:669-672` 渡し済みの代金と「未払い」行の表示条件（取り置き中で、渡し済みの行があるときだけ）。
  - `:742-743` 編集画面のロック行の印を「抽選」と「受取済み」に分けた。`:782` 抽選の赤字注記は抽選の行があるときだけ（渡し済みだけでは出さない）。`:785` 「※ 受け取り済みの商品は個数を直せません。」
  - `:806` 一覧の行に「受取済み」の印。`:819-822` 合計の下に「未払い（受け取り済みの分を除く）¥…」。
  - `src/index.css:437` `.handed-badge`（灰 #5f6368・白文字でコントラスト約 6.0）。
- 横断（同型 grep）：合計を計算しているのは `ReservePage.tsx:284`（予約前の選択）・`:286`（控えの合計＝予約直後で handed は無い）・`:663`（サーバーの total_price）だけ。
  🔴 是正対象外として報告：`:562-564` の控え（lastReservation）と `:1106` のとれはんっ！への受け渡し `items=` は `lottery` の行だけを外す＝**渡し済みの行は含まれたまま**。
  受け取る側（とれはんっ！）の扱いが決まっていないので、ここでは変えずに「とれはんっ！6」へ報告する。
- 見え方（UI）：渡し済みの行に灰色の「受取済み」の印、合計の下に「未払い」の 1 行、編集画面に注記 1 行。0188 適用前は該当行が無いので何も変わらない。
- 検証：`npx tsc -b` エラー 0／`vite build` 成功（出力は作業用フォルダ＝`dist/` は触らない）。公開（ポータルへのコピー・push）はしていない。

## Rev298（2026-11-20）予約ページ: 渡し済みの品がある取り置きの取り消しを「一部取り消し」として出す

- 指示: テイトさん 2026-11-20「未渡しの当選品だけ外す (Recommended)」（レジさぽっ！3 経由）。決定 A＝外した当選品の応募は「無効」（「「無効」にする (Recommended)」）。
- 背景: 受け取り済みの取り置きに当選品が足されると「未受取」へ戻る（とれはんっ！ 0188）。この状態で買い手が取り消すと、旧い cancel_reservation は**受け取り済みの品ごと**取り置き全体を取り消していた。
  サーバー側は「受け取っていない当選品だけを外して受取済みへ戻す」へ直す（とれはんっ！の開発セッションが 0188 本体で担当＝このリポジトリでは書かない）。
- 是正（src/pages/ReservePage.tsx）:
  - 取り消しの確認文: 最新の状態に渡し済み（handed）の品があるときは「受け取っていない当選品を取り消しますか？（受け取り済みの品はそのままです）」。
  - 取り消し成功のあと get_my_reservation を読み直し、status が collected なら**控えを消さず**受取番号を出したまま、
    「受け取っていない当選品を取り消しました。受け取り済みの品はそのままです。」を出す。cancelled（旧いサーバー・ふつうの取り置き）と読めなかったときは従来どおり。
  - 公開順は 予約ページ → サーバー（旧いサーバーでも従来の表示になるだけ）。
- 根拠と起こりやすさ: 段 A（受け取り済みの品まで取り消し扱いになり、受取番号も消える）。起こりやすさ＝中（受け取った後に抽選の当選が足され、そのあと買い手が取り消しを押したとき）。
- 対象外: 売り手側からの取り消し（C）はテイトさん未決＝含めない。
- 検証: `npx tsc -b` OK／`vite build`（出力はスクラッチ・dist は触らない）OK。実機スモークはしない（規則）。push・deploy・migration 適用はしていない。

## Rev299（2026-11-20）一部取り消しで抽選待ちの応募も無効になることを確認文と注記に書く

- 指示: とれはんっ！6 経由・テイトさん決定「無効にする」＝一部取り消し（渡し済みの品がある取り置きの取り消し）では、同じ取り置きのまだ抽選していない応募（pending）も無効になる（とれはんっ！ 0188 の cancel_reservation・未適用）。Rev298 の文言がそれを伝えているか確認し、伝えていなければ直す。
- 確認結果: Rev298 の確認文「受け取っていない当選品を取り消しますか？（受け取り済みの品はそのままです）」と注記「受け取っていない当選品を取り消しました。受け取り済みの品はそのままです。」は抽選待ちの応募に触れていなかった＝事実と違う文言（応募が消えることを知らずに押せる）。
- 是正（src/pages/ReservePage.tsx）:
  - 取り消す前に、手元の取り置き（myRes.lottery）に抽選待ち（result='pending'）の応募があるかを数える（hasPendingEntry・一部取り消しのときだけ）。
  - あるとき: 確認文に「抽選待ちの応募も無効になります。」を足す。取り消し後の注記は「受け取っていない当選品を取り消し、抽選待ちの応募を無効にしました。受け取り済みの品はそのままです。」。
  - 無いとき: Rev298 の文言のまま（持っていない応募まで消えると読ませない）。partialCancelled を { voidedPending } に変え、確認時点の有無を注記まで持ち越す。
- 根拠と起こりやすさ: 段 D（事実と違う文言・押した後の結果自体はサーバーが決める）。起こりやすさ＝低〜中（受け取った後に当選が足され、さらに別の抽選がまだ締切前の取り置きを買い手が取り消したとき）。
- 対象外: i18n は urehan-reserve に無い（文言は ReservePage.tsx 直書き）。check 系の script も無い（package.json は dev/build/preview だけ）。
- 検証: `npx tsc -b` EXIT=0／`vite build`（出力はスクラッチ・dist は触らない）EXIT=0。実機スモークはしない（規則）。push・deploy・migration 適用はしていない。
