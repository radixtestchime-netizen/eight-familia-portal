-- 2026-12-11 ワークフローの進行状況の記録（だれが・いつ・何をしたか・コメント）
-- Worker が初めて使う時に自分で足す（ensureStepLogColumn）。手で入れる場合はこれ。
ALTER TABLE workflow_requests ADD COLUMN stepLogJson TEXT;
