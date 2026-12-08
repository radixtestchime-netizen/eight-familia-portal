-- 画面の配色（背景カラー／アクセントカラー）をログイン本人ごとに
-- 選べるようにするための列を追加する。
-- 値は選択したカラーコード（例: '#E9E4E3'）を保存し、NULL の場合は
-- 既存の配色（デフォルト）のままとする。
-- 実行方法: npm run db:migrate:theme

ALTER TABLE users ADD COLUMN themeAccent TEXT;
ALTER TABLE users ADD COLUMN themeBg TEXT;
