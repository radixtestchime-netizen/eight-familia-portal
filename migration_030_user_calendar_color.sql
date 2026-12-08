-- スケジュール（カレンダー）の予定チップを、タグ未設定のときに作成者ごとの色で
-- 表示できるようにするため、ユーザーごとの「予定の色」を保存する列を追加する。
-- 実行方法: npm run db:migrate:usercalendarcolor

ALTER TABLE users ADD COLUMN calendarColor TEXT;
