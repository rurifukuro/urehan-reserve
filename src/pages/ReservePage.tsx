import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SiteFooter } from '../components/SiteFooter';
import { useParams } from 'react-router-dom';
import type {
  ReservationPage, ReservedItem, CreateReservationResult, PageItem,
  LotteryPublicItem, MyReservation, MyReservationItem, MyLotteryEntry, LotteryResult,
} from '../lib/types';
import {
  getReservationPage, createReservation, cancelReservation,
  getReservationLotteryPublic, getMyReservation, updateReservationQty,
} from '../lib/api';
import { getInstallIdState, newRequestId } from '../lib/installId';
import { isTimeoutError } from '../lib/fetchTimeout';
import {
  saveLastReservation, loadLastReservation, clearLastReservation, updateLastReservationItems,
  type SavedLotteryEntry,
} from '../lib/lastReservation';
import { yen } from '../lib/format';

type Load = 'loading' | 'loaded' | 'notfound' | 'error';

/** 0158: 抽選の読み込み状態。🔴 失敗しても通常の予約はできる（抽選の商品だけ「読み込めませんでした」）。 */
type LotteryLoad = 'loading' | 'loaded' | 'error';

/** 0158: 完了画面で読む「自分の取り置きの最新状態」（get_my_reservation）の読み込み状態。
 *  notfound＝サーバーが null を返した（端末IDが変わった・別の端末で予約した など）。 */
type MyResLoad = 'idle' | 'loading' | 'loaded' | 'notfound' | 'error';

/** 0158: 予約ページでの抽選商品の状態。
 *  open＝「応募する」を選べる／auto＝おまけ（指定商品の取り置きで自動応募）／closed＝受付終了／drawn＝抽選済み。 */
type LotteryState = 'open' | 'auto' | 'closed' | 'drawn';

/** 0158（決定14）: 抽選商品があるページだけ、一覧の上に赤字で出す文言。完了画面の個数修正でも同じ文言を使う。 */
const LOTTERY_NO_EDIT_NOTE = '抽選の商品は、応募後・当選後とも個数を直せません（辞退は取り消しのみ）';

const LOTTERY_RESULT_LABEL: Record<LotteryResult, string> = {
  pending: '抽選待ち',
  won: '当選',
  lost: '落選',
  void: '無効',
};

/** 締切などの日時（買い手に見せる表示だけ。判断には使わない）。 */
function fmtDateTime(ms: number): string {
  try {
    return new Date(ms).toLocaleString('ja-JP', {
      month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return '';
  }
}

/** サーバーの `code: 日本語の詳細` から詳細を取り出す。取れなければ fallback（旧サーバー・想定外の形）。 */
function serverDetail(msg: string, code: string, fallback: string): string {
  const detail = msg.replace(new RegExp(`^.*${code}:\\s*`), '').trim();
  return detail && detail !== msg ? detail : fallback;
}

/** 備考の上限。🔴 サーバー側 migration 0113 の `left(coalesce(p_buyer_note,''), 200)` と同じ値。
 *  片方だけ変えると「入力できたのに黙って切られる」（＝買い手は伝えたつもりで伝わっていない）。 */
const NOTE_MAX_LEN = 200;

/** 🔴 Rev156: 備考欄の**出荷フラグ**。true にするまで入力欄を出さず、備考も送らない。
 *
 *  ── なぜ機能そのものを作ってから隠すのか ──────────────────────────────
 *  備考を**読んで売り手に見せる**のはレジさぽっ！アプリ側の予約管理画面
 *  （`urehan/src/components/ReservationManagerModal.tsx`・Rev151）であって、
 *  この Web ではない。ここは「買い手が書く場所」でしかない。
 *  つまり **Web を先に出すと、書かれた備考の行き先が無い**:
 *    - サーバー（0113）は受け取って保存する＝**エラーにならない**。
 *    - 旧版アプリは `buyer_note` を読まない＝売り手の画面には**何も出ない**。
 *    - 買い手には「送れた」ように見える＝**当日「備考に書いたのに」で揉める**。
 *  失敗が一切表に出ないので、こちらも買い手も気づく手掛かりが無い。
 *
 *  ── 2026-08-26 時点の実測（これが false である根拠）──────────────────
 *  レジさぽっ！ `app.json` の `version` は **1.0.6**。備考を読む Rev151 を含む版は
 *  **まだビルドすらされていない**（`git log -S'"version"' -- app.json` は Rev1 の1件だけ
 *  ＝一度も繰り上げていない）。**備考を読めるアプリは1台も存在しない**。
 *
 *  ── true にしてよい条件 ────────────────────────────────────────
 *  ① Rev151 を含む版（1.0.7 以降）が **iOS / Android の両ストアで配信中**であること。
 *  ② 配信開始から日が経ち、旧版が実質的に入れ替わっていること
 *     （ストア更新は強制ではない＝「配信した＝全員が新版」ではない）。
 *  ③ ①②を**実測で確かめる**（R74＝ストアの現在の状態は記憶に無い。ASC / Play を API で数える）。
 *  逆方向（アプリを先に出す）は無害＝新版アプリは `buyer_note` が null なら何も表示しないだけ。
 *
 *  ⚠ この定数を消して JSX を直に戻さないこと。戻すと上の順序制約が**コードから消える**。
 *
 *  ── 🔴 2026-09-01（Rev182）true 化 — ユーザー指示 ─────────────────────
 *  ユーザー指示 verbatim「**② 条件待ち（今は動かせない）⇒これは全て適用してしまう**」。
 *  上の解除条件①は**未達のまま開ける**（下の実測のとおり）＝これは見落としではなく決定である。
 *
 *  この日の実測（R74・ASC / Play を API で取得）:
 *    - iOS App Store … 配信中は **1.0.4**。`appStoreVersions` は 1.0.4 と 1.0 の2件だけ
 *      ＝**1.0.5〜1.0.7 は版そのものが存在しない**（TestFlight には 1.0.7 build 11 が居る）。
 *    - Google Play  … **production にリリース 0 件**（クローズドテスト中）。alpha に 1.0.7 / vc6。
 *  ＝**備考を読めるアプリは、この時点でもまだ 1 台も配信されていない**。
 *
 *  それでも開ける理由は、この Rev の直後に **1.0.8（Rev151/181 を含む）を両ストアへ出す**ため。
 *  Web を先に出しても、上に書いた失敗（買い手は送れたつもり／売り手には出ない）は
 *  **アプリが行き渡るまでの一時的なもの**で、順序を守って待つ場合との差は「その期間の長さ」だけ。
 *  ユーザーはこの実測を踏まえたうえで「全て適用」と判断した。
 *
 *  🔴 したがって**この期間だけは、上の docblock が警告している事象が実際に起こりうる**
 *  （買い手が備考を書き、旧版アプリの売り手には見えない）。当日トラブルの相談が来たら
 *  まずこの窓を疑うこと。窓が閉じるのは**両ストアで 1.0.8 の配信が始まり、旧版が入れ替わった時**。
 */
const SHOW_BUYER_NOTE = true;

export function ReservePage() {
  const { slug = '' } = useParams();
  // 🔴 Rev84（班E 要確認8）: 端末IDを永続化できたかまで受け取る。できていない端末は
  //   リロード後に自分の取り置きを取り消せないので、その旨を完了画面で伝える（無反応にしない）。
  const [{ id: installId, persisted: idPersisted }] = useState(() => getInstallIdState());
  // 🔴 Rev84（班E 重要3）: 冪等キー。**成功するまで同じ値を使い回す**＝送信後に応答が
  //   電波で落ちて買い手が押し直しても、サーバー（0062）が既存行の受取番号を返すので二重予約にならない。
  const [requestId, setRequestId] = useState(() => newRequestId());

  const [load, setLoad] = useState<Load>('loading');
  const [page, setPage] = useState<ReservationPage | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [qty, setQty] = useState<Record<string, number>>({});
  const [nickname, setNickname] = useState('');
  /** 0113: 買い手からの備考（任意）。上限はサーバー（`create_reservation`）と同じ 200 文字。
   *  🔴 `maxLength` は入力の親切であって防御ではない（DevTools でも別クライアントでも外せる）
   *    ＝**切るのはサーバー側**。ここの数字はあくまで「切られる前に気づかせる」ためのもの。 */
  const [buyerNote, setBuyerNote] = useState('');
  /** 確定した備考（結果表示用）。`orderedItems` と同じ立て付け＝
   *  **入力中の値ではなく「送った値」**を控えとして見せる（送信後に入力欄を触られてもズレない）。 */
  const [orderedNote, setOrderedNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  /** 🔴 Rev88（批判的チェック ラウンド19・班O 重要 O-3／ASYNC-ORDER・MATCH-KEY）
   *
   *  「送ったかどうか分からない」状態。タイムアウトや原因不明の失敗は**サーバー側では通っている
   *  可能性がある**ので、`requestId`（冪等キー）をわざと作り直さずに再送させている。
   *  ところが旧実装は、その待ちの間も**数量・ニックネームを自由に編集できた**。
   *  1回目が実はサーバーに届いていた場合、押し直しても同じ冪等キーなので**新しい内容では作られず**、
   *  サーバーは1回目の予約をそのまま返す。画面はその戻り値ではなく手元の `selected` を
   *  「確定内訳」として保存・表示するため、**買い手の控えと売り手の一覧が食い違う**
   *  （買い手は3冊のつもり・売り手には2冊で並ぶ／当日その場で揉める・自動回復しない）。
   *  → 曖昧な失敗のあいだは内容を凍結する。サーバーが明確に拒否した失敗
   *    （パスワード違い・限数超過・締切・ページ無し＝**行は作られていない**）は凍結しない。 */
  const [contentLocked, setContentLocked] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<CreateReservationResult | null>(null);
  const [orderedItems, setOrderedItems] = useState<ReservedItem[]>([]); // 確定した予約内容（結果表示用）
  const [cancelled, setCancelled] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  // Rev298: 渡し済みの品がある取り置きを取り消したら、受け取っていない当選品だけが外れて「受取済み」へ戻った（とれはんっ！ 側の cancel_reservation）。
  //   Rev299: voidedPending＝取り消す前に抽選待ち（pending）の応募があった＝それも無効になった（テイトさん決定「無効にする」）。
  const [partialCancelled, setPartialCancelled] = useState<{ voidedPending: boolean } | null>(null);
  const [password, setPassword] = useState('');
  // 保存されていた受取番号が TTL 超過（＝別イベントで使い回された slug かもしれない）か。
  const [restoredStale, setRestoredStale] = useState(false);

  // ── 0158: 取り置き限定の抽選 ──
  const [lotteries, setLotteries] = useState<LotteryPublicItem[]>([]);
  const [lotteryLoad, setLotteryLoad] = useState<LotteryLoad>('loading');
  /** 「応募する」にチェックした抽選商品の key。 */
  const [entered, setEntered] = useState<Record<string, boolean>>({});
  /** 送信結果が不明（contentLocked）のあいだの再送では、1回目に送った抽選の key をそのまま送る
   *  （冪等キーが同じなのに中身が変わると、控えと売り手側の一覧が食い違う＝Rev88 O-3 と同じ理由）。 */
  const sentLotteryKeysRef = useRef<string[]>([]);
  /** 応募した抽選の控え（完了画面でサーバーが読めないときに「応募済み」として出す写し）。 */
  const [orderedLottery, setOrderedLottery] = useState<SavedLotteryEntry[]>([]);
  /** 完了画面: 自分の取り置きの最新状態（抽選の結果・個数の修正の反映先）。 */
  const [myRes, setMyRes] = useState<MyReservation | null>(null);
  const [myResLoad, setMyResLoad] = useState<MyResLoad>('idle');
  const [myResKey, setMyResKey] = useState(0);
  /** 完了画面: 個数の修正。 */
  const [editing, setEditing] = useState(false);
  const [editQty, setEditQty] = useState<Record<string, number>>({});
  const [updating, setUpdating] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editDone, setEditDone] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoad('loading');
    setLotteryLoad('loading');
    // 0158: 抽選は並行して読む。ページの表示は抽選の結果を待ってから＝「抽選の商品なのにステッパーが出て、
    //   あとから差し替わる」瞬間を作らない。抽選が失敗してもページは出す（通常の予約はできる）。
    const lotteryP = getReservationLotteryPublic(slug).then(
      (v) => ({ ok: true as const, v }),
      () => ({ ok: false as const }),
    );
    getReservationPage(slug)
      .then(async (p) => {
        if (!alive) return;
        if (!p) { setLoad('notfound'); return; }
        const lr = await lotteryP;
        if (!alive) return;
        setPage(p);
        if (lr.ok) { setLotteries(lr.v); setLotteryLoad('loaded'); } else { setLotteries([]); setLotteryLoad('error'); }
        // Rev12（提案1）: この端末で予約済みなら完了画面（受取番号）を復元する。
        //   「受取番号を控え忘れた」「ページを閉じてしまった」の救済。キャンセル成功時に消える。
        const saved = loadLastReservation(slug);
        if (saved) {
          setResult({ reservation_id: saved.reservation_id, pickup_no: saved.pickup_no });
          setOrderedItems(saved.items);
          setOrderedNote(saved.buyer_note ?? ''); // 0113: 無い版で保存された古い控えは空になるだけ
          setOrderedLottery(saved.lottery ?? []); // 0158: 無い版で保存された古い控えは空になるだけ
          setRestoredStale(!!saved.stale);
        }
        setLoad('loaded');
      })
      .catch(() => { if (alive) setLoad('error'); });
    return () => { alive = false; };
  }, [slug, reloadKey]);

  // 🔴 Rev84（班E 重要2）: 読み込み失敗からの復帰導線。タイムアウトを入れた以上、
  //   会場回線では「時間を置けば通る」失敗が普通に起きる＝再試行できないと行き止まりになる。
  const retryLoad = useCallback(() => setReloadKey((k) => k + 1), []);

  // 0158: 抽選だけを読み直す（読み込み失敗からの復帰・抽選の設定が変わったと分かったとき）。
  const refreshLottery = useCallback(() => {
    setLotteryLoad('loading');
    getReservationLotteryPublic(slug)
      .then((v) => { setLotteries(v); setLotteryLoad('loaded'); })
      .catch(() => { setLotteries([]); setLotteryLoad('error'); });
  }, [slug]);

  // 0158: 完了画面（再訪時の復元も同じ）で、自分の取り置きの最新状態を読む。
  const resultId = result?.reservation_id ?? null;
  useEffect(() => {
    if (load !== 'loaded' || !resultId) return;
    let alive = true;
    setMyResLoad('loading');
    getMyReservation(slug, resultId, installId)
      .then((r) => {
        if (!alive) return;
        if (!r) { setMyRes(null); setMyResLoad('notfound'); return; }
        setMyRes(r);
        setMyResLoad('loaded');
        // 取り消し済み（買い手・売り手の取り消し、または購入権の落選で何も残らなかった）＝
        //   手で取り消したとき（onCancel）と同じく控えを消す。今回の画面には取り消し表示と抽選の結果を出す。
        if (r.status === 'cancelled') clearLastReservation(slug);
      })
      .catch(() => { if (alive) setMyResLoad('error'); });
    return () => { alive = false; };
  }, [load, resultId, slug, installId, myResKey]);
  const retryMyRes = useCallback(() => setMyResKey((k) => k + 1), []);

  // 並び順は従来（レジさぽっ！本体）と同じく「セット（bundle）を上・単品（product）を下」。
  // 同種内は公開時の順序を維持する（安定ソート）。selected・完了画面の内訳もこの順に従う。
  const items = useMemo<PageItem[]>(() => {
    const raw = page?.items ?? [];
    // 防御: 同一 key の品目が重複していたら最初の1つだけ残す（売り手側の二重公開・絵文字重複などで
    //   同じセットが複数行に増えて見えるのを防ぐ）。key が無い古い形式は name で代替キーにする。
    const seen = new Set<string>();
    const deduped = raw.filter((it) => {
      const k = it.key || it.name;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const rank = (k: PageItem['kind']) => (k === 'bundle' ? 0 : 1);
    return [...deduped].sort((a, b) => rank(a.kind) - rank(b.kind));
  }, [page]);

  // 0158: 抽選の設定を key で引く。カタログに無い key の抽選は出さない（一覧は items が正）。
  const lotteryByKey = useMemo(() => {
    const m = new Map<string, LotteryPublicItem>();
    for (const l of lotteries) m.set(l.key, l);
    return m;
  }, [lotteries]);
  const nameByKey = useMemo(() => {
    const m = new Map<string, string>();
    for (const it of items) m.set(it.key, it.name);
    return m;
  }, [items]);
  /** このページに（カタログ上の）抽選商品があるか＝朱記（決定14）と「当選分は別途」の注記を出す条件。 */
  const hasLotteryItems = useMemo(() => items.some((it) => lotteryByKey.has(it.key)), [items, lotteryByKey]);

  // 🔴 0158: 抽選の商品は items に入れない（サーバーが lottery_item_in_items で弾く）。
  //   抽選の読み込みに失敗したときは区別できない＝全部ステッパーのまま（サーバーが弾いたら文言で知らせる）。
  const selected: ReservedItem[] = useMemo(
    () =>
      items
        .filter((it) => !lotteryByKey.has(it.key))
        .map((it) => ({ key: it.key, name: it.name, price: it.price, qty: qty[it.key] ?? 0 }))
        .filter((it) => it.qty > 0),
    [items, qty, lotteryByKey],
  );
  const total = useMemo(() => selected.reduce((s, it) => s + it.price * it.qty, 0), [selected]);
  // 完了画面の合計は確定内訳（orderedItems）から出す。復元表示（Rev12）では qty 状態が空＝total は使えない。
  const orderedTotal = useMemo(() => orderedItems.reduce((s, it) => s + it.price * it.qty, 0), [orderedItems]);

  // Rev3: 受付が締め切られているか。サーバーも create_reservation で同条件を弾く（migration 0020）。
  //
  // 🔴 Rev88（ラウンド19・班O 注意 O-10／CLOCK-TRUST）: **買い手端末の時計で入口を閉じない。**
  //   旧実装は `Date.now() >= page.close_at` を `is_open` と同列に扱い、真になるとフォームごと
  //   消していた。`Date.now()` が指すのは**買い手のスマホの時計**で、ズレていれば
  //   〆切前なのに「締め切られています」しか出ない＝**正規の買い手が締切前に締め出され、
  //   本人には打つ手が無い**（会場で「予約できない」と言われても売り手側には何も起きていない）。
  //   時計が遅れている逆側は無害（送信できてサーバーが正しく弾く＝下の 'reservations closed'）。
  //   ＝**非対称なので、閉じる判断はサーバー由来の値だけで行う。**
  //   さらに `Date.now()` はレンダー時に1回評価されるだけで、開きっぱなしの画面は定刻を過ぎても
  //   再評価されない＝この式は元々「閉じ切る」役目を果たしていない（守れていない防御）。
  const closed = !!page && !page.is_open;
  // 端末時計では定刻を過ぎている＝**注意書きだけ**出す（送信そのものは止めない。可否はサーバーが決める）。
  const pastCloseAtByDeviceClock =
    !!page && page.is_open && page.close_at != null && Date.now() >= page.close_at;

  const itemMaxQty = (it: PageItem): number => {
    const limit = it.limitPerPerson;
    return (limit != null && limit > 0) ? limit : 99;
  };

  /** 0158: 抽選商品の状態。drawn（抽選済み）はサーバーの値。
   *  締切は「予約ページに合わせる」ならページの受付状態（サーバー由来の is_open）で、
   *  「日時を指定」なら deadlineAt と端末の時計で見る（get_reservation_lottery_public は締切後かどうかを返さない）。
   *  🔴 端末の時計を使うのはここだけ＝最終の可否はサーバー（lottery_closed）が決める。判断待ちに列挙済み。 */
  const lotteryState = (l: LotteryPublicItem): LotteryState => {
    if (l.drawn) return 'drawn';
    if (l.deadlineMode === 'page' && closed) return 'closed';
    if (l.deadlineMode === 'at' && l.deadlineAt != null && Date.now() >= l.deadlineAt) return 'closed';
    if (l.kind === 'bonus' && l.bonusTarget === 'holders') return 'auto';
    return 'open';
  };

  const lotteryDeadlineText = (l: LotteryPublicItem): string => {
    if (l.deadlineMode === 'at' && l.deadlineAt != null) return fmtDateTime(l.deadlineAt);
    return page?.close_at != null ? `${fmtDateTime(page.close_at)}（予約の受付終了まで）` : '予約の受付終了まで';
  };

  /** 今「応募する」にチェックが入っていて、まだ受付中の抽選の key（送る候補）。 */
  const checkedOpenLotteryKeys = (): string[] =>
    items
      .filter((it) => entered[it.key])
      .map((it) => lotteryByKey.get(it.key))
      .filter((l): l is LotteryPublicItem => !!l && lotteryState(l) === 'open')
      .map((l) => l.key);

  const toggleEntered = (key: string, on: boolean) => {
    if (contentLocked) return; // Rev88（O-3）と同じ＝送信結果が不明なあいだは内容を動かさない
    setSubmitError(null);
    setEntered((prev) => ({ ...prev, [key]: on }));
  };

  const setItemQty = (key: string, next: number) => {
    // Rev88（O-3）: 送信結果が不明なあいだは内容を動かさない（冪等キーを持ったまま中身だけ変わるのを防ぐ）。
    if (contentLocked) return;
    setSubmitError(null);
    const item = items.find((it) => it.key === key);
    const max = item ? itemMaxQty(item) : 99;
    setQty((prev) => ({ ...prev, [key]: Math.max(0, Math.min(max, next)) }));
  };

  const onSubmit = async () => {
    if (!page) return;
    // 0158: 送る抽選の key。送信結果が不明な再送では1回目と同じものを送る（Rev88 O-3）。
    const lotteryKeys = contentLocked ? sentLotteryKeysRef.current : checkedOpenLotteryKeys();
    const purchaseKeys = lotteryKeys.filter((k) => lotteryByKey.get(k)?.kind === 'purchase');
    if (selected.length === 0 && purchaseKeys.length === 0) {
      // 🔴 0158（決定16）: おまけだけの応募は送る前に止める（サーバーも lottery_bonus_only で弾く）。
      setSubmitError(lotteryKeys.length > 0
        ? 'おまけの抽選だけでは応募できません。ほかの商品を選ぶか、購入権の抽選に応募してください。'
        : hasLotteryItems
          ? '予約する品物を1つ以上選ぶか、抽選に応募してください。'
          : '予約する品物を1つ以上選んでください。');
      return;
    }
    sentLotteryKeysRef.current = lotteryKeys;
    setSubmitting(true);
    setSubmitError(null);
    try {
      // 🔴 Rev156: フラグが false のあいだは**送らない**。入力欄を隠すだけだと、
      //   state に残った値（将来 true→false と戻した場合や、開発中に触った場合）が
      //   そのままサーバーへ飛びうる＝「画面に無いのに保存されている」経路を作らない。
      const note = SHOW_BUYER_NOTE ? buyerNote.trim() : '';
      const r = await createReservation(
        slug, nickname.trim(), installId, selected, requestId, password || undefined, note || undefined, lotteryKeys,
      );
      const lotterySnap: SavedLotteryEntry[] = lotteryKeys.flatMap((k) => {
        const l = lotteryByKey.get(k);
        return l ? [{ key: k, name: nameByKey.get(k) ?? k, kind: l.kind, qty: l.qtyPerWinner }] : [];
      });
      saveLastReservation(slug, r, selected, note, lotterySnap); // Rev12: 再訪時に受取番号を再表示できるように保存
      setOrderedItems(selected);
      setOrderedNote(note);
      setOrderedLottery(lotterySnap);
      setMyRes(null);
      setMyResLoad('idle');
      setEntered({});
      sentLotteryKeysRef.current = [];
      setResult(r);
      setRestoredStale(false);
      // 次の申し込みは別の予約なので冪等キーを作り直す（失敗時は作り直さない＝再送で同じ値が飛ぶ）。
      setRequestId(newRequestId());
      setContentLocked(false); // Rev88（O-3）: 冪等キーを作り直した＝次は別の予約なので凍結を解く。
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // 🔴 Rev88（O-3）: 「サーバーが明確に拒否した」失敗（＝予約行は作られていない）だけ内容の凍結を解く。
      //   このぶら下がりは**下の setSubmitError の分岐と1対1で対応させること**（分岐を足すならここも足す）。
      const serverRejected =
        msg.includes('password_required') || msg.includes('password_mismatch')
        || msg.includes('item_limit_per_person_exceeded') || msg.includes('item_max_qty_exceeded')
        || msg.includes('reservation_limit_reached') || msg.includes('reservations closed')
        || msg.includes('page not found') || msg.includes('item_not_in_catalog')
        // 0158: 抽選の拒否（どれも予約行を作る前に raise する＝行は作られていない）。下の分岐と1対1。
        || msg.includes('lottery_keys_invalid') || msg.includes('lottery_installation_required')
        || msg.includes('lottery_item_in_items') || msg.includes('lottery_not_found')
        || msg.includes('lottery_closed') || msg.includes('lottery_auto_entry')
        || msg.includes('lottery_already_entered') || msg.includes('lottery_bonus_only')
        // Rev290（批判的チェック ラウンド4 C4-2）: 0163 の duplicate_item_key・0158/0163 の too_many_items も
        //   予約行を作る前に raise する（とれはんっ！ 0163:111・0163:283）＝ここに無いと内容が凍結されたままになる。
        || msg.includes('duplicate_item_key') || msg.includes('too_many_items');
      setContentLocked(!serverRejected);
      // 0158: 抽選の設定が読み込み後に変わった（締切・種類の変更・削除・抽選済み）と分かる拒否では、
      //   抽選だけ読み直して一覧を今の設定に合わせる（チェックの出し分け・送る key の絞り込みが追従する）。
      if (msg.includes('lottery_item_in_items') || msg.includes('lottery_not_found')
          || msg.includes('lottery_closed') || msg.includes('lottery_auto_entry')) {
        refreshLottery();
      }
      if (isTimeoutError(e)) {
        // 🔴 Rev84（班E 重要2＋重要3）: タイムアウトは「送れなかった」とは限らず、
        //   サーバー側では通っている可能性がある。冪等キーがあるので押し直しても二重にならない
        //   ＝**もう一度押してよい**ことを明示する（黙って失敗表示だけ出すと諦めて帰る）。
        setSubmitError('通信が混み合って応答がありません。もう一度「取り置きを予約する」を押してください（二重に予約されることはありません）。内容は変更できません（変更すると控えと売り手側の一覧が食い違うため）。');
      } else if (msg.includes('password_required') || msg.includes('password_mismatch')) {
        setSubmitError('パスワードが正しくありません。');
      } else if (msg.includes('item_limit_per_person_exceeded')) {
        // migration 0026: サーバーが「item_limit_per_person_exceeded: 「品名」はお一人様N点までです（既にX点予約済み、今回Y点追加）」の形で返す。
        // ": " 以降の日本語詳細をそのまま表示（品名・限数・既存量・追加量が入る）。旧サーバー用にフォールバック文言も残す。
        const detail = msg.replace(/^.*item_limit_per_person_exceeded:\s*/, '').trim();
        setSubmitError(detail && detail !== msg
          ? detail
          : '一部の品物が一人当たりの限数を超えています。');
      } else if (msg.includes('item_max_qty_exceeded')) {
        const detail = msg.replace(/^.*item_max_qty_exceeded:\s*/, '').trim();
        setSubmitError(detail && detail !== msg
          ? detail
          : '一部の品物が予約頒布上限に達しました。');
      } else if (msg.includes('item_not_in_catalog')) {
        // 🔴 Rev226（批判的チェック R6-03）: ページを開いた後に売り手が頒布物を差し替えた／消したとき
        //   （migration 0113 L198）。旧実装は「原因不明」の分岐に落ち、**内容を凍結したまま押し直し**を促していた
        //   ＝何度押しても同じ理由で拒否され続け、予約できないまま帰ってしまう。
        const detail = msg.replace(/^.*item_not_in_catalog:\s*/, '').trim();
        setSubmitError(detail && detail !== msg
          ? detail
          : '頒布物の内容が変更されました。ページを開き直してください。');
      } else if (msg.includes('lottery_item_in_items')) {
        // 0158: 抽選の商品を通常の個数で送った（抽選の読み込みに失敗した・読み込み後に抽選へ変わった）。
        setSubmitError(serverDetail(msg, 'lottery_item_in_items',
          '抽選の商品は応募で受け付けています。ページを開き直してください。'));
      } else if (msg.includes('lottery_not_found')) {
        setSubmitError(serverDetail(msg, 'lottery_not_found',
          '抽選の内容が変更されました。ページを開き直してください。'));
      } else if (msg.includes('lottery_closed')) {
        setSubmitError(`${serverDetail(msg, 'lottery_closed', '抽選の受付は終了しました。')}`
          + '（その抽選の「応募する」を外して、もう一度お送りください）');
      } else if (msg.includes('lottery_auto_entry')) {
        setSubmitError(serverDetail(msg, 'lottery_auto_entry',
          'この抽選は、対象の商品を取り置きした方が自動で応募されます。'));
      } else if (msg.includes('lottery_already_entered')) {
        setSubmitError(`${serverDetail(msg, 'lottery_already_entered', 'すでに応募済みの抽選があります。')}`
          + '（その抽選の「応募する」を外して、もう一度お送りください）');
      } else if (msg.includes('lottery_bonus_only')) {
        setSubmitError('おまけの抽選だけでは応募できません。ほかの商品を選ぶか、購入権の抽選に応募してください。');
      } else if (msg.includes('lottery_installation_required')) {
        setSubmitError('このブラウザでは抽選に応募するための情報を用意できませんでした。ページを開き直してください。');
      } else if (msg.includes('lottery_keys_invalid')) {
        setSubmitError('抽選の応募内容を送れませんでした。ページを開き直してください。');
      } else if (msg.includes('duplicate_item_key')) {
        // Rev290（C4-2）: 同じ商品の行が重なって送られた（0163）。正規の画面からは送らない形＝開き直してもらう。
        setSubmitError(serverDetail(msg, 'duplicate_item_key',
          '同じ商品が重なって送られました。ページを開き直してください。'));
      } else if (msg.includes('too_many_items')) {
        // Rev290（C4-2）: 商品と抽選の応募の合計行数がサーバーの上限（200）を超えた（0163:282-284）。
        setSubmitError('一度に送れる商品と抽選の数が多すぎます。数を減らして、もう一度お送りください。');
      } else if (msg.includes('reservation_limit_reached')) {
        setSubmitError('予約が上限に達しました。');
      } else if (msg.includes('reservations closed')) {
        setSubmitError('受付は締め切られました。');
      } else if (msg.includes('page not found')) {
        setSubmitError('ページが見つかりませんでした。');
      } else {
        // Rev88（O-3）: 原因不明＝サーバーに届いた可能性を否定できない。内容は凍結したまま押し直してもらう。
        setSubmitError('予約の送信に失敗しました。通信状況をご確認のうえ、もう一度「取り置きを予約する」を押してください（二重に予約されることはありません）。内容は変更できません。');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const onCancel = async () => {
    if (!result) return;
    // 🔴 Rev298（テイトさん 2026-11-20「未渡しの当選品だけ外す」）: 受け取り済みの取り置きに当選品が足されて「未受取」へ戻った行
    //   （渡し済み＝handed の品がある）を取り消すと、サーバーは受け取っていない当選品だけを外して「受取済み」へ戻す
    //   （とれはんっ！ cancel_reservation・外した当選品の応募は「無効」）。受け取り済みの品まで取り消すように読める文言にしない。
    const hasHanded = !!myRes && myRes.status === 'pending' && myRes.items.some((it) => it.handed === true);
    // 🔴 Rev299（テイトさん決定「無効にする」・とれはんっ！6 経由 2026-11-20）: 一部取り消しでは、同じ取り置きの
    //   まだ抽選していない応募（pending）も無効になる（とれはんっ！ 0188 の cancel_reservation）。
    //   抽選待ちの応募が無いときはその文を出さない＝持っていない応募まで消えるように読ませない。
    const hasPendingEntry = hasHanded && !!myRes && myRes.lottery.some((e) => e.result === 'pending');
    if (!window.confirm(
      hasPendingEntry
        ? '受け取っていない当選品を取り消しますか？\n抽選待ちの応募も無効になります。（受け取り済みの品はそのままです）'
        : hasHanded
          ? '受け取っていない当選品を取り消しますか？（受け取り済みの品はそのままです）'
          : 'この取り置きを取り消しますか？',
    )) return;
    setCancelling(true);
    try {
      const ok = await cancelReservation(result.reservation_id, installId);
      if (ok) {
        // 🔴 Rev298: 取り消しの結果を読み直して、一部だけ外れた（status が collected に戻った）かを確かめる。
        //   ここで控えを消すと受取番号が出なくなる＝受け取り済みの品が残っているのに「取り消し済み」と出てしまう。
        //   サーバーがまだ旧い版（全部取り消す）なら cancelled が返る＝下の従来の扱いになる。読めなかったときも従来どおり。
        let after: MyReservation | null = null;
        try {
          after = await getMyReservation(slug, result.reservation_id, installId);
        } catch {
          after = null;
        }
        if (after && after.status === 'collected') {
          setEditing(false);
          setPartialCancelled({ voidedPending: hasPendingEntry });
          setMyRes(after);
          setMyResLoad('loaded');
          return;
        }
        clearLastReservation(slug); // Rev12: 取り消した予約の番号は再表示しない
        setCancelled(true);
        setEditing(false);
        // 0158: 取り消し後の最新状態（status）を読み直す。
        // 🔴 Rev290（C4-1）: 取り消しでは抽選の応募は void にならない（cancel_reservation は status だけ変える。
        //   void にするのは抽選を引く時＝とれはんっ！ 0168:131-136／0185）。表示側で「抽選待ち」を言い換える（下の lotteryRows）。
        retryMyRes();
      } else {
        // 🔴 Rev287（批判的チェック ラウンド3 C-3）: false は「受取済み」か「予約が見つからない」
        //   （cancel_reservation は status <> 'collected' の行なら取り消し済みでも true を返す＝とれはんっ！ 0019）。
        //   読み直さないと「取り消す」のまま残り、押すたびに同じ alert になる＝最新の状態を読み直す。
        window.alert('取り消せませんでした（すでに受取済みの可能性があります）。');
        retryMyRes();
      }
    } catch (e) {
      // 🔴 Rev84（班E 重要2）: タイムアウトは再試行で通ることが多い。取り消し自体は
      //   status を cancelled にするだけで何度実行しても同じ結果＝押し直して安全。
      window.alert(
        isTimeoutError(e)
          ? '通信が混み合って応答がありません。少し待ってからもう一度お試しください。'
          : '取り消しに失敗しました。少し待ってからもう一度お試しください。',
      );
      // 🔴 Rev290（C4-3）: タイムアウトでもサーバー側では取り消しが通っていることがある＝最新の状態を読み直す
      //   （通っていれば「取り消し済み」の表示に変わる。通っていなければ表示は変わらない）。
      retryMyRes();
    } finally {
      setCancelling(false);
    }
  };

  // ── 0158: 完了画面の個数の修正 ──────────────────────────
  /** 個数を直せない行＝抽選の当選分（lottery の印あり）と、今は抽選の商品になっている key（サーバーも lottery_item_locked で弾く）。
   *  Rev297（A4-2）: 渡し済みの行（handed）も直せない（サーバーは handed_item_locked で弾く）。 */
  const isLotteryLine = (it: MyReservationItem) => !!it.lottery || lotteryByKey.has(it.key);
  const isLockedLine = (it: MyReservationItem) => isLotteryLine(it) || it.handed === true;

  /** 修正のステッパー上限。カタログに在る商品は買い手の上限（limitPerPerson・無ければ 99）、ただし今の個数は下回らない。
   *  カタログから消えた商品は今の個数まで（＝減らすだけ。増やすとサーバーが item_not_in_catalog で弾く）。
   *  🔴 上限の最終判断はサーバー（他の取り置きとの合算・在庫）。 */
  const editMaxQty = (it: MyReservationItem): number => {
    const cat = items.find((c) => c.key === it.key);
    return cat ? Math.max(itemMaxQty(cat), it.qty) : it.qty;
  };

  const startEdit = () => {
    if (!myRes) return;
    const init: Record<string, number> = {};
    for (const it of myRes.items) if (!isLockedLine(it)) init[it.key] = it.qty;
    setEditQty(init);
    setEditError(null);
    setEditDone(false);
    setEditing(true);
  };

  const onUpdateQty = async () => {
    if (!myRes || !result) return;
    // 変えた行だけ送る（送らなかった行はサーバーがそのまま残す）。
    const changes: { key: string; qty: number }[] = [];
    for (const it of myRes.items) {
      const q = editQty[it.key];
      if (!isLockedLine(it) && q != null && q !== it.qty) changes.push({ key: it.key, qty: q });
    }
    if (changes.length === 0) { setEditing(false); return; }
    setUpdating(true);
    setEditError(null);
    try {
      const r = await updateReservationQty(slug, result.reservation_id, installId, changes);
      setMyRes((prev) => (prev ? { ...prev, items: r.items, total_price: r.total_price } : prev));
      // 控え（lastReservation）も直す＝再訪時の表示・とれはんっ！への受け渡し（items=）を今の個数に合わせる。
      const plain: ReservedItem[] = r.items
        .filter((it) => !it.lottery)
        .map((it) => ({ key: it.key, name: it.name, price: it.price, qty: it.qty }));
      updateLastReservationItems(slug, plain);
      setOrderedItems(plain);
      setEditing(false);
      setEditDone(true);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (isTimeoutError(e)) {
        // 個数の修正は「この個数にする」指定＝押し直しても二重には増えない。
        setEditError('通信が混み合って応答がありません。もう一度「この内容で更新」を押してください（同じ個数に直すだけなので、二重に増えることはありません）。');
      } else if (msg.includes('reservation_not_editable')) {
        setEditError('受け取り済み、または取り消し済みのため、個数を直せません。');
        setEditing(false);
        retryMyRes();
      } else if (msg.includes('reservation not found')) {
        setEditError('この取り置きが見つかりませんでした。予約したときと同じ端末・ブラウザでお試しください。');
      } else if (msg.includes('lottery_item_locked')) {
        setEditError(serverDetail(msg, 'lottery_item_locked', '抽選の商品は個数を変更できません。'));
        // Rev283（批判的チェック R2-3-4）: 読み直しと次の更新が並ぶと、古い読み直しの応答が新しい個数を
        //   上書きする＝ほかの「読み直す」分岐と同じく編集を閉じてから読み直す。
        setEditing(false);
        retryMyRes();
      } else if (msg.includes('handed_item_locked')) {
        // Rev297（A4-2）: 渡し済みの品は個数を直せない＝抽選の行と同じく編集を閉じて最新の状態を読み直す。
        setEditError(serverDetail(msg, 'handed_item_locked', '受け取り済みの商品は個数を変更できません。'));
        setEditing(false);
        retryMyRes();
      } else if (msg.includes('item_not_in_reservation')) {
        setEditError('取り置きの内容が変わっています。最新の内容を読み直しましたので、もう一度お試しください。');
        setEditing(false);
        retryMyRes();
      } else if (msg.includes('item_limit_per_person_exceeded')) {
        setEditError(serverDetail(msg, 'item_limit_per_person_exceeded', '一部の品物が一人当たりの限数を超えています。'));
      } else if (msg.includes('item_max_qty_exceeded')) {
        setEditError(serverDetail(msg, 'item_max_qty_exceeded', '一部の品物が予約頒布上限に達しました。'));
      } else if (msg.includes('item_not_in_catalog')) {
        setEditError(serverDetail(msg, 'item_not_in_catalog', '頒布物の内容が変更されました。ページを開き直してください。'));
      } else if (msg.includes('reservation_would_be_empty')) {
        setEditError(serverDetail(msg, 'reservation_would_be_empty', 'すべての商品を 0 にする場合は取り消してください。'));
      } else if (msg.includes('qty_invalid')) {
        setEditError('個数の指定が正しくありません。');
      } else if (msg.includes('page not found')) {
        setEditError('ページが見つかりませんでした。');
      } else {
        setEditError('個数を直せませんでした。通信状況をご確認のうえ、もう一度お試しください。');
      }
    } finally {
      setUpdating(false);
    }
  };

  // ── 読み込み中／エラー ─────────────────────────────────
  if (load === 'loading') {
    return <Centered><div className="spinner" aria-label="読み込み中" /></Centered>;
  }
  if (load === 'notfound') {
    return (
      <Centered>
        <div className="card narrow">
          <div className="brand">🎫 取り置き予約</div>
          <p className="muted">このURLの取り置きページは見つかりませんでした。</p>
          <p className="muted small">URLが正しいかご確認ください。サークルが公開を取り下げた可能性もあります。</p>
          <SiteFooter />
        </div>
      </Centered>
    );
  }
  if (load === 'error' || !page) {
    return (
      <Centered>
        <div className="card narrow">
          <div className="brand">🎫 取り置き予約</div>
          <p className="muted">読み込みに失敗しました。通信状況をご確認のうえ、再度お試しください。</p>
          {/* 🔴 Rev84（班E 重要2）: 再試行導線。会場回線では「時間を置けば通る」失敗が普通に起きる。 */}
          <button className="btn-primary" onClick={retryLoad}>再読み込み</button>
          <SiteFooter />
        </div>
      </Centered>
    );
  }

  // ── 予約完了画面（受取番号） ───────────────────────────
  if (result) {
    // 0158: サーバーの最新状態（get_my_reservation）が読めたらそれを正とし、読めないあいだは手元の控えを出す。
    const live = myResLoad === 'loaded' && myRes ? myRes : null;
    const isCancelled = cancelled || live?.status === 'cancelled';
    const isCollected = live?.status === 'collected';
    const lostPurchase = !!live && live.lottery.some((e) => e.kind === 'purchase' && e.result === 'lost');
    // 抽選の行（結果つき）。読めないあいだは控えから「応募済み」として出す（結果はまだ分からない）。
    const lotteryRows: { key: string; name: string; kind: MyLotteryEntry['kind']; qty: number; label: string; result: LotteryResult | null }[] =
      live
        ? live.lottery.map((e) => (
          // 🔴 Rev290（批判的チェック ラウンド4 C4-1）: 取り消した取り置きの応募は、抽選を引くまで pending のまま残る
          //   （void にするのは抽選の時＝とれはんっ！ 0168:131-136）。「抽選待ち」と出すと当選の見込みがあるように読める。
          isCancelled && e.result === 'pending'
            ? { key: e.key, name: e.name, kind: e.kind, qty: e.qty, label: '無効（取り消し済み）', result: 'void' as LotteryResult }
            : { key: e.key, name: e.name, kind: e.kind, qty: e.qty, label: LOTTERY_RESULT_LABEL[e.result], result: e.result }))
        : orderedLottery.map((e) => ({ key: e.key, name: e.name, kind: e.kind, qty: e.qty, label: '応募済み', result: null }));
    const summaryItems: MyReservationItem[] = live ? live.items : orderedItems;
    const shownTotal = live ? live.total_price : orderedTotal;
    const hasPendingPurchase = live
      ? live.lottery.some((e) => e.kind === 'purchase' && e.result === 'pending')
      : orderedLottery.some((e) => e.kind === 'purchase');
    const canEdit = !!live && live.status === 'pending' && !isCancelled && live.items.some((it) => !isLockedLine(it));
    // Rev297（A4-2）: 渡し済みの品の代金（合計 total_price には含まれたまま＝ブースで払うのは残り）。
    const handedTotal = live
      ? live.items.reduce((s, it) => (it.handed === true ? s + it.price * it.qty : s), 0)
      : 0;
    const showUnpaid = !!live && live.status === 'pending' && !isCancelled && live.items.some((it) => it.handed === true);

    const lotteryList = lotteryRows.length > 0 ? (
      <>
        <p className="muted small" style={{ marginBottom: 4 }}>抽選の応募</p>
        <ul className="summary">
          {lotteryRows.map((e) => (
            <li key={`lot-${e.key}`}>
              <span className="s-name">
                <span className="lottery-badge">抽選</span>
                {e.name}
                <span className="muted small">（{e.kind === 'purchase' ? '購入権' : 'おまけ'}）</span>
              </span>
              <span className="s-qty">×{e.qty}</span>
              <span className={`lottery-result${e.result ? ` lottery-result-${e.result}` : ''}`}>{e.label}</span>
            </li>
          ))}
        </ul>
      </>
    ) : null;

    return (
      <div className="page">
        <div className="card">
          {/* 批判的チェック R1 S3-6（Rev281）: 取り消し後に「取り置き完了」と出さない */}
          <div className="brand">{isCancelled ? '🎫 取り置き（取り消し済み）' : '🎫 取り置き完了'}</div>
          {isCancelled ? (
            <>
              <div className="cancelled-box">
                {!cancelled && lostPurchase
                  ? '購入権の抽選に落選し、ほかに取り置きの商品が残らなかったため、この取り置きは取り消されました。'
                  : 'この取り置きは取り消されました。'}
              </div>
              {/* 抽選の結果はサーバーの最新状態が読めたときだけ（控えの「応募済み」を取り消し後に出さない）。 */}
              {live ? lotteryList : null}
            </>
          ) : (
            <>
              <p className="muted small">当日、ブースでこの受取番号をお伝えください。</p>
              <div className="pickup">
                <span className="pickup-label">受取番号</span>
                <span className="pickup-no">{result.pickup_no}</span>
              </div>
              <CircleHeader page={page} />
              <OshinagakiGallery urls={page.oshinagaki_urls} />

              {/* 0158: 最新状態を読めなかったとき。控えは出したまま、読み直せるようにする。 */}
              {myResLoad === 'error' && (
                <div className="note-box">
                  最新の状態（抽選の結果など）を読み込めませんでした。下は予約したときの控えです。
                  <button className="btn-ghost btn-inline" onClick={retryMyRes}>再読み込み</button>
                </div>
              )}
              {myResLoad === 'notfound' && (
                <div className="note-box">
                  この端末・ブラウザでは最新の状態（抽選の結果など）を確認できませんでした。下は予約したときの控えです。
                </div>
              )}
              {isCollected && partialCancelled && (
                <div className="note-box">
                  {partialCancelled.voidedPending
                    ? '受け取っていない当選品を取り消し、抽選待ちの応募を無効にしました。受け取り済みの品はそのままです。'
                    : '受け取っていない当選品を取り消しました。受け取り済みの品はそのままです。'}
                </div>
              )}
              {isCollected && <div className="note-box">この取り置きは受け取り済みです。</div>}

              {editing && live ? (
                <>
                  {/* 0158（決定10・14）: 抽選の行は直せない＝ステッパーを出さず、赤字で理由を出す。 */}
                  <ul className="items">
                    {live.items.map((it) => {
                      if (isLockedLine(it)) {
                        return (
                          <li key={it.key} className="item item-locked">
                            <div className="item-main">
                              <span className="item-name">
                                {isLotteryLine(it) ? <span className="lottery-badge">抽選</span> : null}
                                {it.handed === true ? <span className="handed-badge">受取済み</span> : null}
                                {it.name}
                              </span>
                              <span className="item-price">×{it.qty}</span>
                            </div>
                          </li>
                        );
                      }
                      const n = editQty[it.key] ?? it.qty;
                      const max = editMaxQty(it);
                      return (
                        <li key={it.key} className="item">
                          <div className="item-main">
                            <span className="item-name">{it.name}</span>
                            <span className="item-price">{yen(it.price)}</span>
                          </div>
                          <div className="stepper">
                            <button
                              className="step-btn"
                              aria-label={`${it.name} を減らす`}
                              onClick={() => setEditQty((p) => ({ ...p, [it.key]: Math.max(0, n - 1) }))}
                              disabled={n <= 0 || updating}
                            >
                              −
                            </button>
                            <span className="step-n">{n}</span>
                            <button
                              className="step-btn"
                              aria-label={`${it.name} を増やす`}
                              onClick={() => setEditQty((p) => ({ ...p, [it.key]: Math.min(max, n + 1) }))}
                              disabled={n >= max || updating}
                            >
                              ＋
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  {(lotteryRows.length > 0 || live.items.some((it) => isLotteryLine(it))) && (
                    <p className="lottery-red-note">{LOTTERY_NO_EDIT_NOTE}</p>
                  )}
                  {live.items.some((it) => it.handed === true) && (
                    <p className="muted small">※ 受け取り済みの商品は個数を直せません。</p>
                  )}
                  <p className="muted small">※ 0 にした商品は取り置きから外れます。個数の上限は送信時にあらためて確認します。</p>
                  {editError ? <div className="error-box">{editError}</div> : null}
                  <button className="btn-primary" onClick={onUpdateQty} disabled={updating}>
                    {updating ? '更新中…' : 'この内容で更新'}
                  </button>
                  {/* 🔴 Rev290（C4-3）: エラーの後に「やめる」を押したら最新の状態を読み直す（タイムアウトでもサーバー側で
                      通っていることがある＝手元の個数のまま残さない）。 */}
                  <button className="btn-ghost" onClick={() => { const hadError = !!editError; setEditing(false); setEditError(null); if (hadError) retryMyRes(); }} disabled={updating}>
                    やめる
                  </button>
                </>
              ) : (
                <>
                  <ul className="summary">
                    {summaryItems.map((it) => (
                      <li key={it.key}>
                        <span className="s-name">
                          {it.lottery ? <span className="lottery-badge">当選</span> : null}
                          {it.handed === true ? <span className="handed-badge">受取済み</span> : null}
                          {it.name}
                        </span>
                        <span className="s-qty">×{it.qty}</span>
                        <span className="s-price">{yen(it.price * it.qty)}</span>
                      </li>
                    ))}
                  </ul>
                  {lotteryList}
                  <div className="total-row">
                    <span>合計</span>
                    <span className="total-amount">{yen(shownTotal)}</span>
                  </div>
                  {showUnpaid && (
                    <div className="total-row">
                      <span>未払い（受け取り済みの分を除く）</span>
                      <span className="total-amount">{yen(Math.max(0, shownTotal - handedTotal))}</span>
                    </div>
                  )}
                  {hasPendingPurchase && <p className="muted small">※ 抽選の当選分は別途（当選すると取り置きに加わります）。</p>}
                  {editDone && <p className="muted small">個数を更新しました。</p>}
                  {editError ? <div className="error-box">{editError}</div> : null}
                  {canEdit && (
                    <button className="btn-ghost" onClick={startEdit}>個数を直す</button>
                  )}
                </>
              )}
              {/* 🔴 Rev83（V-6 / P-8・ユーザー決定 2026-08-02＝「当日はレジの現在価格で会計する」）:
                  取り置きは金額を固定しない＝サークル側が公開後に価格や税設定を変えれば、当日の
                  請求額はここの表示と変わる。仕様としてそう決めた以上、**買い手に先に伝えておく**
                  （黙って違う額を請求すると、その場で「話が違う」になる）。 */}
              <p className="muted small">※ 当日は会場での価格・税設定でお会計します。上の金額と変わる場合があります。</p>
              {/* 0113: 自分が送った備考の控え。サークル側の見え方と揃えるためではなく、
                  **買い手が「ちゃんと伝わったか」を確かめられるようにする**ため
                  （この画面以外に確認する手段が無い＝ログインも履歴も無い）。 */}
              {orderedNote ? (
                <>
                  <p className="muted small" style={{ marginBottom: 4 }}>お送りした備考</p>
                  <div className="mynote-box">{orderedNote}</div>
                </>
              ) : null}
              {page.note ? <div className="note-box">{page.note}</div> : null}
              {/* 🔴 Rev84（班E 注意6）: TTL 超過でも消さずに注記だけ添える（消すと復旧不能・注記は可逆）。 */}
              {restoredStale && (
                <p className="warn-box">
                  ⚠️ この受取番号は保存から時間が経っています。別のイベントのものかもしれませんので、
                  当日ブースでご確認ください。
                </p>
              )}
              <p className="warn-box">
                ⚠️ 同じ端末・ブラウザでこのページを開き直すと受取番号を再表示できます。
                別の端末で見る場合に備えて、スクリーンショットの保存もおすすめします。
              </p>
              {/* 🔴 Rev84（班E 要確認8）: 端末IDを保存できない環境（プライベートブラウズ等）は、
                  ページを開き直した時点で取り消しができなくなる。無反応にせず先に伝える。 */}
              {!idPersisted && (
                <p className="warn-box">
                  ⚠️ このブラウザでは予約情報を保存できません（プライベートブラウズ等）。
                  このページを閉じると受取番号の再表示と取り消しができなくなります。
                  必ずスクリーンショットを保存し、取り消しが必要な場合は当日ブースでお申し出ください。
                </p>
              )}

              {/* とれはんっ！連携（項目3）: 予約したサークルの頒布物を、買い手向けアプリ「とれはんっ！」の
                  自分のお品書きリストにそのまま登録できる導線。ディープリンク torehan://reserve?slug=… で起動し、
                  未インストールの場合の案内（ポータル）も併記する。 */}
              <TorehanCta slug={slug} rno={result.pickup_no} rid={result.reservation_id} orderedItems={orderedItems} />

              <button className="btn-ghost" onClick={onCancel} disabled={cancelling}>
                {cancelling ? '取り消し中…' : 'この取り置きを取り消す'}
              </button>
            </>
          )}
          <SiteFooter />
        </div>
      </div>
    );
  }

  // ── 予約フォーム ───────────────────────────────────────
  return (
    <div className="page">
      <div className="card">
        <div className="brand">🎫 取り置き予約</div>
        <CircleHeader page={page} />
        <OshinagakiGallery urls={page.oshinagaki_urls} />

        {page.note ? <div className="note-box">{page.note}</div> : null}

        {/* Rev88（O-10）: 端末時計が定刻を過ぎているときの注意書き。**閉じない**＝送信はできる。 */}
        {pastCloseAtByDeviceClock && (
          <div className="note-box">
            受付終了の予定時刻を過ぎています。まだ予約できる場合もありますので、そのままお進みください
            （受け付けられないときは送信後にお知らせします）。
          </div>
        )}

        {closed ? (
          <div className="closed-box">現在、取り置きの受付は締め切られています。</div>
        ) : items.length === 0 ? (
          <p className="muted">公開されている品物がありません。</p>
        ) : (
          <>
            {/* 0158: 抽選の読み込みに失敗。どの商品が抽選かは分からない＝通常の予約は続けられることを伝え、読み直せるようにする。 */}
            {lotteryLoad === 'error' && (
              <div className="note-box">
                抽選の情報を読み込めませんでした。抽選の商品には今は応募できません（通常の商品は予約できます）。
                <button className="btn-ghost btn-inline" onClick={refreshLottery}>再読み込み</button>
              </div>
            )}
            {/* 🔴 0158（決定14）: 抽選の商品があるページだけ、一覧の上に朱記。 */}
            {hasLotteryItems && <p className="lottery-red-note">{LOTTERY_NO_EDIT_NOTE}</p>}
            <ul className="items">
              {items.map((it) => {
                const lot = lotteryByKey.get(it.key);
                if (lot) {
                  // 0158: 抽選の商品＝ステッパーを出さない。🔴 応募数は出さない（決定19・サーバーも返さない）。
                  const st = lotteryState(lot);
                  const sourceNames = lot.bonusTarget === 'holders'
                    ? lot.bonusSourceKeys.map((k) => nameByKey.get(k)).filter((v): v is string => !!v)
                    : [];
                  return (
                    <li key={it.key} className="item item-lottery">
                      <div className="item-main">
                        <span className="item-name"><span className="lottery-badge">抽選</span>{it.name}</span>
                        <span className="item-price">{lot.kind === 'bonus' ? 'おまけ（無料）' : yen(it.price)}</span>
                      </div>
                      <div className="item-limits">
                        <span className="limit-tag">{lot.kind === 'purchase' ? '購入権の抽選' : 'おまけの抽選'}</span>
                        <span className="limit-tag">当選 {lot.winners}名</span>
                        <span className="limit-tag">当選者1人あたり {lot.qtyPerWinner}点</span>
                        <span className="limit-tag">締切 {lotteryDeadlineText(lot)}</span>
                      </div>
                      {lot.kind === 'bonus' && st === 'open' && (
                        <p className="muted small lottery-sub">※ おまけの抽選だけでは応募できません（ほかの商品の取り置きが必要です）。</p>
                      )}
                      {st === 'auto' && sourceNames.length > 0 && (
                        <p className="muted small lottery-sub">対象の商品: {sourceNames.join('、')}</p>
                      )}
                      <div className="lottery-action">
                        {st === 'open' ? (
                          <label className="lottery-check">
                            <input
                              type="checkbox"
                              checked={!!entered[it.key]}
                              onChange={(e) => toggleEntered(it.key, e.target.checked)}
                              disabled={contentLocked}
                            />
                            応募する
                          </label>
                        ) : st === 'auto' ? (
                          <span className="muted small">対象の商品を取り置きすると自動で応募されます</span>
                        ) : (
                          <span className="lottery-state">{st === 'drawn' ? '抽選済み' : '受付終了'}</span>
                        )}
                      </div>
                    </li>
                  );
                }
                const n = qty[it.key] ?? 0;
                const max = itemMaxQty(it);
                const limitTag = it.limitPerPerson != null && it.limitPerPerson > 0
                  ? `（お一人様${it.limitPerPerson}点まで）` : null;
                // 頒布上限（maxQty）は表示しない（在庫数を買い手に見せない・Rev10）。ステッパーの上限制御は max で維持
                // 🔴 Rev86（ラウンド17・重要 I-4／migration 0064(B)）: maxQty は**サーバーからも来なくなった**
                //   （`get_reservation_page` が items から落とす）。表示しないだけでは DevTools から読めていた。
                //   `max`（= itemMaxQty）は limitPerPerson だけで決まるので、ここの挙動は変わらない。
                return (
                  <li key={it.key} className="item">
                    <div className="item-main">
                      <span className="item-name">{it.name}</span>
                      <span className="item-price">{yen(it.price)}</span>
                    </div>
                    {limitTag && (
                      <div className="item-limits">
                        <span className="limit-tag">{limitTag}</span>
                      </div>
                    )}
                    <div className="stepper">
                      <button
                        className="step-btn"
                        aria-label={`${it.name} を減らす`}
                        onClick={() => setItemQty(it.key, n - 1)}
                        disabled={n <= 0 || contentLocked}
                      >
                        −
                      </button>
                      <span className="step-n">{n}</span>
                      <button
                        className="step-btn"
                        aria-label={`${it.name} を増やす`}
                        onClick={() => setItemQty(it.key, n + 1)}
                        disabled={n >= max || contentLocked}
                      >
                        ＋
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="total-row">
              <span>合計</span>
              <span className="total-amount">{yen(total)}</span>
            </div>
            {/* 0158: 合計は抽選以外の商品だけ（当選するかは抽選まで分からない）。 */}
            {hasLotteryItems && <p className="muted small">※ 抽選の当選分は別途（上の合計には含みません）。</p>}
            {/* 🔴 Rev83（V-6 / P-8）: 完了画面と同じ注記を**予約する前**にも出す。
                後から知らされるより、申し込む時点で分かっている方がトラブルにならない。 */}
            <p className="muted small">※ 当日は会場での価格・税設定でお会計します。上の金額と変わる場合があります。</p>

            {/* 🔴 Rev88（O-3）: 送信結果が不明なあいだは内容を触らせない。理由を書かないと「壊れている」と見える。 */}
            {contentLocked && (
              <p className="muted small">
                ※ 送信結果の確認中のため、内容は変更できません。そのまま「取り置きを予約する」を押し直してください
                （二重に予約されることはありません）。内容を変えたいときは、予約が確定してから取り消して取り直してください。
              </p>
            )}

            <label className="field">
              <span className="field-label">ニックネーム（任意）</span>
              <input
                className="input"
                type="text"
                value={nickname}
                maxLength={40}
                placeholder="例: とれはん太郎"
                onChange={(e) => setNickname(e.target.value)}
                disabled={contentLocked}
              />
            </label>
            <p className="muted small">
              ※ お名前・連絡先などは取得しません。受け渡しは当日の受取番号で行います。
            </p>

            {/* 0113: 買い手からの備考（任意）。サークル側（レジさぽっ！アプリ）の予約一覧に表示される。
                🔴 `disabled={contentLocked}` は Rev88（O-3）と同じ理由＝送信結果が不明な間に書き換えると、
                   冪等キーで返ってきた1回目の予約（＝古い備考）と手元の控えが食い違う。
                🔴 Rev156: `SHOW_BUYER_NOTE` が false のあいだは**欄ごと出さない**
                   （理由と解除条件は定義側の docblock）。 */}
            {SHOW_BUYER_NOTE && (
              <>
                <label className="field">
                  <span className="field-label">備考（任意）</span>
                  <textarea
                    className="input textarea"
                    value={buyerNote}
                    maxLength={NOTE_MAX_LEN}
                    rows={3}
                    placeholder="例: 15時ごろに伺います／お釣りのないようにお持ちします"
                    onChange={(e) => setBuyerNote(e.target.value)}
                    disabled={contentLocked}
                  />
                </label>
                <span className="field-count">{buyerNote.length} / {NOTE_MAX_LEN}</span>
                <p className="muted small">
                  ※ 受け渡しに関するご要望などがあればご記入ください。サークルの方に表示されます。
                  個人情報（お名前・連絡先・住所など）は書かないでください。
                </p>
              </>
            )}

            {page.has_password && (
              <label className="field">
                <span className="field-label">パスワード</span>
                <input
                  className="input"
                  type="password"
                  value={password}
                  placeholder="パスワードを入力"
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={contentLocked}
                />
              </label>
            )}

            {submitError ? <div className="error-box">{submitError}</div> : null}

            <button className="btn-primary" onClick={onSubmit} disabled={submitting}>
              {submitting ? '送信中…' : '取り置きを予約する'}
            </button>
          </>
        )}
        <SiteFooter />
      </div>
    </div>
  );
}

// とれはんっ！起動 CTA（項目3）。予約完了画面の下部に置く。
// ディープリンク（torehan://reserve?slug=…）は <a href> で開く＝モバイルのカスタムスキーム起動が最も確実。
// アプリ未導入の人向けに、ポータル（rurifukuro.github.io/torehan/）への案内リンクも併記する。
// ?src= は LP の計測（rurifukuro.github.io の analytics.js）が読む流入元＝閲覧記録の src 列と、
// ストアボタンの App Store ct ／ Play utm_source に同じ値が載る。これが無いと取り置き経由の DL を
// 他の LP 流入（直打ち・ブックマーク）と区別できない（rel="noreferrer" で参照元も残らないため）。
const TOREHAN_PORTAL = 'https://rurifukuro.github.io/torehan/?src=urehan_reserve';
function TorehanCta({ slug, rno, rid, orderedItems }: { slug: string; rno: number; rid: string; orderedItems: ReservedItem[] }) {
  // items= は key:qty のカンマ区切り（例: pA:2,bB:1）。とれはんっ！側で予約個数を反映する。
  const itemsParam = orderedItems.length > 0
    ? `&items=${encodeURIComponent(orderedItems.map((it) => `${it.key}:${it.qty}`).join(','))}`
    : '';
  // Rev243: rid= は予約ID。とれはんっ！が「抽選結果のお知らせ」プッシュを、この予約に紐づけて届けるために使う
  //   （とれはんっ！ migration 0157 `reservation_push_links`・本体 urehan Rev241/242 の決定8）。
  //   推測できない 32 桁の乱数＝これを知っていても取り消しはできない（取り消しは端末IDの一致も要る）。
  const ridParam = rid ? `&rid=${encodeURIComponent(rid)}` : '';
  const deepLink = `torehan://reserve?slug=${encodeURIComponent(slug)}&rno=${rno}${ridParam}${itemsParam}`;
  const [showFallback, setShowFallback] = useState(false);

  // <a href> によるカスタムスキーム遷移はそのまま走らせる（preventDefault しない＝モバイルで最も確実）。
  // アプリが起動すればブラウザはバックグラウンド（visibilityState='hidden'）になる。
  // 一定時間後もページが前面（'visible'）のままなら未起動の可能性が高いので、入手導線を出して
  // 「ボタンを押しても無反応で行き止まり」を防ぐ。起動できた人には誤って出さない（visible 判定で抑制）。
  const onTryOpen = () => {
    setShowFallback(false);
    window.setTimeout(() => {
      if (document.visibilityState === 'visible') setShowFallback(true);
    }, 1800);
  };

  return (
    <div className="torehan-cta">
      <div className="torehan-cta-title">📲 とれはんっ！に頒布物を登録</div>
      <p className="torehan-cta-text">
        「とれはんっ！」は買い手向けの無料お品書き管理アプリ。
        いま予約したこのサークルの頒布物を、そのままあなたのリストへ登録できます。
        当日の買い回り・予算管理・サークルの場所メモに便利です。
        <br />
        <span className="torehan-cta-note">※ アプリをインストール済みの方は下のボタンで開けます。</span>
      </p>
      <a className="btn-primary btn-as-link" href={deepLink} onClick={onTryOpen}>
        とれはんっ！で開く
      </a>
      {showFallback ? (
        <div className="torehan-cta-fallback">
          <p className="torehan-cta-fallback-text">
            アプリが開きませんでしたか？ まだインストールされていない場合は、こちらから入手できます。
          </p>
          <a className="btn-primary btn-as-link" href={TOREHAN_PORTAL} target="_blank" rel="noreferrer">
            とれはんっ！を入手する
          </a>
        </div>
      ) : null}
      <a className="torehan-install" href={TOREHAN_PORTAL} target="_blank" rel="noreferrer">
        アプリをお持ちでない方・「とれはんっ！」とは？ →
      </a>
    </div>
  );
}

function CircleHeader({ page }: { page: ReservationPage }) {
  const sub = [page.author_name, page.space].filter(Boolean).join(' ／ ');
  return (
    <div className="circle">
      <div className="circle-name">{page.circle_name || 'サークル'}</div>
      {sub ? <div className="circle-sub">{sub}</div> : null}
    </div>
  );
}

function OshinagakiGallery({ urls }: { urls: string[] }) {
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  if (urls.length === 0) return null;
  return (
    <>
      <div className="oshi-gallery">
        {urls.map((url, i) => (
          <img key={i} src={url} alt={`お品書き ${i + 1}`} className="oshi-thumb" onClick={() => setLightboxIdx(i)} />
        ))}
      </div>
      {lightboxIdx !== null && (
        <div className="oshi-lightbox" onClick={() => setLightboxIdx(null)}>
          <button className="oshi-lightbox-close" onClick={() => setLightboxIdx(null)}>×</button>
          {urls.length > 1 && (
            <>
              <button
                className="oshi-lightbox-nav prev"
                onClick={(e) => { e.stopPropagation(); setLightboxIdx((lightboxIdx - 1 + urls.length) % urls.length); }}
              >‹</button>
              <button
                className="oshi-lightbox-nav next"
                onClick={(e) => { e.stopPropagation(); setLightboxIdx((lightboxIdx + 1) % urls.length); }}
              >›</button>
            </>
          )}
          <img src={urls[lightboxIdx]} alt={`お品書き ${lightboxIdx + 1}`} onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="page center">{children}</div>;
}
