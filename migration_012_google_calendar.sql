-- Googleカレンダー連携（OAuth 2.0）用の列を追加する。
-- パスワードは保存しない。保存するのはGoogleから発行されるアクセストークン・
-- リフレッシュトークンのみで、ユーザー自身がいつでも「連携を解除」で削除できる。
-- 実行方法: npm run db:migrate:googlecal

ALTER TABLE users ADD COLUMN googleAccessToken TEXT;
ALTER TABLE users ADD COLUMN googleRefreshToken TEXT;
ALTER TABLE users ADD COLUMN googleTokenExpiry INTEGER;
ALTER TABLE users ADD COLUMN googleEmail TEXT;
ALTER TABLE users ADD COLUMN googleConnectedAt TEXT;
