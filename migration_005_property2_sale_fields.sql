-- 「販売中物件一覧」トップ画面に表示する項目と、物件登録画面からのマイソク登録用に
-- properties2 テーブルへ項目を追加する。
-- 実行方法: npm run db:migrate:property2sale

ALTER TABLE properties2 ADD COLUMN endSettlementDate TEXT;
ALTER TABLE properties2 ADD COLUMN bank TEXT;
ALTER TABLE properties2 ADD COLUMN customerName TEXT;
ALTER TABLE properties2 ADD COLUMN assignee TEXT;
ALTER TABLE properties2 ADD COLUMN salesActivity TEXT;
ALTER TABLE properties2 ADD COLUMN management TEXT;
ALTER TABLE properties2 ADD COLUMN registrationStatus TEXT;
ALTER TABLE properties2 ADD COLUMN sbjStatus TEXT;
ALTER TABLE properties2 ADD COLUMN aeonStatus TEXT;
ALTER TABLE properties2 ADD COLUMN myosokuAssetId TEXT;
ALTER TABLE properties2 ADD COLUMN sbjMyosokuAssetId TEXT;
ALTER TABLE properties2 ADD COLUMN aeonMyosokuAssetId TEXT;
