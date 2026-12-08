-- 進捗表 拡張マイグレーション パート6 (f)
-- 既存データには影響しません（列を追加するだけです）。

ALTER TABLE progress_records ADD COLUMN bankResidentTaxPrevYearPayment TEXT;
ALTER TABLE progress_records ADD COLUMN bankAddressHistory TEXT;
ALTER TABLE progress_records ADD COLUMN bankTaxPayment TEXT;
ALTER TABLE progress_records ADD COLUMN bankSbjRiskConfirmation TEXT;
ALTER TABLE progress_records ADD COLUMN bankSbjWorkHistory TEXT;
ALTER TABLE progress_records ADD COLUMN bankSbjRepaymentCheck TEXT;
ALTER TABLE progress_records ADD COLUMN bankSbjPreSettlement TEXT;
ALTER TABLE progress_records ADD COLUMN bankSbjFireUpload TEXT;
ALTER TABLE progress_records ADD COLUMN bankRExpenseDetail TEXT;
ALTER TABLE progress_records ADD COLUMN bankRResidenceCheck TEXT;
ALTER TABLE progress_records ADD COLUMN bankUiFireInsurance TEXT;
