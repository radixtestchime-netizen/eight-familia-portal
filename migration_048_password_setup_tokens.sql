-- 初回パスワード設定／管理者によるリセット後の再設定を、ログインなしで
-- 誰でも（ユーザーIDさえ分かれば）実行できてしまっていた不具合の修正用。
-- 「ユーザー一覧から選んでパスワードを設定するだけでログインできる」方式をやめ、
-- 管理者が発行した使い捨てトークン（一定時間で失効）がないと設定できないようにする。
-- トークンそのものではなく、そのSHA-256ハッシュだけを保存する（DBの中身が
-- 漏れても、トークンを直接使われることがないようにするため）。
ALTER TABLE users ADD COLUMN passwordSetupTokenHash TEXT;
ALTER TABLE users ADD COLUMN passwordSetupTokenExpiresAt TEXT;
