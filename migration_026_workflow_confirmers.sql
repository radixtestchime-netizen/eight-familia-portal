-- ワークフロー全体共通：最終承認者のあとに「確認」として複数人を追加できるようにする。
-- 承認フロー（currentStep／status）には一切関与しない、共有・閲覧専用の宛先。
-- 実行方法: npm run db:migrate:wfconfirmers

ALTER TABLE workflow_requests ADD COLUMN confirmerJson TEXT;
ALTER TABLE workflow_route_defaults ADD COLUMN confirmerJson TEXT;
