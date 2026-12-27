-- Support Admin-created Group Chats & Announcement Channels inside Private Chat

alter table public.private_conversations
    add column if not exists conversation_type text not null default 'direct',
    add column if not exists group_name text,
    add column if not exists group_description text,
    add column if not exists announcement_only boolean not null default false,
    add column if not exists course_id uuid references public.courses(id) on delete set null,
    add column if not exists created_by uuid references public.users(id) on delete set null;

alter table public.private_conversations
    alter column participant_one drop not null,
    alter column participant_two drop not null;

alter table public.private_conversations
    drop constraint if exists private_conversations_distinct_participants,
    drop constraint if exists private_conversations_ordered_participants,
    drop constraint if exists private_conversations_type_participants_check,
    drop constraint if exists private_conversations_type_check;

alter table public.private_conversations
    add constraint private_conversations_type_check
    check (conversation_type in ('direct', 'group'));

alter table public.private_conversations
    add constraint private_conversations_type_participants_check
    check (
        (
            conversation_type = 'direct'
            and participant_one is not null
            and participant_two is not null
            and participant_one < participant_two
        )
        or (
            conversation_type = 'group'
            and participant_one is null
            and participant_two is null
            and group_name is not null
            and char_length(btrim(group_name)) between 1 and 120
            and (group_description is null or char_length(group_description) <= 500)
        )
    );

create index if not exists private_conversations_type_recent_idx
    on public.private_conversations (conversation_type, last_message_at desc);

create index if not exists private_conversations_course_idx
    on public.private_conversations (course_id)
    where course_id is not null;

create table if not exists public.private_group_members (
    conversation_id uuid not null references public.private_conversations(id) on delete cascade,
    user_id uuid not null references public.users(id) on delete cascade,
    role text not null default 'member' check (role in ('admin', 'member')),
    joined_at timestamptz not null default now(),
    last_read_at timestamptz not null default now(),
    primary key (conversation_id, user_id)
);

create index if not exists private_group_members_user_idx
    on public.private_group_members (user_id, conversation_id);

create index if not exists private_group_members_role_idx
    on public.private_group_members (conversation_id, role);

alter table public.private_group_members enable row level security;
revoke all on table public.private_group_members from anon, authenticated;
grant all on table public.private_group_members to service_role;

comment on table public.private_group_members is 'Membership and per-member read cursor for admin-created group chats.';
