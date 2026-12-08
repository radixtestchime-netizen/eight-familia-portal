-- 進捗表 拡張マイグレーション パート2 (b)
-- 既存データには影響しません（列を追加するだけです）。

ALTER TABLE progress_records ADD COLUMN settlementOrPasswordSetup TEXT;
ALTER TABLE progress_records ADD COLUMN scrivenerCollection TEXT;
ALTER TABLE progress_records ADD COLUMN scrivenerMainScreening TEXT;
ALTER TABLE progress_records ADD COLUMN scrivenerBankDate TEXT;
ALTER TABLE progress_records ADD COLUMN scrivenerPurchaseSettlement TEXT;
ALTER TABLE progress_records ADD COLUMN scrivenerCustomerCollection1 TEXT;
ALTER TABLE progress_records ADD COLUMN scrivenerRtHomeDocs TEXT;
ALTER TABLE progress_records ADD COLUMN scrivenerTaxTwoYearsAgo TEXT;
ALTER TABLE progress_records ADD COLUMN scrivenerOrVideoWatched TEXT;
ALTER TABLE progress_records ADD COLUMN docsVacancy TEXT;
ALTER TABLE progress_records ADD COLUMN docsMainScreeningRequestDate TEXT;
ALTER TABLE progress_records ADD COLUMN docsBankTime TEXT;
ALTER TABLE progress_records ADD COLUMN docsAcDate TEXT;
ALTER TABLE progress_records ADD COLUMN docsShipping1 TEXT;
ALTER TABLE progress_records ADD COLUMN docsWithholding TEXT;
