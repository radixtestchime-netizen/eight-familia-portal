-- 日程アンケート機能（参加・不参加 ＋ 候補日の○△×投票）
CREATE TABLE polls (
  id TEXT PRIMARY KEY,
  creatorId TEXT NOT NULL,
  creatorName TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  askAttend INTEGER NOT NULL DEFAULT 1,
  askDates INTEGER NOT NULL DEFAULT 1,
  dueDate TEXT,
  partner TEXT NOT NULL DEFAULT '',
  replyTemplate TEXT NOT NULL DEFAULT '',
  closed INTEGER NOT NULL DEFAULT 0,
  fixedCandId TEXT,
  fixedEventId TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE TABLE poll_cands (
  id TEXT PRIMARY KEY,
  pollId TEXT NOT NULL,
  label TEXT NOT NULL,
  date TEXT,
  sort INTEGER NOT NULL
);

CREATE TABLE poll_members (
  pollId TEXT NOT NULL,
  userId TEXT NOT NULL,
  PRIMARY KEY (pollId, userId)
);

CREATE TABLE poll_answers (
  pollId TEXT NOT NULL,
  userId TEXT NOT NULL,
  attend TEXT,
  dates TEXT NOT NULL DEFAULT '{}',
  comment TEXT NOT NULL DEFAULT '',
  updatedAt TEXT NOT NULL,
  PRIMARY KEY (pollId, userId)
);

CREATE INDEX poll_cands_poll ON poll_cands(pollId, sort);
CREATE INDEX poll_members_user ON poll_members(userId);
CREATE INDEX poll_members_poll ON poll_members(pollId);
CREATE INDEX poll_answers_poll ON poll_answers(pollId);
