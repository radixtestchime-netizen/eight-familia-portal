-- 名前の横（ユーザーチップ）に表示する「新着お知らせ」用のテーブル。
-- 以下の4種類のイベントが起きた対象者ごとに1行ずつ作成する。
--   approval_pending   : 自分の番でワークフローの承認待ちになったとき
--   workflow_done      : 自分が申請したワークフローが最終決済されたとき（確認者の未完了は問わない）
--   task_assigned      : 自分にタスクが割り当てられたとき
--   task_completed     : 自分が依頼したタスクが完了にされたとき
-- isRead は本人がお知らせ一覧を開いた時点でまとめて1にする（既読管理）。
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  url TEXT,
  isRead INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_userId_createdAt ON notifications(userId, createdAt);
