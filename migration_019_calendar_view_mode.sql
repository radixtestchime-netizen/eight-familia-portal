-- カレンダーの表示設定（日表示／週表示／月表示）を、ログイン本人ごとに
-- 保存できるようにするための列を追加する。
-- 値は 'day' | 'week' | 'month' のいずれか（未設定の場合は月表示とする）。
-- 実行方法: npm run db:migrate:calendarviewmode

ALTER TABLE users ADD COLUMN calendarViewMode TEXT;
