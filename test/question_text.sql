-- Keeps the full question, not just the first 60 characters.
-- Safe to run more than once. Existing rows are left alone.
alter table public.questions add column if not exists question text;
