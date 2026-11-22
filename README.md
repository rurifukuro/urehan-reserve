# urehan-reserve — 取り置き予約（一般参加者向け Web）

レジさぽっ！（urehan）で登録したお品書きを公開し、**一般参加者がブラウザから取り置き予約**できる
公開 Web アプリ。サークル本人（売り手）側のアプリが `reservation_pages` に publish したページを、
このサイトが `/#/r/<slug>` で表示する。

- スタック: Vite + React 19 + TypeScript（strict）+ react-router-dom（HashRouter）。
- バックエンド: とれはんっ！／レジさぽっ！と**共通の Supabase**（プロジェクト `vuazrgebojcnyjcnhpuq`）。
  すべて security definer RPC 経由（migration `0019_reservations.sql`）。テーブル直アクセスは RLS で拒否。
- 取得する個人情報は**ニックネームと備考（どちらも任意）**（連絡先は取らない）。受け渡しは当日の**受取番号**で行う。
  備考は `src/pages/ReservePage.tsx` の `SHOW_BUYER_NOTE` で出し入れする（Rev287 で実装に合わせて訂正）。

## 画面

- `/#/r/<slug>` … 取り置きページ。お品書き（単品＋セット）を表示 → 個数を選ぶ → ニックネーム（任意）→
  「取り置きを予約する」で `create_reservation` を呼び、**受取番号**を発行・表示する。
  - 予約後 … 個数の修正・取り消し・抽選の結果・渡し済みの行の固定表示（灰色で直せない）。
- `/` … slug 無しの案内ページ（個別URLからアクセスする旨）。

## 使う RPC（0019 で新設・0062／0113／0158／0163 で `create_reservation` を差し替え・正は `src/lib/api.ts`）

| RPC | 用途 |
| --- | --- |
| `get_reservation_page(p_slug)` | お品書きページの取得（owner_token_hash は返らない） |
| `create_reservation(p_slug, p_nickname, p_installation_id, p_items, p_now, p_password, p_request_id, p_buyer_note, p_lottery_keys)` | 予約作成＋受取番号採番（合計はサーバー再計算）。**0113 で `p_buyer_note`（備考・任意）、0158 で `p_lottery_keys`（応募する抽選商品）を追加**。**0062 で `p_request_id`（冪等キー）を追加**し、締切判定は端末時計 `p_now` ではなく**サーバーの `now()`** で行う（`p_now` は旧クライアント互換のため受け取るだけで使わない＝CLOCK-TRUST） |
| `cancel_reservation(p_reservation_id, p_installation_id, p_now)` | 本人キャンセル（installation_id 照合・受取済みは不可） |
| `get_reservation_lottery_public(p_slug)` | 予約ページに出す抽選の設定（0158・応募数は返さない） |
| `get_my_reservation(p_slug, p_reservation_id, p_installation_id)` | 自分の予約の最新状態（取り消し・受取済み・抽選の結果）（0158） |
| `update_reservation_qty(p_slug, p_reservation_id, p_installation_id, p_items)` | 予約者による個数の修正（0158・抽選の当選分は直せない）。**0188 を適用すると渡し済みの行も `handed_item_locked` で拒む＝0188 は未適用（時期は新版の公開後）** |

## ローカル開発

```bash
npm install
cp .env.example .env   # URL と anon(publishable) キーを記入（公開安全値）
npm run dev
```

`http://localhost:5173/#/r/<slug>` を開く（`<slug>` はレジさぽっ！で公開したページの slug）。
※ 動作には migration `0019_reservations.sql`・`0158_reservation_lottery.sql`・`0163_create_reservation_dup_key.sql`（いずれもとれはんっ！側）が本番 Supabase に適用済みである必要がある（Rev290 時点で 3 本とも適用済み）。

## デプロイ（GitHub Pages）

- `.github/workflows/deploy.yml` が `main` への push で Pages へデプロイ（`VITE_BASE_PATH=/urehan-reserve/`）。
- 公開 URL: `https://rurifukuro.github.io/urehan-reserve/`（レジさぽっ！の `src/config/reservation.ts` と一致）。
- anon(publishable) キーは RLS 前提の公開安全値。**service_role は置かない**。
