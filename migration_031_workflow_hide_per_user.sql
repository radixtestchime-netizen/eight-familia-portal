-- ワークフローの送信一覧・受信一覧に「削除」を追加するための列。
-- あくまでその人の画面から表示しなくするだけで、申請データ自体は消えない。
-- どのユーザーがどちらの一覧から非表示にしたかをJSON配列で保存する。
-- 実行方法: npm run db:migrate:wfhide

ALTER TABLE workflow_requests ADD COLUMN hiddenFromSenderJson TEXT;
ALTER TABLE workflow_requests ADD COLUMN hiddenFromReceiverJson TEXT;
