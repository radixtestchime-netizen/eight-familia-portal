-- タスクの操作履歴（ステータス変更・内容編集の両方）を記録するテーブル。
-- 「誰が・いつ・何をしたか」を一覧できるようにする。
CREATE TABLE IF NOT EXISTS task_history (
  id TEXT PRIMARY KEY,
  taskId TEXT NOT NULL,
  actorId TEXT,
  actorName TEXT,
  action TEXT,
  detail TEXT,
  createdAt TEXT
);
CREATE INDEX IF NOT EXISTS idx_task_history_taskId ON task_history(taskId);
