-- 「よく使うリンク」の「金融機関情報」を開くと表示される、金融機関ごとの
-- 融資条件比較表（手で編集できる）。内容はJSONとしてまるごと1件（id='default'）
-- で保存する（shared_quick_links と同じ考え方）。
-- 実行方法: npm run db:migrate:fininfo

CREATE TABLE IF NOT EXISTS financial_institutions (
  id TEXT PRIMARY KEY,
  dataJson TEXT,
  updatedBy TEXT,
  updatedAt TEXT
);
