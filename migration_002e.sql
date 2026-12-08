-- 進捗表 拡張マイグレーション パート5 (e)
-- 既存データには影響しません（列を追加するだけです）。

ALTER TABLE progress_records ADD COLUMN bankLoanChange2 TEXT;
ALTER TABLE progress_records ADD COLUMN bankInvoiceCheck2 TEXT;
ALTER TABLE progress_records ADD COLUMN bankCustomerCollection2 TEXT;
ALTER TABLE progress_records ADD COLUMN bankShipping2 TEXT;
ALTER TABLE progress_records ADD COLUMN bankQualification TEXT;
ALTER TABLE progress_records ADD COLUMN bankPayslip TEXT;
ALTER TABLE progress_records ADD COLUMN bankOwnedPropertyRepaymentSchedule TEXT;
ALTER TABLE progress_records ADD COLUMN bankOwnedPropertyCertificate TEXT;
ALTER TABLE progress_records ADD COLUMN bankOwnedPropertyLease TEXT;
ALTER TABLE progress_records ADD COLUMN bankAccount TEXT;
ALTER TABLE progress_records ADD COLUMN bankAccountOpeningStatus TEXT;
ALTER TABLE progress_records ADD COLUMN bankGroupCreditInsurance TEXT;
ALTER TABLE progress_records ADD COLUMN bankHealthCheckup TEXT;
ALTER TABLE progress_records ADD COLUMN bankTaxTwoYearsAgoPayment TEXT;
ALTER TABLE progress_records ADD COLUMN bankResidentTaxRecentPayment TEXT;
