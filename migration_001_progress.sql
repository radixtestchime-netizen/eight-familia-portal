-- 進捗表（契約・審査の進捗管理）追加用マイグレーション
-- 実行方法: npm run db:migrate:progress
-- 既存のテーブルには影響しません（新しいテーブルを1つ追加するだけです）。

CREATE TABLE IF NOT EXISTS progress_records (
  id TEXT PRIMARY KEY,
  propertyId TEXT,

  -- 基本情報
  progressStatus TEXT,
  settlementDate TEXT,
  purchaseNo TEXT,
  roomNumber TEXT,
  companion TEXT,
  site TEXT,
  notes TEXT,

  -- 契約
  contractReferrer TEXT,
  contractInterestRate TEXT,
  contractJaccsPhone TEXT,
  contractMiscFeeType TEXT,
  contractOffice1 TEXT,
  contractCredit TEXT,
  contractSealCert TEXT,
  contractVideoWatched TEXT,

  -- 審査
  screeningEcpj TEXT,
  screeningYears TEXT,
  screeningJaccsDate TEXT,
  screeningEstimatedDate TEXT,
  screeningRequest1 TEXT,
  screeningRepaymentSheet TEXT,
  screeningResidenceCert TEXT,
  screeningPaymentConfirm TEXT,

  createdAt TEXT,
  updatedAt TEXT
);
