-- 新着お知らせの項目ごとに、メール・ウェブ内（ポータルの「新着お知らせ」）を
-- それぞれ本人が受け取るかどうか選べるようにする設定（JSON文字列）。
-- 実行方法: npm run db:migrate:usersnotifyprefs
-- （本番へは2026-12-20に Claude が直接 d1_database_query で実行済み。
--   このファイルは再実行しても ADD COLUMN が失敗するだけで害はないが、
--   念のため一度実行済みであることをここに記しておく。）

ALTER TABLE users ADD COLUMN notifyPrefs TEXT;
