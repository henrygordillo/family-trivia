-- Lets question_flags record what the fact check throws out, apart from what the
-- host flags. Only widens the allowed list; existing rows are untouched.
alter table public.question_flags drop constraint if exists question_flags_reason_check;
alter table public.question_flags add constraint question_flags_reason_check
  check (reason in ('wrong_answer','ambiguous','unclear','repeat','other','auto_check'));
