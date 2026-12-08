-- 「よく使うリンク」をユーザーごとに追加・削除できるようにするため、
-- users テーブルに quickLinks 列を追加する。
-- {title, url} の配列をJSON文字列として保存する（未設定の場合は従来のサンプルを表示）。
-- 実行方法: npm run db:migrate:quicklinks

ALTER TABLE users ADD COLUMN quickLinks TEXT;
