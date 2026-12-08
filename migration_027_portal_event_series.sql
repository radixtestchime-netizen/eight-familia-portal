-- ポータル予定（カレンダー）：期間指定（複数日）・毎週繰り返し登録に対応するため、
-- 同じ一括登録で作成された複数の予定行を束ねるseriesIdを追加する。
-- （true RRULE的な繰り返しではなく、登録時に該当する日付ぶんだけ行を複製する方式。
--   既存のカレンダー表示ロジック（1行=1日）をそのまま使えるようにするため。）
-- 実行方法: npm run db:migrate:eventseries

ALTER TABLE portal_events ADD COLUMN seriesId TEXT;
