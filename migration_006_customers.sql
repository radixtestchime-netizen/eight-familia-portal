-- 顧客マスタ（customers）を新規作成する。
-- 既存の properties / properties2 などとは独立した新規テーブル。
-- 所有物件の借入情報（propertyLoans）・その他借入情報（otherLoans）は
-- お客様によって件数が異なるため、それぞれJSON配列文字列として1列に保存する。
-- 実行方法: npm run db:migrate:customers

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  customerNo TEXT,
  name TEXT,
  inflowSource TEXT,
  assignee TEXT,
  kana TEXT,
  gender TEXT,
  birthDate TEXT,
  age TEXT,
  phone TEXT,
  email TEXT,
  familyStructure TEXT,
  postalCode TEXT,
  address TEXT,
  housingType TEXT,
  rentOrLoan TEXT,
  employer TEXT,
  employerAddress TEXT,
  employmentDate TEXT,
  yearsOfService TEXT,
  annualIncome TEXT,
  documentMailingAddress TEXT,
  propertyLoans TEXT,
  otherLoans TEXT,
  createdAt TEXT,
  updatedAt TEXT
);
