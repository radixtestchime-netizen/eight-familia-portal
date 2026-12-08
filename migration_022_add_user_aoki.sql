-- ユーザー追加：青木 啓弘（管理者）
-- 実行方法: npm run db:migrate:adduseraoki

INSERT INTO users (id, name, email, department, role) VALUES
  (lower(hex(randomblob(16))), '青木 啓弘', 'aokikeio88@gmail.com', '管理者', '管理者');
