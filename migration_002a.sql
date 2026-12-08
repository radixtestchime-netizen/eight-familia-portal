-- 進捗表 拡張マイグレーション パート1 (a)
-- 既存データには影響しません（列を追加するだけです）。

ALTER TABLE progress_records ADD COLUMN scheduleInterestRate TEXT;
ALTER TABLE progress_records ADD COLUMN schedulePersonalCredit TEXT;
ALTER TABLE progress_records ADD COLUMN scheduleJaccsTime TEXT;
ALTER TABLE progress_records ADD COLUMN scheduleMiscFeeType TEXT;
ALTER TABLE progress_records ADD COLUMN scheduleLoanChange1 TEXT;
ALTER TABLE progress_records ADD COLUMN scheduleApplication TEXT;
ALTER TABLE progress_records ADD COLUMN scheduleTaxRecent TEXT;
ALTER TABLE progress_records ADD COLUMN scheduleSavingsEvidence TEXT;
ALTER TABLE progress_records ADD COLUMN settlementYears TEXT;
ALTER TABLE progress_records ADD COLUMN settlementPersonalCreditRequestDate TEXT;
ALTER TABLE progress_records ADD COLUMN settlementBankIdentityCheck TEXT;
ALTER TABLE progress_records ADD COLUMN settlementRemainingBalance TEXT;
ALTER TABLE progress_records ADD COLUMN settlementInvoiceCheck1 TEXT;
ALTER TABLE progress_records ADD COLUMN settlementIdentity TEXT;
ALTER TABLE progress_records ADD COLUMN settlementTaxPrevYear TEXT;
