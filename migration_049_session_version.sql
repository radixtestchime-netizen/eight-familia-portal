-- セッションの失効管理用。パスワードがリセットされた（管理者によるリセット
-- リンク発行・本人によるパスワード再設定）タイミングで値を+1することで、
-- それ以前に発行された古いセッションCookieをすべて無効化できるようにする
-- （コードレビュー指摘7：ログアウト・パスワードリセット後も最長30日間、
-- 既存のCookieが有効なままだった問題への対応）。
-- 実行方法: npm run db:migrate:sessionversion 等、他のmigrationと同様。

ALTER TABLE users ADD COLUMN sessionVersion INTEGER NOT NULL DEFAULT 0;
