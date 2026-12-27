-- 1. System Broadcast Notifications + Per-User Read Tracking
alter table public.notifications
    add column if not exists type text not null default 'info',
    add column if not exists course_id uuid references public.courses(id) on delete set null,
    add column if not exists created_by uuid references public.users(id) on delete set null;

alter table public.notifications
    drop constraint if exists notifications_type_check;

alter table public.notifications
    add constraint notifications_type_check
    check (type in ('info', 'warning', 'success'));

create index if not exists notifications_created_at_idx
    on public.notifications (created_at desc);

create table if not exists public.notification_reads (
    notification_id uuid not null references public.notifications(id) on delete cascade,
    user_id uuid not null references public.users(id) on delete cascade,
    read_at timestamptz not null default now(),
    primary key (notification_id, user_id)
);

create index if not exists notification_reads_user_idx
    on public.notification_reads (user_id, notification_id);

alter table public.notification_reads enable row level security;
revoke all on table public.notification_reads from anon, authenticated;
grant all on table public.notification_reads to service_role;

-- 2. Auto-Sync Course Enrollments into Course-linked Group Chats
create or replace function public.sync_enrollment_to_group_chat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if new.status in ('registered', 'approved', 'completed') then
        insert into public.private_group_members (conversation_id, user_id, role)
        select c.id, new.user_id, 'member'
          from public.private_conversations c
         where c.conversation_type = 'group'
           and c.course_id = new.course_id
        on conflict (conversation_id, user_id) do nothing;
    end if;
    return new;
end;
$$;

drop trigger if exists course_enrollments_sync_group_chat on public.course_enrollments;
create trigger course_enrollments_sync_group_chat
    after insert or update of status on public.course_enrollments
    for each row execute function public.sync_enrollment_to_group_chat();

create or replace function public.sync_group_course_on_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if new.conversation_type = 'group' and new.course_id is not null then
        insert into public.private_group_members (conversation_id, user_id, role)
        select new.id, e.user_id, 'member'
          from public.course_enrollments e
         where e.course_id = new.course_id
           and e.status in ('registered', 'approved', 'completed')
        on conflict (conversation_id, user_id) do nothing;
    end if;
    return new;
end;
$$;

drop trigger if exists private_conversations_sync_course_members on public.private_conversations;
create trigger private_conversations_sync_course_members
    after insert or update of course_id on public.private_conversations
    for each row execute function public.sync_group_course_on_link();
