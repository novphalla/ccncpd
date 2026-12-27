import { json as kitJson } from '@sveltejs/kit';
import { getRequestUserId, serviceClient } from '$lib/server/requestAuth';
import { sendPushToUser } from '$lib/server/pushNotifications';

const ADMIN_ROLES = new Set(['admin', 'owner']);
const VALID_TYPES = new Set(['info', 'warning', 'success']);
const ENROLLED_STATUSES = ['registered', 'approved', 'completed'];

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

async function actor(event, supabase) {
    const id = await getRequestUserId(event);
    if (!validUuid(id)) return null;
    const { data, error } = await supabase
        .from('users')
        .select('id, role, full_name')
        .eq('id', id)
        .maybeSingle();
    return error ? null : data;
}

function databaseError(error) {
    console.error('system-notifications database error:', error);
    return json({ error: 'Unable to process system notifications', code: error?.code }, { status: 500 });
}

async function broadcastSystemNotification(supabase, payload = {}) {
    const channel = supabase.channel('system-notifications', { config: { private: false } });
    try {
        await channel.httpSend('system_notify', payload);
    } catch (error) {
        console.warn('Unable to broadcast system notification:', error?.message || error);
    } finally {
        await supabase.removeChannel(channel).catch(() => {});
    }
}

async function relevantNotifications(supabase, userId) {
    const { data: enrollments, error: enrollError } = await supabase
        .from('course_enrollments')
        .select('course_id')
        .eq('user_id', userId)
        .in('status', ENROLLED_STATUSES);
    if (enrollError) throw enrollError;

    const courseIds = [...new Set((enrollments || []).map(item => item.course_id).filter(validUuid))];
    let query = supabase
        .from('notifications')
        .select('id, title, message, type, course_id, created_at')
        .order('created_at', { ascending: false })
        .limit(40);
    query = courseIds.length
        ? query.or(`course_id.is.null,course_id.in.(${courseIds.join(',')})`)
        : query.is('course_id', null);

    const { data: rows, error } = await query;
    if (error) throw error;
    const items = rows || [];
    if (!items.length) return { items: [], readSet: new Set(), courseMap: new Map() };

    const ids = items.map(item => item.id);
    const targetCourseIds = [...new Set(items.map(item => item.course_id).filter(validUuid))];
    const [readsResult, coursesResult] = await Promise.all([
        supabase.from('notification_reads').select('notification_id').eq('user_id', userId).in('notification_id', ids),
        targetCourseIds.length
            ? supabase.from('courses').select('id, title').in('id', targetCourseIds)
            : Promise.resolve({ data: [], error: null })
    ]);
    if (readsResult.error) throw readsResult.error;
    if (coursesResult.error) throw coursesResult.error;

    return {
        items,
        readSet: new Set((readsResult.data || []).map(r => r.notification_id)),
        courseMap: new Map((coursesResult.data || []).map(c => [c.id, c.title]))
    };
}

export async function GET(event) {
    try {
        const supabase = serviceClient(event.platform);
        if (!supabase) return json({ error: 'Notification service is unavailable' }, { status: 503 });
        const current = await actor(event, supabase);
        if (!current) return json({ error: 'Unauthorized' }, { status: 401 });

        if (event.url.searchParams.get('admin') === '1') {
            if (!ADMIN_ROLES.has(current.role)) return json({ error: 'Forbidden' }, { status: 403 });
            const { data: rows, error } = await supabase
                .from('notifications')
                .select('id, title, message, type, course_id, created_at')
                .order('created_at', { ascending: false })
                .limit(50);
            if (error) return databaseError(error);
            const courseIds = [...new Set((rows || []).map(r => r.course_id).filter(validUuid))];
            const { data: courses } = courseIds.length
                ? await supabase.from('courses').select('id, title').in('id', courseIds)
                : { data: [] };
            const courseMap = new Map((courses || []).map(c => [c.id, c.title]));
            return json({
                notifications: (rows || []).map(row => ({
                    ...row,
                    course_title: row.course_id ? (courseMap.get(row.course_id) || null) : null
                }))
            });
        }

        const { items, readSet, courseMap } = await relevantNotifications(supabase, current.id);
        const unreadCount = items.reduce((sum, item) => sum + (readSet.has(item.id) ? 0 : 1), 0);
        if (event.url.searchParams.get('count_only') === '1') {
            return json({ unread_count: unreadCount });
        }

        return json({
            notifications: items.map(item => ({
                ...item,
                read: readSet.has(item.id),
                course_title: item.course_id ? (courseMap.get(item.course_id) || null) : null
            })),
            unread_count: unreadCount
        });
    } catch (error) {
        return databaseError(error);
    }
}

export async function POST(event) {
    try {
        const supabase = serviceClient(event.platform);
        if (!supabase) return json({ error: 'Notification service is unavailable' }, { status: 503 });
        const current = await actor(event, supabase);
        if (!current) return json({ error: 'Unauthorized' }, { status: 401 });

        let body;
        try {
            body = await event.request.json();
        } catch {
            return json({ error: 'Invalid request body' }, { status: 400 });
        }

        if (body.action === 'mark_read' || body.action === 'mark_all_read') {
            if (body.action === 'mark_read') {
                if (!validUuid(body.notification_id)) return json({ error: 'Invalid notification_id' }, { status: 400 });
                const { error } = await supabase.from('notification_reads').upsert({
                    notification_id: body.notification_id,
                    user_id: current.id,
                    read_at: new Date().toISOString()
                }, { onConflict: 'notification_id,user_id', ignoreDuplicates: true });
                if (error) return databaseError(error);
                return json({ success: true });
            }

            const { items, readSet } = await relevantNotifications(supabase, current.id);
            const unreadIds = items.filter(item => !readSet.has(item.id)).map(item => item.id);
            if (unreadIds.length) {
                const now = new Date().toISOString();
                const { error } = await supabase.from('notification_reads').upsert(
                    unreadIds.map(notification_id => ({ notification_id, user_id: current.id, read_at: now })),
                    { onConflict: 'notification_id,user_id', ignoreDuplicates: true }
                );
                if (error) return databaseError(error);
            }
            return json({ success: true, marked: unreadIds.length });
        }

        if (!ADMIN_ROLES.has(current.role)) return json({ error: 'Forbidden' }, { status: 403 });

        if (body.action === 'delete') {
            if (!validUuid(body.id)) return json({ error: 'Invalid notification id' }, { status: 400 });
            const { error } = await supabase.from('notifications').delete().eq('id', body.id);
            if (error) return databaseError(error);
            await broadcastSystemNotification(supabase, { type: 'delete', id: body.id });
            return json({ success: true });
        }

        if (body.action !== 'send') return json({ error: 'Invalid action' }, { status: 400 });

        const title = cleanText(body.title, 150);
        const message = cleanText(body.message, 2000);
        const type = VALID_TYPES.has(body.type) ? body.type : 'info';
        const courseId = validUuid(body.course_id) ? body.course_id : null;
        const sendPush = body.send_push !== false;
        if (!title || !message) return json({ error: 'សូមបំពេញចំណងជើង និងខ្លឹមសារ!' }, { status: 400 });

        const { data: created, error: insertError } = await supabase
            .from('notifications')
            .insert({
                title,
                message,
                type,
                course_id: courseId,
                created_by: current.id
            })
            .select('id, title, message, type, course_id, created_at')
            .single();
        if (insertError) return databaseError(insertError);

        // Sender has already seen it.
        await supabase.from('notification_reads').upsert({
            notification_id: created.id,
            user_id: current.id
        }, { onConflict: 'notification_id,user_id', ignoreDuplicates: true }).catch(() => {});

        const jobs = [broadcastSystemNotification(supabase, { type: 'create', id: created.id, course_id: courseId })];
        let pushAttempted = 0;

        if (sendPush) {
            let targetUserIds = [];
            if (courseId) {
                const { data: enrolled } = await supabase
                    .from('course_enrollments')
                    .select('user_id')
                    .eq('course_id', courseId)
                    .in('status', ENROLLED_STATUSES);
                const candidateIds = [...new Set((enrolled || []).map(item => item.user_id).filter(id => id !== current.id))];
                if (candidateIds.length) {
                    const { data: subs } = await supabase
                        .from('push_subscriptions')
                        .select('user_id')
                        .in('user_id', candidateIds.slice(0, 500));
                    targetUserIds = [...new Set((subs || []).map(s => s.user_id))].slice(0, 200);
                }
            } else {
                const { data: subs } = await supabase
                    .from('push_subscriptions')
                    .select('user_id')
                    .neq('user_id', current.id)
                    .order('updated_at', { ascending: false })
                    .limit(400);
                targetUserIds = [...new Set((subs || []).map(s => s.user_id))].slice(0, 200);
            }
            pushAttempted = targetUserIds.length;
            for (const uid of targetUserIds) {
                jobs.push(sendPushToUser({
                    platform: event.platform,
                    supabase,
                    userId: uid,
                    title,
                    body: message.slice(0, 140),
                    url: '/',
                    tag: `sys-notif-${created.id}`
                }));
            }
        }

        await Promise.allSettled(jobs);
        return json({ success: true, notification: created, push_targets: pushAttempted }, { status: 201 });
    } catch (error) {
        return databaseError(error);
    }
}
