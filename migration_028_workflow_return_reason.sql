-- ワークフロー申請の「差し戻し」機能用：承認者が差し戻した際の理由（任意入力）を保存する列。
-- 差し戻し時は申請データ（標題・内容・添付ファイル・承認ルート）はそのまま保持され、
-- 申請者が内容を確認・修正のうえ再申請（ステータスを「審査中」に戻す）できるようにする。
-- 実行方法: npm run db:migrate:wfreturn

ALTER TABLE workflow_requests ADD COLUMN returnReason TEXT;
