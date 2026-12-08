-- カレンダーで「常に合わせて表示する同僚」を、ログイン本人ごとに
-- 保存できるようにするための列を追加する。
-- 値は選択した同僚のユーザーIDのJSON配列（例: '["u2","u5"]'）。
-- 未設定（NULL）の場合は「自分の予定のみ」を表示する。
-- 実行方法: npm run db:migrate:calwatch

ALTER TABLE users ADD COLUMN calendarWatchIds TEXT;
