-- 送信一覧から過去の申請が消えて見える問題の修正。
-- 前回の受信一覧の件と同様の原因で、「柏谷 寧香」さん（id: ed9d19e958f17aee2036cb1fef6c5b62）
-- がご自身で申請した2件（申請NO 00001, 00004）の送信一覧向け非表示フラグ
-- （hiddenFromSenderJson）がすでに設定されていたことが判明した
-- （送信一覧の「削除する」ボタンによるもの。申請データ自体には影響しない）。
-- これにより、同氏の送信一覧ではご自身が申請した件が0件に見える状態になっていた。
-- このマイグレーションは、その非表示フラグだけをクリアし、送信一覧に再表示されるようにする。
-- 実行方法: npm run db:fix:wfsenderhidden

UPDATE workflow_requests
SET hiddenFromSenderJson = NULL
WHERE hiddenFromSenderJson LIKE '%ed9d19e958f17aee2036cb1fef6c5b62%';
