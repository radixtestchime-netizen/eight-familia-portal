-- 社内Wiki：フォルダ作成・ファイルアップロードは管理者のみ（バックエンドでも
-- role='管理者' を確認する）。閲覧・ダウンロードは全員可能。
-- ファイルの実体は既存の MYOSOKU_BUCKET（R2）に "wiki/<id>" というキーで保存する
-- （新しいR2バケットを用意する必要はない）。
-- 実行方法: npm run db:migrate:wiki

CREATE TABLE IF NOT EXISTS wiki_folders (
  id TEXT PRIMARY KEY,
  name TEXT,
  createdBy TEXT,
  createdByName TEXT,
  createdAt TEXT
);

CREATE TABLE IF NOT EXISTS wiki_files (
  id TEXT PRIMARY KEY,
  folderId TEXT,
  fileName TEXT,
  size INTEGER,
  contentType TEXT,
  uploadedBy TEXT,
  uploadedByName TEXT,
  createdAt TEXT
);
