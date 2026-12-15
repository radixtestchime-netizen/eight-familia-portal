-- 物件登録「契約・書類」に項目を追加する。
-- 実行方法: npm run db:migrate:property2thirdparty
-- （本番へは2026-12-19に Claude が直接 d1_database_query で実行済み。
--   このファイルは再実行しても ADD COLUMN が失敗するだけで害はないが、
--   念のため一度実行済みであることをここに記しておく。）

ALTER TABLE properties2 ADD COLUMN thirdPartySale TEXT;
ALTER TABLE properties2 ADD COLUMN registrationFlow TEXT;
