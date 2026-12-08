-- ポータルの予定に「タグ」を追加する。
-- 1つの予定につき、タグは必ず0個または1個まで（複数選択不可・未選択も可）。
-- 値はタグの内部キー（例: 'kanrichoukura' など）を表すTEXT、未選択はNULL。
-- 実行方法: npm run db:migrate:portaleventstag

ALTER TABLE portal_events ADD COLUMN tag TEXT;
