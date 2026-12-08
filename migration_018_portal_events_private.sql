-- ポータルの予定に「非公開（内容を共有しない）」フラグを追加する。
-- この値がONの予定は、作成者・参加者には通常どおり表示されるが、
-- 「表示する人を選択」の設定だけで閲覧している人には、
-- タイトル・場所・メモ等の内容は見せず、「予定あり」として
-- 日時のみが分かるように表示を差し替える。
-- 実行方法: npm run db:migrate:portaleventsprivate

ALTER TABLE portal_events ADD COLUMN isPrivate INTEGER NOT NULL DEFAULT 0;
