-- 従業員名簿エクセルの内容をもとに、ユーザー管理のメールアドレス欄（gmailアドレス）を
-- 一括反映する。対象は、名簿に記載があり、かつ現在メールアドレスが未設定（空欄）の
-- ユーザーのみ。既にメールアドレスが登録済みのユーザー（名簿の内容と一致確認済み）は
-- 対象外としている。
-- 実行方法: npm run db:fill:useremails

UPDATE users SET email = 'tsushima8familiar@gmail.com' WHERE id = '9e54841abac1475306ffa1ad9efdd5fc';
UPDATE users SET email = 'sawada8familiar@gmail.com' WHERE id = 'dac0cce79dc6737da69af9ba35e40bb3';
UPDATE users SET email = 'kubo8familiar@gmail.com' WHERE id = 'fb8dccce15508c907162964841c4ae53';
UPDATE users SET email = 'matsuda8familiar@gmail.com' WHERE id = '123e47e4e98cdeede8700be3b87ed706';
UPDATE users SET email = 'kashiwaya8familiar@gmail.com' WHERE id = 'ed9d19e958f17aee2036cb1fef6c5b62';
UPDATE users SET email = 'shimada8familiar@gmail.com' WHERE id = '997b99993865326eb483f6d2ba1dc570';
UPDATE users SET email = 'kubota8familiar@gmail.com' WHERE id = 'e8def22ce715dec4fa6844daed6ca201';
UPDATE users SET email = 'suzuki8familiar@gmail.com' WHERE id = '8e4e79cf73006dc7479b80e55a94e6de';
UPDATE users SET email = 'konno8familiar@gmail.com' WHERE id = '72e306f28d5aedc72285184f5abe1d57';
UPDATE users SET email = 'nakamura0918familiar@gmail.com' WHERE id = '20ca9593844a2d822c56f7f8d730a085';
UPDATE users SET email = 'komuro8familiar@gmail.com' WHERE id = '85c31665093568c3454d49648925f10d';
UPDATE users SET email = 'airen8familiar@gmail.com' WHERE id = 'cf533a7efa36dfe0e1ea5feca724599c';
UPDATE users SET email = 'watanabe.familife@gmail.com' WHERE id = 'de57043b77a4243911943f1509235dfe';
UPDATE users SET email = 'ookubo.familife@gmail.com' WHERE id = '72f4a3127cde19cf4d5ee2f06faa4fed';
