-- 進捗表 拡張マイグレーション パート3 (c)
-- 既存データには影響しません（列を追加するだけです）。

ALTER TABLE progress_records ADD COLUMN docsTaxDirectRecent TEXT;
ALTER TABLE progress_records ADD COLUMN docsOrPreSettlement TEXT;
ALTER TABLE progress_records ADD COLUMN officialContractDate TEXT;
ALTER TABLE progress_records ADD COLUMN officialMissingDocs TEXT;
ALTER TABLE progress_records ADD COLUMN officialSettlementPayment TEXT;
ALTER TABLE progress_records ADD COLUMN officialOpsDeptDate TEXT;
ALTER TABLE progress_records ADD COLUMN officialOffice2 TEXT;
ALTER TABLE progress_records ADD COLUMN officialTaxFinalized TEXT;
ALTER TABLE progress_records ADD COLUMN officialTaxPrevYearPayment TEXT;
ALTER TABLE progress_records ADD COLUMN officialOrTwoDaysBefore TEXT;
ALTER TABLE progress_records ADD COLUMN bankContractDocPrep TEXT;
ALTER TABLE progress_records ADD COLUMN bankStampDuty TEXT;
ALTER TABLE progress_records ADD COLUMN bankPayment TEXT;
ALTER TABLE progress_records ADD COLUMN bankPaymentDate TEXT;
ALTER TABLE progress_records ADD COLUMN bankInsuranceIssued TEXT;
