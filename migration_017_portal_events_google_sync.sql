-- ポータル内の予定（複数人参加OK）を、作成者本人の実際のGoogleカレンダーにも
-- 反映できるようにするための列を追加する。
-- Google側に作成されたイベントのIDを保存しておき、更新・削除のときにも
-- 同じGoogle側イベントを追跡できるようにする（未反映の場合はNULLのまま）。
-- 実行方法: npm run db:migrate:portaleventsgsync

ALTER TABLE portal_events ADD COLUMN googleEventId TEXT;
