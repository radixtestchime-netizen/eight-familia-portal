-- ユーザー認証の実装（初回ログイン時にパスワードを設定する方式へ変更）と、
-- デモ用ユーザーの整理を行う。
-- 実行方法: npm run db:migrate:userauth

-- 1) パスワード認証用の列を追加（ハッシュ化して保存。平文は保存しない）
ALTER TABLE users ADD COLUMN passwordHash TEXT;
ALTER TABLE users ADD COLUMN passwordSalt TEXT;

-- 2) 今回登録した14名以外のデモユーザーを削除する（山田太郎(u1)は残す）
DELETE FROM users WHERE id IN ('u2', 'u3', 'u4', 'u5');

-- 3) 山田太郎を管理者アカウントにする
UPDATE users SET role = '管理者' WHERE id = 'u1';
