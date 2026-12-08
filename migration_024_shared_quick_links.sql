-- よく使うリンク：これまでユーザーごとに別々だった表示内容を、全員共通の
-- 1つのリストに統一する。初期値は「山田 太郎」が現在保存している内容を
-- そのまま引き継ぐ（未設定の場合は NULL のままとなり、画面側の既定リストが
-- そのまま使われる）。
-- 実行方法: npm run db:migrate:sharedquicklinks

CREATE TABLE IF NOT EXISTS shared_quick_links (
  id TEXT PRIMARY KEY,
  linksJson TEXT,
  updatedBy TEXT,
  updatedAt TEXT
);

INSERT INTO shared_quick_links (id, linksJson, updatedBy, updatedAt)
SELECT 'default', quickLinks, id, datetime('now')
FROM users
WHERE name = '山田 太郎'
LIMIT 1
ON CONFLICT(id) DO UPDATE SET
  linksJson = excluded.linksJson,
  updatedBy = excluded.updatedBy,
  updatedAt = excluded.updatedAt;
