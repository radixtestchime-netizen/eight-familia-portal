-- 承認依頼メール通知用：ユーザーごとの「通知用メールアドレス（社内メール）」を
-- 新しい列として追加する。既存の email 列（ログイン識別用のGmailアドレス）には
-- 一切触れない、完全に別の列。
-- 実行方法: npm run db:migrate:notifyemail
--
-- 値は、共有いただいた社内アドレス一覧の画像（名前・よみ・E-mail・URL・連絡先の表）
-- をもとに、氏名が一致したユーザーのみ設定している。以下は対象外とした：
--   ・新崎涼平／山口千晶／増山希／皆川雅俊：システム上にユーザー登録が見当たらない
--   ・芦田蘭花：画像では ashida@8familiar.com だが、システム上は「久保 蘭花」という
--     別名のユーザーが１件あるのみ（メールアドレス未設定）で、同一人物か判断できない
--     ため、今回は設定を見送った（ご確認のうえ、必要であれば管理者メニューの
--     ユーザー欄から手動で設定してください）。

ALTER TABLE users ADD COLUMN notifyEmail TEXT;

UPDATE users SET notifyEmail = 'aoki@8familiar.com' WHERE id = 'd58b1c7f8cf9c45237b8a3e7f41504fa'; -- 青木 啓弘
UPDATE users SET notifyEmail = 'kubo@8familiar.com' WHERE id = 'fb8dccce15508c907162964841c4ae53'; -- 久保 俊
UPDATE users SET notifyEmail = 'kashiwaya@8familiar.com' WHERE id = 'ed9d19e958f17aee2036cb1fef6c5b62'; -- 柏谷 寧香
UPDATE users SET notifyEmail = 'matsuda@8familiar.com' WHERE id = '123e47e4e98cdeede8700be3b87ed706'; -- 松田 光敏
UPDATE users SET notifyEmail = 'shimada@8familiar.com' WHERE id = '997b99993865326eb483f6d2ba1dc570'; -- 嶋田 大吾
UPDATE users SET notifyEmail = 'fukuda@8familiar.com' WHERE id = '0fe2db7ab8d43f6afe42070dec54278b'; -- 福田 明典
UPDATE users SET notifyEmail = 'misawa@8familiar.com' WHERE id = 'ad265cf71d7df5235f086291cdc9d82c'; -- 三澤 龍
UPDATE users SET notifyEmail = 'tsushima@8familiar.com' WHERE id = '9e54841abac1475306ffa1ad9efdd5fc'; -- 對馬 ちなみ
UPDATE users SET notifyEmail = 'suzuki@8familiar.com' WHERE id = '8e4e79cf73006dc7479b80e55a94e6de'; -- 鈴木 渚
UPDATE users SET notifyEmail = 'sawada@8familiar.com' WHERE id = 'dac0cce79dc6737da69af9ba35e40bb3'; -- 澤田 典子
UPDATE users SET notifyEmail = 'kubota@8familiar.com' WHERE id = 'e8def22ce715dec4fa6844daed6ca201'; -- 久保田 健太
UPDATE users SET notifyEmail = 'konno@8familiar.com' WHERE id = '72e306f28d5aedc72285184f5abe1d57'; -- 今野 望
UPDATE users SET notifyEmail = 'nakamura@8familiar.com' WHERE id = '20ca9593844a2d822c56f7f8d730a085'; -- 中村 蓮
UPDATE users SET notifyEmail = 'komuro@8familiar.com' WHERE id = '85c31665093568c3454d49648925f10d'; -- 小室 明奈
UPDATE users SET notifyEmail = 'ashida.a@8familiar.com' WHERE id = 'cf533a7efa36dfe0e1ea5feca724599c'; -- 芦田 愛恋
UPDATE users SET notifyEmail = 'uchida@8familiar.com' WHERE id = '61d91a22df62a7b3f102ed9c8c06a54b'; -- 内田 奈緒美
UPDATE users SET notifyEmail = 'watanabe.s@fami-life.com' WHERE id = 'de57043b77a4243911943f1509235dfe'; -- 渡邉 爽介
UPDATE users SET notifyEmail = 'ookubo@fami-life.com' WHERE id = '72f4a3127cde19cf4d5ee2f06faa4fed'; -- 大久保 星夏
