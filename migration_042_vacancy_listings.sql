-- 「賃貸空室管理表」（賃貸募集中の部屋を一覧管理する新しい独立画面）用のテーブル。
-- 既存のどのテーブルにも一切触れない、完全に独立した新規テーブル・新規画面。
-- 実行方法: npm run db:migrate:vacancies

CREATE TABLE IF NOT EXISTS vacancy_listings (
  id TEXT PRIMARY KEY,

  propertyName TEXT,
  applicationStatus TEXT,
  moveOutDate TEXT,
  moveInAvailableDate TEXT,
  floorPlanAssetId TEXT,
  keyBoxLocation TEXT,
  keyBoxNumber TEXT,
  campaignInfo TEXT,
  notes TEXT,

  createdAt TEXT,
  updatedAt TEXT
);
