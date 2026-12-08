-- 進捗表 拡張マイグレーション パート4 (d)
-- 既存データには影響しません（列を追加するだけです）。

ALTER TABLE progress_records ADD COLUMN bankResidenceCheck TEXT;
ALTER TABLE progress_records ADD COLUMN bankCashType TEXT;
ALTER TABLE progress_records ADD COLUMN bankSettlementDate TEXT;
ALTER TABLE progress_records ADD COLUMN bankSettlementTime TEXT;
ALTER TABLE progress_records ADD COLUMN bankSettlementLocation TEXT;
ALTER TABLE progress_records ADD COLUMN bankDocsHandover TEXT;
ALTER TABLE progress_records ADD COLUMN bankScrivenerCallTime1 TEXT;
ALTER TABLE progress_records ADD COLUMN bankScrivenerCallDate TEXT;
ALTER TABLE progress_records ADD COLUMN bankScrivenerCallTime2 TEXT;
ALTER TABLE progress_records ADD COLUMN bankLoanSettlementDoc TEXT;
ALTER TABLE progress_records ADD COLUMN bankFireInsuranceCreate TEXT;
ALTER TABLE progress_records ADD COLUMN bankFireInsuranceStore TEXT;
ALTER TABLE progress_records ADD COLUMN bankFireInsuranceBooking TEXT;
ALTER TABLE progress_records ADD COLUMN bankValuationCert TEXT;
ALTER TABLE progress_records ADD COLUMN bankRequest2 TEXT;
