import { getRequestUserId, serviceClient } from '$lib/server/requestAuth';
import { getObject, hasStorage } from '$lib/server/storage';

function validUuid(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function failure(message, status) {
    return new Response(message, {
        status,
        headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'text/plain; charset=utf-8' }
    });
}

export async function GET(event) {
    const userId = await getRequestUserId(event);
    const messageId = event.url.searchParams.get('message_id');
    if (!validUuid(userId)) return failure('Unauthorized', 401);
    if (!validUuid(messageId)) return failure('Invalid attachment', 400);
    if (!hasStorage(event.platform)) return failure('Attachment storage is unavailable', 503);

    const supabase = serviceClient(event.platform);
    if (!supabase) return failure('Chat service is unavailable', 503);
    const { data: message, error } = await supabase
        .from('private_messages')
        .select('conversation_id, attachment_key, attachment_name, attachment_type, deleted_at')
        .eq('id', messageId)
        .maybeSingle();
    if (error) {
        console.error('private-chat attachment lookup failed:', error);
        return failure('Unable to load attachment', 500);
    }
    if (!message || message.deleted_at || !message.attachment_key) {
        return failure('Attachment not found', 404);
    }
    const { data: conversation, error: conversationError } = await supabase
        .from('private_conversations')
        .select('id, conversation_type, participant_one, participant_two')
        .eq('id', message.conversation_id)
        .maybeSingle();
    if (conversationError) {
        console.error('private-chat attachment access check failed:', conversationError);
        return failure('Unable to load attachment', 500);
    }
    if (!conversation) return failure('Attachment not found', 404);
    if (conversation.conversation_type === 'group') {
        const { data: member, error: memberError } = await supabase
            .from('private_group_members')
            .select('user_id')
            .eq('conversation_id', conversation.id)
            .eq('user_id', userId)
            .maybeSingle();
        if (memberError) {
            console.error('private-chat group attachment access check failed:', memberError);
            return failure('Unable to load attachment', 500);
        }
        if (!member) return failure('Attachment not found', 404);
    } else if (conversation.participant_one !== userId && conversation.participant_two !== userId) {
        return failure('Attachment not found', 404);
    }

    const object = await getObject(event.platform, message.attachment_key);
    if (!object) return failure('Attachment not found', 404);
    const safeName = String(message.attachment_name || 'attachment').replace(/[\r\n"]/g, '_');
    const mimeType = String(message.attachment_type || '');
    const inline = mimeType.startsWith('image/') || mimeType.startsWith('audio/') || mimeType === 'application/pdf';
    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set('Content-Type', message.attachment_type || headers.get('Content-Type') || 'application/octet-stream');
    headers.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`);
    headers.set('Cache-Control', 'private, max-age=300');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self' data:");
    if (object.etag) headers.set('ETag', object.etag);
    return new Response(object.body, { headers });
}
