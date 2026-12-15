-- 物件登録「受領関連」に項目を追加する（所有者変更届／口座振替用紙）。
-- 実行方法: npm run db:migrate:property2receiveddocs
-- （本番へは2026-12-20に Claude が直接 d1_database_query で実行済み。
--   このファイルは再実行しても ADD COLUMN が失敗するだけで害はないが、
--   念のため一度実行済みであることをここに記しておく。）

ALTER TABLE properties2 ADD COLUMN ownerChangeNotice TEXT;
ALTER TABLE properties2 ADD COLUMN directDebitForm TEXT;
