-- 従業員データの追加（ファミライフ所属 2名）。
-- メールアドレス・カナ・役職は未提供のため未設定。
-- 実行方法: npm run db:migrate:employees2

INSERT INTO users (id, name, email, department, role, kana, title) VALUES
  (lower(hex(randomblob(16))), '渡邉 爽介', '', 'ファミライフ', '一般', '', ''),
  (lower(hex(randomblob(16))), '大久保 星夏', '', 'ファミライフ', '一般', '', '');
