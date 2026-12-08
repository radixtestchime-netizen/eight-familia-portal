-- タスク管理：自分で作成し、他の人にも割り当てられる「タスク」の実データ化。
-- 完了ボタンを押すまでタスク欄に表示され続ける。
-- 実行方法: npm run db:migrate:tasks

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT,
  content TEXT,
  dueDate TEXT,
  requesterId TEXT,
  requesterName TEXT,
  assigneeJson TEXT,
  fileNames TEXT,
  status TEXT,
  completedAt TEXT,
  createdAt TEXT,
  updatedAt TEXT
);
