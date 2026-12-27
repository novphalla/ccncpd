alter table public.lesson_comments
    add column if not exists attachment_key text,
    add column if not exists attachment_name text,
    add column if not exists attachment_type text,
    add column if not exists attachment_size integer;

alter table public.lesson_comments
    drop constraint if exists lesson_comments_body_length;

alter table public.lesson_comments
    add constraint lesson_comments_body_length check (
        status = 'deleted'
        or attachment_key is not null
        or char_length(btrim(body)) between 1 and 2000
    );

alter table public.private_conversations
    add column if not exists pinned_message_id uuid references public.private_messages(id) on delete set null;
