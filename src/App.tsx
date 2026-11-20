import { HashRouter, Routes, Route, Navigate, useParams } from 'react-router-dom';
import { ReservePage } from './pages/ReservePage';
import { HomePage } from './pages/HomePage';

// 取り置きページは `/#/r/:slug`（HashRouter＝GitHub Pages のサブパス配信に強い）。

/** Rev283（批判的チェック R2-3-2）: slug ごとに ReservePage を作り直す。
 *  react-router は同じ Route の要素を使い回す＝同じタブで /r/A → /r/B と移ると、A の予約結果
 *  （受取番号・取り消しボタン）が B の見出しの下に残り、取り消しを押すと A の予約が消えていた。 */
function KeyedReservePage() {
  const { slug = '' } = useParams();
  return <ReservePage key={slug} />;
}
export default function App() {
  return (
    <HashRouter>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/r/:slug" element={<KeyedReservePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </HashRouter>
  );
}
