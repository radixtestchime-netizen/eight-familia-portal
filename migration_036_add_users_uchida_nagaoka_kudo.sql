-- ユーザー追加：内田 奈緒美／長岡 拓馬／宮東 瑞穂
-- ※パスワードは設定せず、初回ログイン時に本人が設定する方式のまま登録する。
-- ※内田さんは部署・役職・フリガナの記載が無かったため未設定。
-- ※長岡さんはメールアドレスの記載が無かったため未設定。
-- ※宮東さんは氏名を名簿どおり「宮東 瑞穂」として登録（フリガナ「クドウ ミズホ」・
--   メールは名簿の個人アドレスのまま。氏名との不一致はユーザー確認済み）。
-- 実行方法: npm run db:migrate:addusersuchidanagaokakudo

INSERT INTO users (id, name, email, department, role, kana, title) VALUES
  (lower(hex(randomblob(16))), '内田 奈緒美', 'uchida8familiar@gmail.com', '', '一般', '', ''),
  (lower(hex(randomblob(16))), '長岡 拓馬', '', '保険事業部', '一般', 'ナガオカ タクマ', '一般'),
  (lower(hex(randomblob(16))), '宮東 瑞穂', 'kudo.familife@gmail.com', '保険事業部', '一般', 'クドウ ミズホ', '一般');
