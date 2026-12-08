-- エイトファミリア社内ポータル - D1データベース スキーマ
-- 初回セットアップ時に一度だけ実行してください。

CREATE TABLE IF NOT EXISTS properties (
  id TEXT PRIMARY KEY,
  status TEXT,
  endSettlementDate TEXT,
  bank TEXT,
  propertyName TEXT,
  sourceSite TEXT,
  sourceSiteDate TEXT,
  price INTEGER,
  saleStartDate TEXT,
  cancellationDate TEXT,
  customerName TEXT,
  assignee TEXT,
  registrationStatus TEXT,
  salesActivity TEXT,
  management TEXT,
  notes TEXT,
  myosokuAssetId TEXT,
  createdAt TEXT,
  updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT,
  email TEXT,
  department TEXT,
  role TEXT
);

INSERT OR IGNORE INTO users (id, name, email, department, role) VALUES
  ('u1', '山田 太郎', 'yamada@8familia.co.jp', '営業部', '一般'),
  ('u2', '佐藤 花子', 'sato@8familia.co.jp', '業務部流通課', '一般'),
  ('u3', '鈴木 一郎', 'suzuki@8familia.co.jp', '財務経理部', '一般'),
  ('u4', '高橋 陽子', 'takahashi@8familia.co.jp', 'ファミライフ', '一般'),
  ('u5', '田中 健', 'tanaka@8familia.co.jp', '管理者', '管理者');
