-- 「よく使うリンク」に共有スプレッドシートを全員分追加する。
--
-- quickLinks が未設定（NULL）のユーザーは、コード側の DEFAULT_QUICK_LINKS
-- （public/index.html）に追加済みの内容がそのまま表示されるため対応不要。
-- 一方、すでに自分でリンクを編集して quickLinks が保存されているユーザーには
-- コード側の変更が反映されないため、このマイグレーションで既存のJSON配列へ
-- 追記する（すでに同じURLが含まれている場合は対象外とし、重複追加を防ぐ）。
--
-- 実行方法: npm run db:migrate:quicklinksheet

UPDATE users
SET quickLinks = json_insert(
  quickLinks,
  '$[#]',
  json('{"title":"共有スプレッドシート","url":"https://docs.google.com/spreadsheets/d/1rVXy7C81uISDVbhQmXnCWFkq1eTBdqI64CQ07hhm5IE/edit?gid=976885133#gid=976885133"}')
)
WHERE quickLinks IS NOT NULL
  AND json_valid(quickLinks)
  AND json_type(quickLinks) = 'array'
  AND quickLinks NOT LIKE '%1rVXy7C81uISDVbhQmXnCWFkq1eTBdqI64CQ07hhm5IE%';
