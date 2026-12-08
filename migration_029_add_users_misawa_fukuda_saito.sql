-- ユーザー追加：三澤 龍／福田 明典／齊藤 彩沙
-- ※このポータルのusersテーブルには「従業員No」「雇用形態」「入社日」を保存する列が
--   無いため、ログイン・表示に使う氏名・フリガナ・部署・役職・メールアドレスのみを登録する。
-- 実行方法: npm run db:migrate:addusersmisawafukudasaito

INSERT INTO users (id, name, email, department, role, title, kana) VALUES
  (lower(hex(randomblob(16))), '三澤 龍', 'misawa8familiar@gmail.com', '業務部流通課', '一般', '主任', 'ミヨカワ リョウ'),
  (lower(hex(randomblob(16))), '福田 明典', 'fukuda8familiar@gmail.com', '業務部契約管理課', '一般', '係長', 'フクダ アキノリ'),
  (lower(hex(randomblob(16))), '齊藤 彩沙', 'saito.familife@gmail.com', '保険事業部', '一般', '一般', 'サイトウ アヤサ');
