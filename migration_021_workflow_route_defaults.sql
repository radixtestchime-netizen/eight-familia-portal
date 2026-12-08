-- 社内ワークフローの「申請経路」の初期値（デフォルトの承認ルート）を、
-- ワークフローの種類ごとに一括設定できるようにするためのテーブル。
-- key は「scope||name」形式（通勤届・住所届のみ固定キー 'commute' を使う）。
-- ここに設定がある種類は、どのユーザーが申請画面を開いても、
-- 承認者1・承認者2（全員）・最終承認者の初期値としてこの内容が反映される
-- （申請者は申請時にその場で変更することもできる）。
-- 実行方法: npm run db:migrate:wfroutedefaults

CREATE TABLE IF NOT EXISTS workflow_route_defaults (
  key TEXT PRIMARY KEY,
  approver1Id TEXT,
  approver2Json TEXT,
  finalApproverId TEXT,
  updatedBy TEXT,
  updatedAt TEXT
);
