-- 進捗表：金融機関別対応の残り項目用テーブル（D1の1テーブル100列制限のため分割）
-- 実行方法: npm run db:migrate:progress3
-- progress_records とは id で1対1に対応する。既存データには影響しません。

CREATE TABLE IF NOT EXISTS progress_bank_ext (
  id TEXT PRIMARY KEY,

  bankLoanChange2 TEXT,
  bankInvoiceCheck2 TEXT,
  bankCustomerCollection2 TEXT,
  bankShipping2 TEXT,
  bankQualification TEXT,
  bankPayslip TEXT,
  bankOwnedPropertyRepaymentSchedule TEXT,
  bankOwnedPropertyCertificate TEXT,
  bankOwnedPropertyLease TEXT,
  bankAccount TEXT,
  bankAccountOpeningStatus TEXT,
  bankGroupCreditInsurance TEXT,
  bankHealthCheckup TEXT,
  bankTaxTwoYearsAgoPayment TEXT,
  bankResidentTaxRecentPayment TEXT,
  bankResidentTaxPrevYearPayment TEXT,
  bankAddressHistory TEXT,
  bankTaxPayment TEXT,
  bankSbjRiskConfirmation TEXT,
  bankSbjWorkHistory TEXT,
  bankSbjRepaymentCheck TEXT,
  bankSbjPreSettlement TEXT,
  bankSbjFireUpload TEXT,
  bankRExpenseDetail TEXT,
  bankRResidenceCheck TEXT,
  bankUiFireInsurance TEXT,

  updatedAt TEXT
);
