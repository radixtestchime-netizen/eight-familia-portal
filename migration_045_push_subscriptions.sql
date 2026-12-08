-- スマートフォン・PCのブラウザへのプッシュ通知の購読情報を保存するテーブル。
-- 1人が複数端末・複数ブラウザで購読できるよう、endpointごとに1行とする。
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  userAgent TEXT,
  createdAt TEXT
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_userId ON push_subscriptions(userId);
