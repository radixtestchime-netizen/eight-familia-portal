-- 予定作成時の「参加者」欄にある「全社／営業部／業務部／ファミライフ／スケジュール」
-- といった一括選択ボタンに加え、ユーザーが自由に名前とメンバーを決めて追加できる
-- 独自のグループタブ（例：「第二営業課」など）を保存するためのテーブル。
-- shared_quick_links 等と同じ考え方で、全員が同じ内容を見る共通1件のマスタ
-- （id='default'）として配列をまるごとJSONで保存する。閲覧・追加・削除は全員可能
-- （通勤届の経路設定などと違い、承認フローに関わらない単なる入力補助のため）。
CREATE TABLE IF NOT EXISTS participant_groups (
  id TEXT PRIMARY KEY,
  groupsJson TEXT,
  updatedBy TEXT,
  updatedAt TEXT
);
