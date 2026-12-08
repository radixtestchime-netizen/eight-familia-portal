-- ポータル内限定の予定（1つの予定に複数人が参加できる）を保存するテーブル。
-- 実際のGoogleカレンダーには同期しない（連携済みの全員に新しいスコープの
-- 再同意を求める必要が出てしまうのを避けるため、あくまでポータル内のみの予定とする）。
-- 実行方法: npm run db:migrate:portalevents

CREATE TABLE IF NOT EXISTS portal_events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  eventDate TEXT NOT NULL,
  startTime TEXT,
  endTime TEXT,
  allDay INTEGER NOT NULL DEFAULT 0,
  location TEXT,
  memo TEXT,
  creatorId TEXT NOT NULL,
  creatorName TEXT,
  participantsJson TEXT NOT NULL DEFAULT '[]',
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_portal_events_date ON portal_events(eventDate);
