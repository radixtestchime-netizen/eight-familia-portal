-- 受信一覧に何も表示されない問題の修正。
-- 調査の結果、既存の申請5件すべてにおいて「柏谷 寧香」さん（id: ed9d19e958f17aee2036cb1fef6c5b62）
-- の受信一覧向け非表示フラグ（hiddenFromReceiverJson）がすでに設定されていたことが
-- 判明した（受信一覧の「削除する」ボタンによるもの。申請データ自体には影響しない）。
-- これにより、同氏の画面では承認者として関与しているすべての申請が受信一覧から
-- 除外され、何も表示されない状態になっていた。
-- このマイグレーションは、その非表示フラグだけをクリアし、受信一覧に再表示されるようにする。
-- 送信一覧側の非表示フラグ（hiddenFromSenderJson）は意図的な削除操作と判断し、変更しない。
-- 実行方法: npm run db:fix:wfreceiverhidden

UPDATE workflow_requests
SET hiddenFromReceiverJson = NULL
WHERE hiddenFromReceiverJson LIKE '%ed9d19e958f17aee2036cb1fef6c5b62%';
