import { json as kitJson } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { getRequestUserId, serviceClient } from '$lib/server/requestAuth';
import { hasStorage } from '$lib/server/storage';

const ADMIN_ROLES = new Set(['admin', 'owner']);

function json(body, status = 200) {
    return kitJson(body, {
        status,
        headers: { 'Cache-Control': 'no-store' }
    });
}

function validUuid(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
}

export async function GET(event) {
    const startedAt = Date.now();
    const supabase = serviceClient(event.platform);
    const storageReady = hasStorage(event.platform);

    if (!supabase) {
        return json({ ok: false, db: 'unavailable', storage: storageReady ? 'ok' : 'unavailable' }, 503);
    }

    try {
        const { error } = await supabase.from('users').select('id', { count: 'exact', head: true });
        if (error) {
            return json({
                ok: false,
                db: 'error',
                error: error.message,
                storage: storageReady ? 'ok' : 'unavailable',
                latency_ms: Date.now() - startedAt
            }, 503);
        }

        return json({
            ok: true,
            db: 'ok',
            storage: storageReady ? 'ok' : 'unavailable',
            latency_ms: Date.now() - startedAt,
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        return json({
            ok: false,
            db: 'error',
            error: error?.message || 'Unknown error',
            storage: storageReady ? 'ok' : 'unavailable',
            latency_ms: Date.now() - startedAt
        }, 503);
    }
}

export async function POST(event) {
    const secretHeader = event.request.headers.get('x-health-secret');
    const configuredSecret = event.platform?.env?.HEALTH_ALERT_SECRET || env.HEALTH_ALERT_SECRET;
    let authorized = Boolean(configuredSecret && secretHeader && secretHeader === configuredSecret);

    if (!authorized) {
        const supabase = serviceClient(event.platform);
        const userId = await getRequestUserId(event);
        if (supabase && validUuid(userId)) {
            const { data } = await supabase.from('users').select('role').eq('id', userId).maybeSingle();
            if (ADMIN_ROLES.has(data?.role)) authorized = true;
        }
    }
    if (!authorized) return json({ error: 'Unauthorized' }, 401);

    const botToken = event.platform?.env?.TELEGRAM_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN;
    const chatId = event.platform?.env?.TELEGRAM_CHAT_ID || env.TELEGRAM_CHAT_ID;
    if (!botToken || !chatId) {
        return json({ error: 'Telegram bot credentials are not configured' }, 503);
    }

    let body = {};
    try {
        body = await event.request.json();
    } catch {}

    const text = String(body.message || '').trim().slice(0, 3500)
        || `✅ <b>CCN-CPD Health Alert Test</b>\nStatus: OK\nTime: ${new Date().toISOString()}`;

    const tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' })
    });
    if (!tgRes.ok) {
        return json({ error: 'Failed to send Telegram alert' }, 502);
    }
    return json({ success: true });
}
