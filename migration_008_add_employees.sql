-- 従業員データの追加。
-- 1) users テーブルに「カナ」「役職」列を追加
-- 2) 依頼のあった14名を登録（メールアドレスは未設定）
-- 実行方法: npm run db:migrate:employees

ALTER TABLE users ADD COLUMN kana TEXT;
ALTER TABLE users ADD COLUMN title TEXT;

INSERT INTO users (id, name, email, department, role, kana, title) VALUES
  (lower(hex(randomblob(16))), '對馬 ちなみ', '', '営業部', '一般', 'ツシマ チナミ', '主任'),
  (lower(hex(randomblob(16))), '増山 希', '', '業務部人事総務課', '一般', 'マスヤマ ノゾミ', '主任'),
  (lower(hex(randomblob(16))), '久保 蘭花', '', '業務部契約管理課', '一般', 'クボ ランカ', '一般'),
  (lower(hex(randomblob(16))), '澤田 典子', '', '業務部流通課', '一般', 'サワダ ノリコ', '一般'),
  (lower(hex(randomblob(16))), '久保 俊', '', '営業部', '一般', 'クボ シュン', '部長'),
  (lower(hex(randomblob(16))), '松田 光敏', '', '財務経理部', '一般', 'マツダ ミツトシ', '課長'),
  (lower(hex(randomblob(16))), '柏谷 寧香', '', '業務部', '一般', 'カシワヤ ヤスカ', '部長'),
  (lower(hex(randomblob(16))), '嶋田 大吾', '', '業務部賃貸管理課', '一般', 'シマダ ダイゴ', '課長'),
  (lower(hex(randomblob(16))), '久保田 健太', '', '営業部', '一般', 'クボタ ケンタ', '一般'),
  (lower(hex(randomblob(16))), '鈴木 渚', '', '業務部契約管理課', '一般', 'スズキ ナギサ', '主任'),
  (lower(hex(randomblob(16))), '今野 望', '', '業務部', '一般', 'コンノ ノゾム', '一般'),
  (lower(hex(randomblob(16))), '中村 蓮', '', '営業部', '一般', 'ナカムラ レン', '一般'),
  (lower(hex(randomblob(16))), '小室 明奈', '', '営業部', '一般', 'コムロ アキナ', '一般'),
  (lower(hex(randomblob(16))), '芦田 愛恋', '', '営業部', '一般', 'アシダ アイレン', '一般');
