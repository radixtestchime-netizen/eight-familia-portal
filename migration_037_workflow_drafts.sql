-- 申請の下書き保存機能：社内ワークフロー（動的フォーム）の入力内容を、
-- 申請経路を決める前の段階で保存しておけるようにする。
-- 実行方法: npm run db:migrate:workflowdrafts

CREATE TABLE IF NOT EXISTS workflow_drafts (
  id TEXT PRIMARY KEY,
  applicantId TEXT,
  applicantName TEXT,
  workflowScope TEXT,
  workflowName TEXT,
  title TEXT,
  fieldValuesJson TEXT,
  fileValuesJson TEXT,
  createdAt TEXT,
  updatedAt TEXT
);
