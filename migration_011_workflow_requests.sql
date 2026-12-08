-- 社内ワークフロー（申請・承認）の実データ化。
-- 1) 申請・承認を保存する workflow_requests テーブルを新設
--    （申請NOは全従業員を通して自動採番）
-- 2) 自分の申請の更新を確認したかどうかを管理する列を users に追加
-- 実行方法: npm run db:migrate:workflow

CREATE TABLE IF NOT EXISTS workflow_requests (
  id TEXT PRIMARY KEY,
  requestNo TEXT,
  workflowType TEXT,
  title TEXT,
  content TEXT,
  fileNames TEXT,
  applicantId TEXT,
  applicantName TEXT,
  approver1Id TEXT,
  approver1Name TEXT,
  approver1Status TEXT,
  approver1At TEXT,
  approver2Json TEXT,
  finalApproverId TEXT,
  finalApproverName TEXT,
  finalApproverStatus TEXT,
  finalApproverAt TEXT,
  currentStep TEXT,
  status TEXT,
  createdAt TEXT,
  updatedAt TEXT
);

ALTER TABLE users ADD COLUMN workflowLastSeenAt TEXT;
