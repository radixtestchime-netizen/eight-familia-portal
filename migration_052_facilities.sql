-- 施設（会議室など）の予約
-- 本番では Worker が初めて使う時に ensureFacilitySchema() で同じ中身を自動で行う（既にあれば何もしない）。
CREATE TABLE IF NOT EXISTS facilities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sortOrder INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT
);
ALTER TABLE portal_events ADD COLUMN facilityIdsJson TEXT;
