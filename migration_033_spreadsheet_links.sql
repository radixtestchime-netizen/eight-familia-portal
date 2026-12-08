-- 「よく使うリンク」の「共有スプレッドシート」を開くと、直接1つのシートに
-- 飛ぶのではなく「リード用」「商談用」などの一覧から選べるようにするための
-- テーブル。financial_institutions と同じ考え方で、内容はJSONとしてまるごと
-- 1件（id='default'）で保存する。
-- 実行方法: npm run db:migrate:spreadsheetlinks

CREATE TABLE IF NOT EXISTS shared_spreadsheet_links (
  id TEXT PRIMARY KEY,
  dataJson TEXT,
  updatedBy TEXT,
  updatedAt TEXT
);
