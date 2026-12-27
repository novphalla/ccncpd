import { json as kitJson } from '@sveltejs/kit';
import { getRequestUserId, serviceClient } from '$lib/server/requestAuth';
import { sendPushToUser } from '$lib/server/pushNotifications';
import { deleteObject, hasStorage, putObject } from '$lib/server/storage';

const ADMIN_ROLES = new Set(['admin', 'owner']);
const REPORT_REASONS = new Set(['spam', 'harassment', 'inappropriate', 'privacy', 'other']);
const REACTION_EMOJIS = new Set(['👍', '❤️', '😂']);
const GROUP_ENROLLED_STATUSES = ['registered', 'approved', 'completed'];
const CONVERSATION_COLUMNS = 'id, conversation_type, group_name, group_description, announcement_only, course_id, created_by, participant_one, participant_two, realtime_topic, last_message_at, created_at, pinned_message_id';
const MESSAGE_COLUMNS = 'id, conversation_id, sender_id, body, reply_to_id, edited_at, deleted_at, attachment_key, attachment_name, attachment_type, attachment_size, delivered_at, read_at, created_at';
const PAGE_SIZE = 50;
const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024;
const MAX_GROUP_PUSH_RECIPIENTS = 100;
const ATTACHMENT_TYPES = new Map([
    ['image/jpeg', ['jpg', 'jpeg']],
    ['image/png', ['png']],
    ['image/webp', ['webp']],
    ['image/gif', ['gif']],
    ['application/pdf', ['pdf']],
    ['text/plain', ['txt']],
    ['application/msword', ['doc']],
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', ['docx']],
    ['application/vnd.ms-excel', ['xls']],
    ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ['xlsx']],
    ['application/vnd.ms-powerpoint', ['ppt']],
    ['application/vnd.openxmlformats-officedocument.presentationml.presentation', ['pptx']],
    ['audio/webm', ['webm']],
    ['audio/ogg', ['ogg', 'oga', 'opus']],
    ['audio/mp4', ['m4a', 'mp4']],
    ['audio/mpeg', ['mp3']],
    ['audio/wav', ['wav']],
    ['audio/aac', ['aac']]
]);

function json(body, init = {}) {
    return kitJson(body, {
        ...init,
        headers: { 'Cache-Control': 'private, no-store', ...(init.headers || {}) }
    });
}

function validUuid(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function cleanText(value, max = 2000) {
    return String(value || '').replace(/\r\n?/g, '\n').trim().slice(0, max);
}

function nameOfActor(user) {
    return user?.full_name || user?.name_latin || 'CCN-CPD member';
}

function isSiteAdmin(user) {
    return ADMIN_ROLES.has(user?.role);
}

function isGroupAdmin(conversation, groupMember, user) {
    return isSiteAdmin(user) || groupMember?.role === 'admin' || conversation?.created_by === user?.id;
}

async function bodyOf(request) {
    try {
        if ((request.headers.get('content-type') || '').includes('multipart/form-data')) {
            const form = await request.formData();
            return {
                action: form.get('action'),
                conversation_id: form.get('conversation_id'),
                body: form.get('body'),
                reply_to_id: form.get('reply_to_id'),
                file: form.get('file')
            };
        }
        return await request.json();
    } catch {
        return null;
    }
}

async function actor(event, supabase) {
    const id = await getRequestUserId(event);
    if (!validUuid(id)) return null;
    const { data, error } = await supabase
        .from('users')
        .select('id, full_name, name_latin, avatar_url, role')
        .eq('id', id)
        .maybeSingle();
    return error ? null : data;
}

function databaseError(error) {
    console.error('private-chat database error:', error);
    return json({ error: 'Unable to process private chat', code: error?.code }, { status: 500 });
}

async function accessibleConversation(supabase, conversationId, userId) {
    if (!validUuid(conversationId)) return { data: null, groupMember: null, error: null };
    const { data: conversation, error } = await supabase
        .from('private_conversations')
        .select(CONVERSATION_COLUMNS)
        .eq('id', conversationId)
        .maybeSingle();
    if (error || !conversation) return { data: null, groupMember: null, error };

    if (conversation.conversation_type === 'group') {
        const { data: groupMember, error: memberError } = await supabase
            .from('private_group_members')
            .select('conversation_id, user_id, role, joined_at, last_read_at')
            .eq('conversation_id', conversation.id)
            .eq('user_id', userId)
            .maybeSingle();
        if (memberError || !groupMember) return { data: null, groupMember: null, error: memberError };
        return { data: conversation, groupMember, error: null };
    }

    if (conversation.participant_one !== userId && conversation.participant_two !== userId) {
        return { data: null, groupMember: null, error: null };
    }
    return { data: conversation, groupMember: null, error: null };
}

function otherParticipant(conversation, userId) {
    return conversation.participant_one === userId ? conversation.participant_two : conversation.participant_one;
}

async function blockState(supabase, userId, otherUserId) {
    const { data, error } = await supabase
        .from('private_chat_blocks')
        .select('blocker_id, blocked_id')
        .or(`and(blocker_id.eq.${userId},blocked_id.eq.${otherUserId}),and(blocker_id.eq.${otherUserId},blocked_id.eq.${userId})`);
    if (error) return { error };
    return {
        blocked_by_me: (data || []).some(item => item.blocker_id === userId),
        blocked_by_member: (data || []).some(item => item.blocker_id === otherUserId)
    };
}

async function broadcastChat(supabase, realtimeTopic, event, payload = {}) {
    const channel = supabase.channel(`private-chat:${realtimeTopic}`, { config: { private: false } });
    try {
        await channel.httpSend(event, payload);
    } catch (error) {
        console.warn('Unable to broadcast private chat update:', error?.message || error);
    } finally {
        await supabase.removeChannel(channel).catch(() => {});
    }
}

async function touchPresence(supabase, userId) {
    const { error } = await supabase.from('private_chat_presence').upsert({
        user_id: userId,
        last_seen_at: new Date().toISOString()
    }, { onConflict: 'user_id' });
    if (error) console.warn('Unable to update chat presence:', error.message);
}

async function hydrateMessages(supabase, rows, currentUserId, includeSenders = false) {
    if (!rows?.length) return [];
    const ids = rows.map(row => row.id);
    const replyIds = [...new Set(rows.map(row => row.reply_to_id).filter(validUuid))];
    const [reactionsResult, repliesResult] = await Promise.all([
        supabase.from('private_message_reactions').select('message_id, user_id, emoji').in('message_id', ids),
        replyIds.length
            ? supabase.from('private_messages').select('id, sender_id, body, deleted_at, attachment_name').in('id', replyIds)
            : Promise.resolve({ data: [], error: null })
    ]);
    if (reactionsResult.error) throw reactionsResult.error;
    if (repliesResult.error) throw repliesResult.error;

    let userMap = new Map();
    if (includeSenders) {
        const senderIds = [...new Set([
            ...rows.map(row => row.sender_id),
            ...(repliesResult.data || []).map(reply => reply.sender_id)
        ].filter(validUuid))];
        if (senderIds.length) {
            const { data: senders, error: sendersError } = await supabase
                .from('users')
                .select('id, full_name, name_latin, avatar_url, role')
                .in('id', senderIds);
            if (sendersError) throw sendersError;
            userMap = new Map((senders || []).map(item => [item.id, item]));
        }
    }

    const replyMap = new Map((repliesResult.data || []).map(reply => [reply.id, {
        id: reply.id,
        sender_id: reply.sender_id,
        sender_name: includeSenders ? nameOfActor(userMap.get(reply.sender_id)) : undefined,
        body: reply.deleted_at ? '' : reply.body,
        attachment_name: reply.deleted_at ? null : reply.attachment_name,
        deleted: Boolean(reply.deleted_at)
    }]));
    const reactionMap = new Map();
    for (const reaction of reactionsResult.data || []) {
        if (!reactionMap.has(reaction.message_id)) reactionMap.set(reaction.message_id, new Map());
        const bucket = reactionMap.get(reaction.message_id);
        const value = bucket.get(reaction.emoji) || { emoji: reaction.emoji, count: 0, reacted_by_me: false };
        value.count += 1;
        if (reaction.user_id === currentUserId) value.reacted_by_me = true;
        bucket.set(reaction.emoji, value);
    }

    return rows.map(row => {
        const { attachment_key, ...message } = row;
        const deleted = Boolean(row.deleted_at);
        return {
            ...message,
            sender: includeSenders ? (userMap.get(row.sender_id) || null) : undefined,
            body: deleted ? '' : row.body,
            attachment_name: deleted ? null : row.attachment_name,
            attachment_type: deleted ? null : row.attachment_type,
            attachment_size: deleted ? null : row.attachment_size,
            attachment_url: !deleted && attachment_key ? `/api/private-chat/attachment?message_id=${row.id}` : null,
            reply_to: row.reply_to_id ? replyMap.get(row.reply_to_id) || null : null,
            reactions: [...(reactionMap.get(row.id)?.values() || [])]
        };
    });
}

async function fetchPinnedMessage(supabase, pinnedMessageId, userId, includeSenders = false) {
    if (!pinnedMessageId) return null;
    const { data } = await supabase
        .from('private_messages')
        .select(MESSAGE_COLUMNS)
        .eq('id', pinnedMessageId)
        .is('deleted_at', null)
        .maybeSingle();
    if (!data) return null;
    const hydrated = await hydrateMessages(supabase, [data], userId, includeSenders);
    return hydrated[0] || null;
}

async function conversationSettings(supabase, conversationId, userId) {
    const { data, error } = await supabase
        .from('private_conversation_settings')
        .select('muted, archived_at')
        .eq('conversation_id', conversationId)
        .eq('user_id', userId)
        .maybeSingle();
    return { data: data || { muted: false, archived_at: null }, error };
}

async function fetchGroupDetails(supabase, conversation) {
    const [membershipsResult, countResult, courseResult] = await Promise.all([
        supabase
            .from('private_group_members')
            .select('user_id, role, joined_at')
            .eq('conversation_id', conversation.id)
            .order('role', { ascending: true })
            .order('joined_at', { ascending: true })
            .limit(150),
        supabase
            .from('private_group_members')
            .select('user_id', { count: 'exact', head: true })
            .eq('conversation_id', conversation.id),
        conversation.course_id
            ? supabase.from('courses').select('id, title').eq('id', conversation.course_id).maybeSingle()
            : Promise.resolve({ data: null, error: null })
    ]);
    if (membershipsResult.error) throw membershipsResult.error;
    if (countResult.error) throw countResult.error;
    if (courseResult.error) throw courseResult.error;

    const userIds = (membershipsResult.data || []).map(item => item.user_id);
    const [usersResult, presenceResult] = userIds.length
        ? await Promise.all([
            supabase.from('users').select('id, full_name, name_latin, avatar_url, role').in('id', userIds),
            supabase.from('private_chat_presence').select('user_id, last_seen_at').in('user_id', userIds)
        ])
        : [{ data: [], error: null }, { data: [], error: null }];
    if (usersResult.error) throw usersResult.error;
    if (presenceResult.error) throw presenceResult.error;

    const userMap = new Map((usersResult.data || []).map(u => [u.id, u]));
    const presenceMap = new Map((presenceResult.data || []).map(p => [p.user_id, p.last_seen_at]));
    const members = (membershipsResult.data || []).map(item => {
        const user = userMap.get(item.user_id) || {};
        return {
            id: item.user_id,
            full_name: user.full_name || null,
            name_latin: user.name_latin || null,
            avatar_url: user.avatar_url || null,
            site_role: user.role || 'member',
            group_role: item.role,
            joined_at: item.joined_at,
            last_seen_at: presenceMap.get(item.user_id) || null
        };
    });

    return {
        members,
        member_count: countResult.count || members.length,
        course: courseResult.data || null
    };
}

async function enrollCourseUsersToGroup(supabase, conversationId, courseId) {
    if (!validUuid(courseId)) return 0;
    const { data: enrollments, error } = await supabase
        .from('course_enrollments')
        .select('user_id')
        .eq('course_id', courseId)
        .in('status', GROUP_ENROLLED_STATUSES);
    if (error) throw error;
    const ids = [...new Set((enrollments || []).map(item => item.user_id).filter(validUuid))];
    if (!ids.length) return 0;
    for (let i = 0; i < ids.length; i += 200) {
        const slice = ids.slice(i, i + 200).map(userId => ({
            conversation_id: conversationId,
            user_id: userId,
            role: 'member'
        }));
        const { error: upsertError } = await supabase
            .from('private_group_members')
            .upsert(slice, { onConflict: 'conversation_id,user_id', ignoreDuplicates: true });
        if (upsertError) throw upsertError;
    }
    return ids.length;
}

async function computeGroupUnreadCounts(supabase, groupMemberships, currentUserId) {
    const unreadMap = new Map();
    if (!groupMemberships.length) return unreadMap;

    let minReadAt = groupMemberships[0].last_read_at;
    const readCursorMap = new Map();
    for (const item of groupMemberships) {
        readCursorMap.set(item.conversation_id, item.last_read_at || '1970-01-01T00:00:00.000Z');
        if (item.last_read_at && item.last_read_at < minReadAt) minReadAt = item.last_read_at;
    }

    const groupIds = groupMemberships.map(item => item.conversation_id);
    const { data: recentGroupMessages, error } = await supabase
        .from('private_messages')
        .select('conversation_id, created_at')
        .in('conversation_id', groupIds)
        .neq('sender_id', currentUserId)
        .is('deleted_at', null)
        .gt('created_at', minReadAt || '1970-01-01T00:00:00.000Z')
        .limit(2000);
    if (error) throw error;

    for (const msg of recentGroupMessages || []) {
        const cursor = readCursorMap.get(msg.conversation_id);
        if (!cursor || msg.created_at > cursor) {
            unreadMap.set(msg.conversation_id, (unreadMap.get(msg.conversation_id) || 0) + 1);
        }
    }
    return unreadMap;
}

export async function GET(event) {
    try {
        const supabase = serviceClient(event.platform);
        if (!supabase) return json({ error: 'Chat service is unavailable' }, { status: 503 });
        const current = await actor(event, supabase);
        if (!current) return json({ error: 'Unauthorized' }, { status: 401 });
        await touchPresence(supabase, current.id);

        if (event.url.searchParams.get('admin_courses') === '1') {
            if (!isSiteAdmin(current)) return json({ error: 'Forbidden' }, { status: 403 });
            const { data: courses, error: coursesError } = await supabase
                .from('courses')
                .select('id, title')
                .order('created_at', { ascending: false })
                .limit(100);
            if (coursesError) return databaseError(coursesError);
            return json({ courses: courses || [] });
        }

        if (event.url.searchParams.get('instructors') === '1') {
            const [staffResult, blocksResult] = await Promise.all([
                supabase.from('users').select('id, full_name, name_latin, avatar_url, role').neq('id', current.id)
                    .in('role', ['admin', 'owner', 'instructor']).order('full_name', { ascending: true }).limit(20),
                supabase.from('private_chat_blocks').select('blocker_id, blocked_id')
                    .or(`blocker_id.eq.${current.id},blocked_id.eq.${current.id}`)
            ]);
            if (staffResult.error || blocksResult.error) return databaseError(staffResult.error || blocksResult.error);
            const blockedIds = new Set((blocksResult.data || []).map(item => item.blocker_id === current.id ? item.blocked_id : item.blocker_id));
            const instructors = (staffResult.data || []).filter(member => !blockedIds.has(member.id));
            const staffIds = instructors.map(member => member.id);
            const presenceResult = staffIds.length
                ? await supabase.from('private_chat_presence').select('user_id, last_seen_at').in('user_id', staffIds)
                : { data: [], error: null };
            if (presenceResult.error) return databaseError(presenceResult.error);
            const presenceMap = new Map((presenceResult.data || []).map(item => [item.user_id, item.last_seen_at]));
            return json({
                instructors: instructors.map(member => ({ ...member, last_seen_at: presenceMap.get(member.id) || null }))
            });
        }

        const search = cleanText(event.url.searchParams.get('search'), 60);
        if (search) {
            if (search.length < 2) return json({ members: [] });
            const safeSearch = search.replace(/[,%()"'\\]/g, ' ').replace(/\s+/g, ' ').trim();
            const [membersResult, blocksResult] = await Promise.all([
                supabase.from('users').select('id, full_name, name_latin, avatar_url, role').neq('id', current.id)
                    .or(`full_name.ilike.%${safeSearch}%,name_latin.ilike.%${safeSearch}%`).limit(50),
                supabase.from('private_chat_blocks').select('blocker_id, blocked_id')
                    .or(`blocker_id.eq.${current.id},blocked_id.eq.${current.id}`)
            ]);
            if (membersResult.error || blocksResult.error) return databaseError(membersResult.error || blocksResult.error);
            const blockedIds = new Set((blocksResult.data || []).map(item => item.blocker_id === current.id ? item.blocked_id : item.blocker_id));
            return json({ members: (membersResult.data || []).filter(member => !blockedIds.has(member.id)).slice(0, 20) });
        }

        const conversationId = event.url.searchParams.get('conversation_id');
        if (conversationId) {
            const { data: conversation, groupMember, error } = await accessibleConversation(supabase, conversationId, current.id);
            if (error) return databaseError(error);
            if (!conversation) return json({ error: 'Conversation not found' }, { status: 404 });
            const isGroup = conversation.conversation_type === 'group';

            if (event.url.searchParams.get('media') === '1') {
                const { data: mediaRows, error: mediaError } = await supabase
                    .from('private_messages')
                    .select(MESSAGE_COLUMNS)
                    .eq('conversation_id', conversation.id)
                    .is('deleted_at', null)
                    .not('attachment_key', 'is', null)
                    .order('created_at', { ascending: false })
                    .limit(100);
                if (mediaError) return databaseError(mediaError);
                const media = await hydrateMessages(supabase, mediaRows || [], current.id, isGroup);
                return json({ media });
            }

            const inChatQuery = cleanText(event.url.searchParams.get('q'), 80);
            if (inChatQuery) {
                const safeQ = inChatQuery.replace(/[,%()"'\\]/g, ' ').replace(/\s+/g, ' ').trim();
                if (safeQ.length < 2) return json({ messages: [], query: inChatQuery });
                const { data: foundRows, error: searchError } = await supabase
                    .from('private_messages')
                    .select(MESSAGE_COLUMNS)
                    .eq('conversation_id', conversation.id)
                    .is('deleted_at', null)
                    .or(`body.ilike.%${safeQ}%,attachment_name.ilike.%${safeQ}%`)
                    .order('created_at', { ascending: false })
                    .limit(50);
                if (searchError) return databaseError(searchError);
                const found = await hydrateMessages(supabase, (foundRows || []).reverse(), current.id, isGroup);
                return json({ messages: found, query: inChatQuery });
            }

            const requestedLimit = Number(event.url.searchParams.get('limit') || PAGE_SIZE);
            const limit = Math.min(100, Math.max(20, Number.isFinite(requestedLimit) ? requestedLimit : PAGE_SIZE));
            const before = event.url.searchParams.get('before');
            let messageQuery = supabase.from('private_messages').select(MESSAGE_COLUMNS)
                .eq('conversation_id', conversation.id).order('created_at', { ascending: false }).limit(limit + 1);
            if (before && !Number.isNaN(Date.parse(before))) messageQuery = messageQuery.lt('created_at', before);

            if (isGroup) {
                const [messagesResult, settingsResult, groupDetails] = await Promise.all([
                    messageQuery,
                    conversationSettings(supabase, conversation.id, current.id),
                    fetchGroupDetails(supabase, conversation)
                ]);
                if (messagesResult.error || settingsResult.error) {
                    return databaseError(messagesResult.error || settingsResult.error);
                }
                const hasMore = (messagesResult.data || []).length > limit;
                const pageRows = (messagesResult.data || []).slice(0, limit).reverse();
                const [messages, pinnedMessage] = await Promise.all([
                    hydrateMessages(supabase, pageRows, current.id, true),
                    fetchPinnedMessage(supabase, conversation.pinned_message_id, current.id, true)
                ]);
                if (!before) {
                    await supabase.from('private_group_members')
                        .update({ last_read_at: new Date().toISOString() })
                        .eq('conversation_id', conversation.id)
                        .eq('user_id', current.id);
                }
                return json({
                    conversation,
                    pinned_message: pinnedMessage,
                    member: null,
                    block_state: { blocked_by_me: false, blocked_by_member: false },
                    settings: settingsResult.data,
                    my_group_role: groupMember?.role || 'member',
                    can_post: !conversation.announcement_only || isGroupAdmin(conversation, groupMember, current),
                    can_manage_group: isGroupAdmin(conversation, groupMember, current),
                    can_delete_group: isSiteAdmin(current) || conversation.created_by === current.id,
                    group_members: groupDetails.members,
                    group_member_count: groupDetails.member_count,
                    course: groupDetails.course,
                    messages,
                    has_more: hasMore,
                    next_cursor: hasMore ? pageRows[0]?.created_at : null
                });
            }

            const otherId = otherParticipant(conversation, current.id);
            const deliveredAt = new Date().toISOString();
            const { data: delivered, error: deliveryError } = await supabase.from('private_messages')
                .update({ delivered_at: deliveredAt }).eq('conversation_id', conversation.id)
                .neq('sender_id', current.id).is('delivered_at', null).select('id');
            if (deliveryError) return databaseError(deliveryError);

            const [messagesResult, memberResult, state, settingsResult, presenceResult] = await Promise.all([
                messageQuery,
                supabase.from('users').select('id, full_name, name_latin, avatar_url, role').eq('id', otherId).maybeSingle(),
                blockState(supabase, current.id, otherId),
                conversationSettings(supabase, conversation.id, current.id),
                supabase.from('private_chat_presence').select('last_seen_at').eq('user_id', otherId).maybeSingle()
            ]);
            if (messagesResult.error || memberResult.error || state.error || settingsResult.error || presenceResult.error) {
                return databaseError(messagesResult.error || memberResult.error || state.error || settingsResult.error || presenceResult.error);
            }
            const hasMore = (messagesResult.data || []).length > limit;
            const pageRows = (messagesResult.data || []).slice(0, limit).reverse();
            const [messages, pinnedMessage] = await Promise.all([
                hydrateMessages(supabase, pageRows, current.id, false),
                fetchPinnedMessage(supabase, conversation.pinned_message_id, current.id, false)
            ]);
            if (delivered?.length) await broadcastChat(supabase, conversation.realtime_topic, 'receipt', { type: 'delivered' });
            return json({
                conversation,
                pinned_message: pinnedMessage,
                member: { ...memberResult.data, last_seen_at: presenceResult.data?.last_seen_at || null },
                block_state: state,
                settings: settingsResult.data,
                can_post: true,
                can_manage_group: false,
                messages,
                has_more: hasMore,
                next_cursor: hasMore ? pageRows[0]?.created_at : null
            });
        }

        const [directResult, groupMembershipsResult] = await Promise.all([
            supabase.from('private_conversations')
                .select(CONVERSATION_COLUMNS)
                .eq('conversation_type', 'direct')
                .or(`participant_one.eq.${current.id},participant_two.eq.${current.id}`)
                .order('last_message_at', { ascending: false }).limit(100),
            supabase.from('private_group_members')
                .select('conversation_id, role, last_read_at')
                .eq('user_id', current.id)
        ]);
        if (directResult.error || groupMembershipsResult.error) {
            return databaseError(directResult.error || groupMembershipsResult.error);
        }

        const groupMemberships = groupMembershipsResult.data || [];
        const groupIds = groupMemberships.map(item => item.conversation_id);
        const directConvs = directResult.data || [];
        const directIds = directConvs.map(item => item.id);

        if (event.url.searchParams.get('count_only') === '1') {
            const [directCountResult, groupUnreadMap] = await Promise.all([
                directIds.length
                    ? supabase.from('private_messages').select('id', { count: 'exact', head: true })
                        .in('conversation_id', directIds).neq('sender_id', current.id).is('read_at', null)
                    : Promise.resolve({ count: 0, error: null }),
                computeGroupUnreadCounts(supabase, groupMemberships, current.id)
            ]);
            if (directCountResult.error) return databaseError(directCountResult.error);
            const groupUnreadTotal = [...groupUnreadMap.values()].reduce((sum, n) => sum + n, 0);
            return json({ unread_count: (directCountResult.count || 0) + groupUnreadTotal });
        }

        let groupConvs = [];
        if (groupIds.length) {
            const { data: gData, error: gErr } = await supabase.from('private_conversations')
                .select(CONVERSATION_COLUMNS)
                .in('id', groupIds)
                .order('last_message_at', { ascending: false }).limit(100);
            if (gErr) return databaseError(gErr);
            groupConvs = gData || [];
        }

        const conversations = [...directConvs, ...groupConvs]
            .sort((a, b) => new Date(b.last_message_at) - new Date(a.last_message_at))
            .slice(0, 100);
        const ids = conversations.map(row => row.id);

        if (directIds.length) {
            const { data: deliveredMessages, error: deliveryError } = await supabase.from('private_messages')
                .update({ delivered_at: new Date().toISOString() }).in('conversation_id', directIds)
                .neq('sender_id', current.id).is('delivered_at', null).select('conversation_id');
            if (deliveryError) return databaseError(deliveryError);
            const changed = new Set((deliveredMessages || []).map(item => item.conversation_id));
            await Promise.all(directConvs.filter(item => changed.has(item.id))
                .map(item => broadcastChat(supabase, item.realtime_topic, 'receipt', { type: 'delivered' })));
        }

        const otherIds = [...new Set(directConvs.map(item => otherParticipant(item, current.id)))];
        const [membersResult, messagesResult, blocksResult, settingsResult, presenceResult, groupUnreadMap, groupAllMembersResult] = await Promise.all([
            otherIds.length ? supabase.from('users').select('id, full_name, name_latin, avatar_url, role').in('id', otherIds) : Promise.resolve({ data: [], error: null }),
            ids.length ? supabase.from('private_messages').select(MESSAGE_COLUMNS).in('conversation_id', ids).order('created_at', { ascending: false }).limit(1500) : Promise.resolve({ data: [], error: null }),
            supabase.from('private_chat_blocks').select('blocker_id, blocked_id').or(`blocker_id.eq.${current.id},blocked_id.eq.${current.id}`),
            ids.length ? supabase.from('private_conversation_settings').select('conversation_id, muted, archived_at').eq('user_id', current.id).in('conversation_id', ids) : Promise.resolve({ data: [], error: null }),
            otherIds.length ? supabase.from('private_chat_presence').select('user_id, last_seen_at').in('user_id', otherIds) : Promise.resolve({ data: [], error: null }),
            computeGroupUnreadCounts(supabase, groupMemberships, current.id),
            groupIds.length ? supabase.from('private_group_members').select('conversation_id').in('conversation_id', groupIds) : Promise.resolve({ data: [], error: null })
        ]);
        const firstError = [membersResult, messagesResult, blocksResult, settingsResult, presenceResult, groupAllMembersResult].find(result => result.error)?.error;
        if (firstError) return databaseError(firstError);

        const members = new Map((membersResult.data || []).map(member => [member.id, member]));
        const settings = new Map((settingsResult.data || []).map(item => [item.conversation_id, item]));
        const presence = new Map((presenceResult.data || []).map(item => [item.user_id, item.last_seen_at]));
        const groupRoleMap = new Map(groupMemberships.map(item => [item.conversation_id, item.role]));
        const groupCountMap = new Map();
        for (const row of groupAllMembersResult.data || []) {
            groupCountMap.set(row.conversation_id, (groupCountMap.get(row.conversation_id) || 0) + 1);
        }

        const lastMessages = new Map();
        const directUnread = new Map();
        const groupLastSenderIds = new Set();
        const groupIdSet = new Set(groupIds);
        for (const message of messagesResult.data || []) {
            if (!lastMessages.has(message.conversation_id)) {
                lastMessages.set(message.conversation_id, message);
                if (groupIdSet.has(message.conversation_id) && message.sender_id !== current.id) {
                    groupLastSenderIds.add(message.sender_id);
                }
            }
            if (!groupIdSet.has(message.conversation_id) && message.sender_id !== current.id && !message.read_at) {
                directUnread.set(message.conversation_id, (directUnread.get(message.conversation_id) || 0) + 1);
            }
        }

        let groupSendersMap = new Map();
        if (groupLastSenderIds.size) {
            const { data: senders } = await supabase.from('users')
                .select('id, full_name, name_latin').in('id', [...groupLastSenderIds]);
            groupSendersMap = new Map((senders || []).map(u => [u.id, nameOfActor(u)]));
        }

        const showArchived = event.url.searchParams.get('archived') === '1';
        const blocks = blocksResult.data || [];
        const mapped = conversations.map(item => {
            const isGroup = item.conversation_type === 'group';
            const otherId = isGroup ? null : otherParticipant(item, current.id);
            const member = otherId ? (members.get(otherId) || null) : null;
            const setting = settings.get(item.id) || { muted: false, archived_at: null };
            const last = lastMessages.get(item.id) || null;
            const unreadCount = isGroup ? (groupUnreadMap.get(item.id) || 0) : (directUnread.get(item.id) || 0);
            return {
                ...item,
                member: member ? { ...member, last_seen_at: presence.get(otherId) || null } : null,
                my_group_role: isGroup ? (groupRoleMap.get(item.id) || 'member') : null,
                group_member_count: isGroup ? (groupCountMap.get(item.id) || 0) : null,
                last_message: last ? {
                    ...last,
                    sender_name: isGroup && last.sender_id !== current.id ? (groupSendersMap.get(last.sender_id) || 'សមាជិក') : null,
                    body: last.deleted_at
                        ? 'សារត្រូវបានលុប'
                        : (last.body || (last.attachment_type?.startsWith('audio/')
                            ? '🎙️ សារសំឡេង'
                            : (last.attachment_name ? `📎 ${last.attachment_name}` : ''))),
                    attachment_key: undefined
                } : null,
                unread_count: unreadCount,
                settings: setting,
                block_state: isGroup
                    ? { blocked_by_me: false, blocked_by_member: false }
                    : {
                        blocked_by_me: blocks.some(block => block.blocker_id === current.id && block.blocked_id === otherId),
                        blocked_by_member: blocks.some(block => block.blocker_id === otherId && block.blocked_id === current.id)
                    }
            };
        });

        const totalUnread = mapped.reduce((total, item) => total + Number(item.unread_count || 0), 0);
        const filtered = mapped.filter(item => showArchived ? Boolean(item.settings.archived_at) : !item.settings.archived_at);

        return json({
            conversations: filtered,
            unread_count: totalUnread,
            archived_count: (settingsResult.data || []).filter(item => item.archived_at).length
        });
    } catch (error) {
        console.error('private-chat API error:', error);
        return json({ error: 'Private chat service error' }, { status: 500 });
    }
}

export async function POST(event) {
    let uploadedKey = null;
    try {
        const supabase = serviceClient(event.platform);
        if (!supabase) return json({ error: 'Chat service is unavailable' }, { status: 503 });
        const current = await actor(event, supabase);
        if (!current) return json({ error: 'Unauthorized' }, { status: 401 });
        await touchPresence(supabase, current.id);
        const body = await bodyOf(event.request);
        if (!body) return json({ error: 'Invalid request body' }, { status: 400 });

        if (body.action === 'start') {
            if (!validUuid(body.user_id) || body.user_id === current.id) return json({ error: 'Invalid member' }, { status: 400 });
            const { data: member, error: memberError } = await supabase.from('users')
                .select('id, full_name, name_latin, avatar_url, role').eq('id', body.user_id).maybeSingle();
            if (memberError) return databaseError(memberError);
            if (!member) return json({ error: 'Member not found' }, { status: 404 });
            const state = await blockState(supabase, current.id, member.id);
            if (state.error) return databaseError(state.error);
            if (state.blocked_by_me || state.blocked_by_member) return json({ error: 'Private chat is blocked between these members' }, { status: 403 });
            const [participantOne, participantTwo] = [current.id, member.id].sort();
            const { data: conversation, error } = await supabase.from('private_conversations')
                .upsert({ conversation_type: 'direct', participant_one: participantOne, participant_two: participantTwo }, { onConflict: 'participant_one,participant_two', ignoreDuplicates: false })
                .select(CONVERSATION_COLUMNS).single();
            if (error) return databaseError(error);
            return json({ conversation, member, block_state: state, settings: { muted: false, archived_at: null } });
        }

        if (body.action === 'create_group') {
            if (!isSiteAdmin(current)) return json({ error: 'មានតែ Admin ប៉ុណ្ណោះដែលអាចបង្កើតក្រុមឆាតបាន។' }, { status: 403 });
            const groupName = cleanText(body.group_name, 120);
            const groupDescription = cleanText(body.group_description, 500) || null;
            const announcementOnly = Boolean(body.announcement_only);
            const courseId = validUuid(body.course_id) ? body.course_id : null;
            if (!groupName) return json({ error: 'សូមបញ្ចូលឈ្មោះក្រុមឆាត។' }, { status: 400 });

            if (courseId) {
                const { data: courseExists, error: courseError } = await supabase.from('courses').select('id').eq('id', courseId).maybeSingle();
                if (courseError) return databaseError(courseError);
                if (!courseExists) return json({ error: 'រកមិនឃើញវគ្គសិក្សាទេ។' }, { status: 404 });
            }

            const { data: conversation, error: createError } = await supabase
                .from('private_conversations')
                .insert({
                    conversation_type: 'group',
                    group_name: groupName,
                    group_description: groupDescription,
                    announcement_only: announcementOnly,
                    course_id: courseId,
                    created_by: current.id,
                    participant_one: null,
                    participant_two: null
                })
                .select(CONVERSATION_COLUMNS)
                .single();
            if (createError) return databaseError(createError);

            const { error: adminInsertError } = await supabase
                .from('private_group_members')
                .insert({ conversation_id: conversation.id, user_id: current.id, role: 'admin' });
            if (adminInsertError) return databaseError(adminInsertError);

            if (courseId) await enrollCourseUsersToGroup(supabase, conversation.id, courseId);

            const explicitIds = Array.isArray(body.member_ids)
                ? [...new Set(body.member_ids.filter(id => validUuid(id) && id !== current.id))].slice(0, 200)
                : [];
            if (explicitIds.length) {
                const { data: validUsers, error: usersErr } = await supabase.from('users').select('id').in('id', explicitIds);
                if (usersErr) return databaseError(usersErr);
                const rows = (validUsers || []).map(u => ({ conversation_id: conversation.id, user_id: u.id, role: 'member' }));
                if (rows.length) {
                    const { error: addErr } = await supabase.from('private_group_members')
                        .upsert(rows, { onConflict: 'conversation_id,user_id', ignoreDuplicates: true });
                    if (addErr) return databaseError(addErr);
                }
            }

            const groupDetails = await fetchGroupDetails(supabase, conversation);
            return json({
                conversation,
                member: null,
                my_group_role: 'admin',
                can_post: true,
                can_manage_group: true,
                can_delete_group: true,
                group_members: groupDetails.members,
                group_member_count: groupDetails.member_count,
                course: groupDetails.course,
                block_state: { blocked_by_me: false, blocked_by_member: false },
                settings: { muted: false, archived_at: null }
            }, { status: 201 });
        }

        if (!validUuid(body.conversation_id)) return json({ error: 'Invalid conversation' }, { status: 400 });
        const { data: conversation, groupMember, error } = await accessibleConversation(supabase, body.conversation_id, current.id);
        if (error) return databaseError(error);
        if (!conversation) return json({ error: 'Conversation not found' }, { status: 404 });
        const isGroup = conversation.conversation_type === 'group';
        const otherId = isGroup ? null : otherParticipant(conversation, current.id);

        if (body.action === 'update_group') {
            if (!isGroup || !isGroupAdmin(conversation, groupMember, current)) return json({ error: 'Forbidden' }, { status: 403 });
            const nextName = body.group_name !== undefined ? cleanText(body.group_name, 120) : conversation.group_name;
            if (!nextName) return json({ error: 'សូមបញ្ចូលឈ្មោះក្រុមឆាត។' }, { status: 400 });
            const nextDesc = body.group_description !== undefined ? (cleanText(body.group_description, 500) || null) : conversation.group_description;
            const nextAnnounce = body.announcement_only !== undefined ? Boolean(body.announcement_only) : conversation.announcement_only;
            const nextCourseId = body.course_id === null ? null : (validUuid(body.course_id) ? body.course_id : conversation.course_id);

            const { data: updatedConv, error: updErr } = await supabase
                .from('private_conversations')
                .update({
                    group_name: nextName,
                    group_description: nextDesc,
                    announcement_only: nextAnnounce,
                    course_id: nextCourseId
                })
                .eq('id', conversation.id)
                .select(CONVERSATION_COLUMNS)
                .single();
            if (updErr) return databaseError(updErr);
            if (body.sync_course && updatedConv.course_id) {
                await enrollCourseUsersToGroup(supabase, updatedConv.id, updatedConv.course_id);
            }
            const groupDetails = await fetchGroupDetails(supabase, updatedConv);
            await broadcastChat(supabase, conversation.realtime_topic, 'message_update', { type: 'group_update' });
            return json({
                conversation: updatedConv,
                can_post: !updatedConv.announcement_only || isGroupAdmin(updatedConv, groupMember, current),
                group_members: groupDetails.members,
                group_member_count: groupDetails.member_count,
                course: groupDetails.course
            });
        }

        if (body.action === 'add_group_members') {
            if (!isGroup || !isGroupAdmin(conversation, groupMember, current)) return json({ error: 'Forbidden' }, { status: 403 });
            let added = 0;
            if (body.sync_course && conversation.course_id) {
                added += await enrollCourseUsersToGroup(supabase, conversation.id, conversation.course_id);
            }
            const userIds = Array.isArray(body.user_ids)
                ? [...new Set(body.user_ids.filter(validUuid))].slice(0, 100)
                : (validUuid(body.user_id) ? [body.user_id] : []);
            if (userIds.length) {
                const { data: validUsers, error: uErr } = await supabase.from('users').select('id').in('id', userIds);
                if (uErr) return databaseError(uErr);
                const rows = (validUsers || []).map(u => ({ conversation_id: conversation.id, user_id: u.id, role: 'member' }));
                if (rows.length) {
                    const { error: upsertErr } = await supabase.from('private_group_members')
                        .upsert(rows, { onConflict: 'conversation_id,user_id', ignoreDuplicates: true });
                    if (upsertErr) return databaseError(upsertErr);
                    added += rows.length;
                }
            }
            const groupDetails = await fetchGroupDetails(supabase, conversation);
            await broadcastChat(supabase, conversation.realtime_topic, 'message_update', { type: 'group_update' });
            return json({
                success: true,
                added_count: added,
                group_members: groupDetails.members,
                group_member_count: groupDetails.member_count
            });
        }

        if (body.action === 'remove_group_member') {
            if (!isGroup) return json({ error: 'Invalid action' }, { status: 400 });
            const targetId = validUuid(body.user_id) ? body.user_id : current.id;
            const isLeavingSelf = targetId === current.id;
            if (!isLeavingSelf && !isGroupAdmin(conversation, groupMember, current)) return json({ error: 'Forbidden' }, { status: 403 });

            const { data: targetMember } = await supabase.from('private_group_members')
                .select('role').eq('conversation_id', conversation.id).eq('user_id', targetId).maybeSingle();
            if (targetMember?.role === 'admin') {
                const { count: otherAdmins } = await supabase.from('private_group_members')
                    .select('user_id', { count: 'exact', head: true })
                    .eq('conversation_id', conversation.id).eq('role', 'admin').neq('user_id', targetId);
                const { count: totalMembers } = await supabase.from('private_group_members')
                    .select('user_id', { count: 'exact', head: true })
                    .eq('conversation_id', conversation.id);
                if ((otherAdmins || 0) === 0 && (totalMembers || 0) > 1 && !isSiteAdmin(current)) {
                    return json({ error: 'សូមតែងតាំង Admin ផ្សេងទៀតក្នុងក្រុមជាមុនសិន មុននឹងចាកចេញ។' }, { status: 400 });
                }
            }
            const { error: remErr } = await supabase.from('private_group_members')
                .delete().eq('conversation_id', conversation.id).eq('user_id', targetId);
            if (remErr) return databaseError(remErr);
            await broadcastChat(supabase, conversation.realtime_topic, 'message_update', { type: 'group_update' });
            if (isLeavingSelf) return json({ success: true, left: true });
            const groupDetails = await fetchGroupDetails(supabase, conversation);
            return json({
                success: true,
                group_members: groupDetails.members,
                group_member_count: groupDetails.member_count
            });
        }

        if (body.action === 'set_group_member_role') {
            if (!isGroup || !isGroupAdmin(conversation, groupMember, current)) return json({ error: 'Forbidden' }, { status: 403 });
            if (!validUuid(body.user_id) || !['admin', 'member'].includes(body.role)) return json({ error: 'Invalid member or role' }, { status: 400 });
            if (body.user_id === current.id && body.role === 'member' && !isSiteAdmin(current)) {
                const { count: otherAdmins } = await supabase.from('private_group_members')
                    .select('user_id', { count: 'exact', head: true })
                    .eq('conversation_id', conversation.id).eq('role', 'admin').neq('user_id', current.id);
                if ((otherAdmins || 0) === 0) return json({ error: 'ក្រុមត្រូវមាន Admin យ៉ាងតិច ១ នាក់។' }, { status: 400 });
            }
            const { error: roleErr } = await supabase.from('private_group_members')
                .update({ role: body.role }).eq('conversation_id', conversation.id).eq('user_id', body.user_id);
            if (roleErr) return databaseError(roleErr);
            const groupDetails = await fetchGroupDetails(supabase, conversation);
            await broadcastChat(supabase, conversation.realtime_topic, 'message_update', { type: 'group_update' });
            return json({
                success: true,
                group_members: groupDetails.members,
                group_member_count: groupDetails.member_count
            });
        }

        if (body.action === 'delete_group') {
            if (!isGroup || (!isSiteAdmin(current) && conversation.created_by !== current.id)) return json({ error: 'Forbidden' }, { status: 403 });
            if (hasStorage(event.platform)) {
                const { data: msgKeys } = await supabase.from('private_messages')
                    .select('attachment_key').eq('conversation_id', conversation.id).not('attachment_key', 'is', null);
                await Promise.allSettled((msgKeys || []).map(row => deleteObject(event.platform, row.attachment_key)));
            }
            const { error: delErr } = await supabase.from('private_conversations').delete().eq('id', conversation.id);
            if (delErr) return databaseError(delErr);
            return json({ success: true, deleted: true });
        }

        if (body.action === 'block' || body.action === 'unblock') {
            if (isGroup) return json({ error: 'មិនអាច Block នៅក្នុងក្រុមឆាតបានទេ' }, { status: 400 });
            const query = body.action === 'block'
                ? supabase.from('private_chat_blocks').upsert({ blocker_id: current.id, blocked_id: otherId }, { onConflict: 'blocker_id,blocked_id', ignoreDuplicates: true })
                : supabase.from('private_chat_blocks').delete().eq('blocker_id', current.id).eq('blocked_id', otherId);
            const { error: blockError } = await query;
            if (blockError) return databaseError(blockError);
            await broadcastChat(supabase, conversation.realtime_topic, 'block', { actor_id: current.id });
            const state = await blockState(supabase, current.id, otherId);
            if (state.error) return databaseError(state.error);
            return json({ success: true, block_state: state });
        }

        if (body.action === 'set_mute' || body.action === 'set_archive') {
            const currentSettings = await conversationSettings(supabase, conversation.id, current.id);
            if (currentSettings.error) return databaseError(currentSettings.error);
            const values = {
                conversation_id: conversation.id,
                user_id: current.id,
                muted: body.action === 'set_mute' ? Boolean(body.enabled) : Boolean(currentSettings.data.muted),
                archived_at: body.action === 'set_archive'
                    ? (body.enabled ? new Date().toISOString() : null)
                    : currentSettings.data.archived_at,
                updated_at: new Date().toISOString()
            };
            const { data: setting, error: settingError } = await supabase.from('private_conversation_settings')
                .upsert(values, { onConflict: 'conversation_id,user_id' }).select('muted, archived_at').single();
            if (settingError) return databaseError(settingError);
            return json({ success: true, settings: setting });
        }

        if (body.action === 'report') {
            const reason = String(body.reason || '');
            const details = cleanText(body.details, 1000) || null;
            if (!REPORT_REASONS.has(reason)) return json({ error: 'Invalid report reason' }, { status: 400 });
            if (body.message_id && !validUuid(body.message_id)) return json({ error: 'Invalid message' }, { status: 400 });
            let reportedUserId = otherId;
            if (body.message_id) {
                const { data: reportedMessage, error: messageError } = await supabase.from('private_messages')
                    .select('id, sender_id').eq('id', body.message_id).eq('conversation_id', conversation.id).maybeSingle();
                if (messageError) return databaseError(messageError);
                if (!reportedMessage) return json({ error: 'Message not found' }, { status: 404 });
                if (isGroup) reportedUserId = reportedMessage.sender_id;
            } else if (isGroup) {
                reportedUserId = conversation.created_by;
            }
            if (!reportedUserId || reportedUserId === current.id) return json({ error: 'Cannot report this target' }, { status: 400 });

            const oneDayAgo = new Date(Date.now() - 86_400_000).toISOString();
            const { count, error: countError } = await supabase.from('private_chat_reports').select('id', { count: 'exact', head: true })
                .eq('reporter_id', current.id).gte('created_at', oneDayAgo);
            if (countError) return databaseError(countError);
            if ((count || 0) >= 10) return json({ error: 'Daily report limit reached' }, { status: 429 });
            const { data: report, error: reportError } = await supabase.from('private_chat_reports').insert({
                reporter_id: current.id, reported_user_id: reportedUserId, conversation_id: conversation.id,
                message_id: body.message_id || null, reason, details
            }).select('id, status, created_at').single();
            if (reportError) return databaseError(reportError);
            return json({ success: true, report }, { status: 201 });
        }

        if (body.action === 'mark_read') {
            if (isGroup) {
                const { error: readErr } = await supabase.from('private_group_members')
                    .update({ last_read_at: new Date().toISOString() })
                    .eq('conversation_id', conversation.id)
                    .eq('user_id', current.id);
                if (readErr) return databaseError(readErr);
                return json({ success: true });
            }
            const now = new Date().toISOString();
            const { data: readMessages, error: readError } = await supabase.from('private_messages')
                .update({ read_at: now, delivered_at: now }).eq('conversation_id', conversation.id)
                .neq('sender_id', current.id).is('read_at', null).select('id');
            if (readError) return databaseError(readError);
            if (readMessages?.length) await broadcastChat(supabase, conversation.realtime_topic, 'receipt', { type: 'read' });
            return json({ success: true });
        }

        if (body.action === 'edit' || body.action === 'delete') {
            if (!validUuid(body.message_id)) return json({ error: 'Invalid message' }, { status: 400 });
            const { data: existing, error: existingError } = await supabase.from('private_messages').select(MESSAGE_COLUMNS)
                .eq('id', body.message_id).eq('conversation_id', conversation.id).maybeSingle();
            if (existingError) return databaseError(existingError);
            if (!existing) return json({ error: 'Message not found' }, { status: 404 });

            const canDeleteOthers = isGroup && body.action === 'delete' && isGroupAdmin(conversation, groupMember, current);
            if (existing.sender_id !== current.id && !canDeleteOthers) return json({ error: 'Forbidden' }, { status: 403 });
            if (existing.deleted_at) return json({ error: 'Message was already deleted' }, { status: 409 });

            if (body.action === 'edit') {
                const updatedBody = cleanText(body.body);
                if (!updatedBody && !existing.attachment_key) return json({ error: 'Message cannot be empty' }, { status: 400 });
                const { data: updated, error: updateError } = await supabase.from('private_messages')
                    .update({ body: updatedBody, edited_at: new Date().toISOString() }).eq('id', existing.id).select(MESSAGE_COLUMNS).single();
                if (updateError) return databaseError(updateError);
                await broadcastChat(supabase, conversation.realtime_topic, 'message_update', { message_id: existing.id, type: 'edit' });
                return json({ message: (await hydrateMessages(supabase, [updated], current.id, isGroup))[0] });
            }
            const { data: deleted, error: deleteError } = await supabase.from('private_messages').update({
                body: '', deleted_at: new Date().toISOString(), attachment_key: null,
                attachment_name: null, attachment_type: null, attachment_size: null
            }).eq('id', existing.id).select(MESSAGE_COLUMNS).single();
            if (deleteError) return databaseError(deleteError);
            if (existing.attachment_key && hasStorage(event.platform)) await deleteObject(event.platform, existing.attachment_key).catch(() => {});
            if (conversation.pinned_message_id === existing.id) {
                await supabase.from('private_conversations').update({ pinned_message_id: null }).eq('id', conversation.id);
            }
            await broadcastChat(supabase, conversation.realtime_topic, 'message_update', { message_id: existing.id, type: 'delete' });
            return json({ message: (await hydrateMessages(supabase, [deleted], current.id, isGroup))[0] });
        }

        if (body.action === 'pin_message') {
            if (isGroup && !isGroupAdmin(conversation, groupMember, current)) {
                return json({ error: 'មានតែ Admin ក្រុមប៉ុណ្ណោះដែលអាច Pin សារបាន។' }, { status: 403 });
            }
            let nextPinId = null;
            if (body.message_id) {
                if (!validUuid(body.message_id)) return json({ error: 'Invalid message' }, { status: 400 });
                const { data: target, error: targetError } = await supabase
                    .from('private_messages')
                    .select('id, deleted_at')
                    .eq('id', body.message_id)
                    .eq('conversation_id', conversation.id)
                    .maybeSingle();
                if (targetError) return databaseError(targetError);
                if (!target || target.deleted_at) return json({ error: 'Message not found' }, { status: 404 });
                nextPinId = target.id;
            }
            const { error: pinError } = await supabase
                .from('private_conversations')
                .update({ pinned_message_id: nextPinId })
                .eq('id', conversation.id);
            if (pinError) return databaseError(pinError);
            const pinnedMessage = await fetchPinnedMessage(supabase, nextPinId, current.id, isGroup);
            await broadcastChat(supabase, conversation.realtime_topic, 'message_update', { message_id: nextPinId, type: 'pin' });
            return json({ success: true, pinned_message_id: nextPinId, pinned_message: pinnedMessage });
        }

        if (body.action === 'react') {
            if (!validUuid(body.message_id) || !REACTION_EMOJIS.has(body.emoji)) return json({ error: 'Invalid reaction' }, { status: 400 });
            const { data: target, error: targetError } = await supabase.from('private_messages').select('id, deleted_at')
                .eq('id', body.message_id).eq('conversation_id', conversation.id).maybeSingle();
            if (targetError) return databaseError(targetError);
            if (!target || target.deleted_at) return json({ error: 'Message not found' }, { status: 404 });
            const { data: existingReaction, error: reactionReadError } = await supabase.from('private_message_reactions')
                .select('emoji').eq('message_id', target.id).eq('user_id', current.id).maybeSingle();
            if (reactionReadError) return databaseError(reactionReadError);
            const reactionQuery = existingReaction?.emoji === body.emoji
                ? supabase.from('private_message_reactions').delete().eq('message_id', target.id).eq('user_id', current.id)
                : supabase.from('private_message_reactions').upsert({ message_id: target.id, user_id: current.id, emoji: body.emoji }, { onConflict: 'message_id,user_id' });
            const { error: reactionError } = await reactionQuery;
            if (reactionError) return databaseError(reactionError);
            await broadcastChat(supabase, conversation.realtime_topic, 'message_update', { message_id: target.id, type: 'reaction' });
            return json({ success: true });
        }

        if (body.action !== 'send') return json({ error: 'Invalid action' }, { status: 400 });

        if (isGroup) {
            if (conversation.announcement_only && !isGroupAdmin(conversation, groupMember, current)) {
                return json({ error: 'ក្រុមនេះអនុញ្ញាតឱ្យតែ Admin ផ្ញើសារប៉ុណ្ណោះ។' }, { status: 403 });
            }
        } else {
            const state = await blockState(supabase, current.id, otherId);
            if (state.error) return databaseError(state.error);
            if (state.blocked_by_me || state.blocked_by_member) return json({ error: 'Private chat is blocked between these members' }, { status: 403 });
        }

        const messageBody = cleanText(body.body);
        const file = body.file && typeof body.file === 'object' && typeof body.file.arrayBuffer === 'function' ? body.file : null;
        if (!messageBody && !file) return json({ error: 'Message or attachment is required' }, { status: 400 });
        let replyToId = null;
        if (body.reply_to_id) {
            if (!validUuid(body.reply_to_id)) return json({ error: 'Invalid reply target' }, { status: 400 });
            const { data: replyTarget, error: replyError } = await supabase.from('private_messages').select('id')
                .eq('id', body.reply_to_id).eq('conversation_id', conversation.id).maybeSingle();
            if (replyError) return databaseError(replyError);
            if (!replyTarget) return json({ error: 'Reply target not found' }, { status: 404 });
            replyToId = replyTarget.id;
        }

        const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
        const { count, error: rateError } = await supabase.from('private_messages').select('id', { count: 'exact', head: true })
            .eq('sender_id', current.id).gte('created_at', oneMinuteAgo);
        if (rateError) return databaseError(rateError);
        if ((count || 0) >= 30) return json({ error: 'Please wait before sending more messages' }, { status: 429 });

        let attachment = {};
        if (file) {
            if (!hasStorage(event.platform)) return json({ error: 'Attachment storage is unavailable' }, { status: 503 });
            if (file.size < 1 || file.size > MAX_ATTACHMENT_SIZE) return json({ error: 'Attachment must be 10MB or smaller' }, { status: 400 });
            const baseMime = String(file.type || '').split(';')[0].trim().toLowerCase();
            const extension = String(file.name || '').split('.').pop()?.toLowerCase() || '';
            const allowedExtensions = ATTACHMENT_TYPES.get(baseMime);
            if (!allowedExtensions?.includes(extension)) return json({ error: 'Attachment type is not allowed' }, { status: 400 });
            const safeName = String(file.name).replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120) || `attachment.${extension}`;
            uploadedKey = `private-chat/${conversation.id}/${current.id}/${crypto.randomUUID()}-${safeName}`;
            await putObject(event.platform, uploadedKey, file, baseMime || 'application/octet-stream');
            attachment = { attachment_key: uploadedKey, attachment_name: safeName, attachment_type: baseMime, attachment_size: file.size };
        }

        const { data: message, error: sendError } = await supabase.from('private_messages').insert({
            conversation_id: conversation.id, sender_id: current.id, body: messageBody,
            reply_to_id: replyToId, ...attachment
        }).select(MESSAGE_COLUMNS).single();
        if (sendError) {
            if (uploadedKey && hasStorage(event.platform)) await deleteObject(event.platform, uploadedKey).catch(() => {});
            return databaseError(sendError);
        }
        uploadedKey = null;

        const jobs = [broadcastChat(supabase, conversation.realtime_topic, 'message', { message_id: message.id, sender_id: current.id })];
        if (isGroup) {
            await supabase.from('private_group_members')
                .update({ last_read_at: message.created_at })
                .eq('conversation_id', conversation.id)
                .eq('user_id', current.id);
            const { data: recipients } = await supabase.from('private_group_members')
                .select('user_id')
                .eq('conversation_id', conversation.id)
                .neq('user_id', current.id)
                .limit(MAX_GROUP_PUSH_RECIPIENTS + 1);
            const recipientIds = (recipients || []).map(item => item.user_id);
            if (recipientIds.length > 0) {
                await supabase.from('private_conversation_settings').update({
                    archived_at: null, updated_at: new Date().toISOString()
                }).eq('conversation_id', conversation.id).neq('user_id', current.id);
            }
            if (recipientIds.length > 0 && recipientIds.length <= MAX_GROUP_PUSH_RECIPIENTS) {
                const { data: mutedRows } = await supabase.from('private_conversation_settings')
                    .select('user_id')
                    .eq('conversation_id', conversation.id)
                    .eq('muted', true)
                    .in('user_id', recipientIds);
                const mutedSet = new Set((mutedRows || []).map(r => r.user_id));
                const pushText = file
                    ? `${nameOfActor(current)}: ${attachment.attachment_type?.startsWith('audio/') ? 'បានផ្ញើសារសំឡេង' : attachment.attachment_name}`
                    : `${nameOfActor(current)}: ${messageBody.slice(0, 80)}`;
                for (const uid of recipientIds) {
                    if (!mutedSet.has(uid)) {
                        jobs.push(sendPushToUser({
                            platform: event.platform, supabase, userId: uid,
                            title: conversation.group_name, body: pushText,
                            url: '/?openChat=1', tag: `chat-${conversation.id}`
                        }));
                    }
                }
            }
        } else {
            const { data: recipientSetting } = await supabase.from('private_conversation_settings')
                .select('muted').eq('conversation_id', conversation.id).eq('user_id', otherId).maybeSingle();
            await supabase.from('private_conversation_settings').update({
                archived_at: null, updated_at: new Date().toISOString()
            }).eq('conversation_id', conversation.id).eq('user_id', otherId);
            if (!recipientSetting?.muted) jobs.push(sendPushToUser({
                platform: event.platform, supabase, userId: otherId, title: nameOfActor(current),
                body: file
                    ? (attachment.attachment_type?.startsWith('audio/') ? 'បានផ្ញើសារសំឡេង' : `បានផ្ញើឯកសារ៖ ${attachment.attachment_name}`)
                    : 'អ្នកមានសារឯកជនថ្មីនៅ CCN-CPD',
                url: '/?openChat=1', tag: `chat-${conversation.id}`
            }));
        }
        await Promise.allSettled(jobs);
        return json({ message: (await hydrateMessages(supabase, [message], current.id, isGroup))[0] }, { status: 201 });
    } catch (error) {
        if (uploadedKey && hasStorage(event.platform)) await deleteObject(event.platform, uploadedKey).catch(() => {});
        console.error('private-chat API error:', error);
        return json({ error: 'Private chat service error' }, { status: 500 });
    }
}
