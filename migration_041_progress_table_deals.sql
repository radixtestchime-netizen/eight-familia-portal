-- 「進捗管理表」（レガシーのExcel進捗管理表を再現した新しい独立画面）用のテーブル。
-- 既存の properties / properties2 / deals2 / progress_records には一切触れない、
-- 完全に独立した新規テーブル・新規画面。
-- 実行方法: npm run db:migrate:progresstable
--
-- 備考：当初は約140項目すべてを実列として持たせていたが、D1（SQLite）の
-- 1テーブルあたりの列数上限に抵触して失敗した（SQLITE_ERROR: too many columns）。
-- そのため、一覧・検索に使う基本項目だけを実列にし、物件情報・契約・審査…
-- 金融機関別対応などグループ化された詳細項目はまとめて dataJson（TEXT列）に
-- JSON文字列として保存する方式に変更した。

CREATE TABLE IF NOT EXISTS progress_table_deals (
  id TEXT PRIMARY KEY,

  purchaseNo TEXT,
  propertyName TEXT,
  roomNumber TEXT,
  assignee TEXT,
  companion TEXT,
  site TEXT,
  settlementDate TEXT,
  contractorName TEXT,
  bankName TEXT,
  referrer TEXT,
  progressStatus TEXT,
  notes TEXT,

  -- 物件情報・契約・審査・日程調整・決済業務・司法書士①②・必要書類・
  -- 公的書類・金融機関別対応の各項目をまとめてJSON文字列として保存する列。
  dataJson TEXT,

  createdAt TEXT,
  updatedAt TEXT
);
