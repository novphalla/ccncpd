<script>
    import { createEventDispatcher, onDestroy, onMount, tick } from 'svelte';
    import {
        ArchiveIcon,
        ArrowLeftIcon,
        BanIcon,
        BellIcon,
        BellOffIcon,
        CheckCheckIcon,
        CheckIcon,
        CopyIcon,
        FileTextIcon,
        FlagIcon,
        FolderOpenIcon,
        ImageIcon,
        LoaderCircleIcon,
        LockIcon,
        MessageCircleIcon,
        MicIcon,
        MoreVerticalIcon,
        PaperclipIcon,
        PencilIcon,
        PinIcon,
        PinOffIcon,
        PlusIcon,
        ReplyIcon,
        SearchIcon,
        SendIcon,
        ShieldCheckIcon,
        SmilePlusIcon,
        SquareIcon,
        Trash2Icon,
        UsersIcon,
        XIcon
    } from 'lucide-svelte';
    import PrivateChatGroupModal from './PrivateChatGroupModal.svelte';

    export let open = false;
    export let currentUser;
    export let supabase;

    const dispatch = createEventDispatcher();
    const allowedFileTypes = new Set([
        'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf', 'text/plain',
        'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/aac'
    ]);
    const maxFileSize = 10 * 1024 * 1024;
    const reactionOptions = ['👍', '❤️', '😂'];

    let conversations = [];
    let activeConversation = null;
    let activeMember = null;
    let messages = [];
    let loading = false;
    let loadingOlder = false;
    let hasMore = false;
    let sending = false;
    let composer = '';
    let replyTo = null;
    let editingMessage = null;
    let selectedFile = null;
    let fileInput;
    let memberSearch = '';
    let memberResults = [];
    let searching = false;
    let errorMessage = '';
    let successMessage = '';
    let listElement;
    let wasOpen = false;
    let pollTimer;
    let searchTimer;
    let realtimeChannel;
    let realtimeConnected = false;
    let memberOnline = false;
    let typing = false;
    let typingTimer;
    let lastTypingSent = 0;
    let showSafetyMenu = false;
    let showReportForm = false;
    let reportReason = 'spam';
    let reportDetails = '';
    let safetyBusy = false;
    let pushSupported = false;
    let pushEnabled = false;
    let pushBusy = false;
    let pushDenied = false;
    let showArchived = false;
    let archivedCount = 0;
    let activeMessageMenuId = null;
    let previewImageUrl = '';
    let selectedFilePreview = '';
    let instructors = [];
    let instructorsLoaded = false;
    let pinnedMessage = null;
    let showChatSearch = false;
    let chatSearchQuery = '';
    let chatSearchResults = [];
    let searchingChat = false;
    let chatSearchTimer;
    let showMediaDrawer = false;
    let mediaLoading = false;
    let sharedMedia = [];
    let recording = false;
    let recordingSeconds = 0;
    let mediaRecorder = null;
    let mediaStream = null;
    let recordingChunks = [];
    let recordingTimer;
    let dragOver = false;
    let audioContext = null;
    let groupMembers = [];
    let groupMemberCount = 0;
    let groupCourse = null;
    let canPost = true;
    let canManageGroup = false;
    let canDeleteGroup = false;
    let showCreateGroup = false;
    let showGroupInfo = false;

    $: isSiteAdmin = ['admin', 'owner'].includes(currentUser?.role);
    $: isGroupConv = activeConversation?.conversation_type === 'group';

    $: if (selectedFile && String(selectedFile.type || '').startsWith('image/')) {
        if (selectedFilePreview) URL.revokeObjectURL(selectedFilePreview);
        selectedFilePreview = URL.createObjectURL(selectedFile);
    } else if (selectedFilePreview) {
        URL.revokeObjectURL(selectedFilePreview);
        selectedFilePreview = '';
    }

    $: if (open && !wasOpen) {
        wasOpen = true;
        loadConversations();
    }
    $: if (!open && wasOpen) {
        wasOpen = false;
        resetActiveConversation();
        memberSearch = '';
        memberResults = [];
    }

    onMount(() => {
        pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
        pushDenied = pushSupported && Notification.permission === 'denied';
        if (pushSupported && Notification.permission === 'granted') syncPushSubscription();
        pollTimer = setInterval(() => {
            if (!open || document.visibilityState !== 'visible') return;
            if (activeConversation) loadMessages(false);
            else loadConversations(false);
        }, 30000);
    });

    onDestroy(() => {
        clearInterval(pollTimer);
        clearTimeout(searchTimer);
        clearTimeout(chatSearchTimer);
        clearTimeout(typingTimer);
        stopVoiceStream(true);
        if (selectedFilePreview) URL.revokeObjectURL(selectedFilePreview);
        cleanupRealtime();
    });

    function nameOf(member) {
        return member?.full_name || member?.name_latin || 'សមាជិក';
    }

    function initials(member) {
        return nameOf(member).trim().slice(0, 2).toUpperCase();
    }

    function timeOf(value) {
        if (!value) return '';
        const date = new Date(value);
        const today = new Date();
        return date.toDateString() === today.toDateString()
            ? date.toLocaleTimeString('km-KH', { hour: '2-digit', minute: '2-digit' })
            : date.toLocaleDateString('km-KH', { day: 'numeric', month: 'short' });
    }

    function bubbleTimeOf(value) {
        if (!value) return '';
        try {
            return new Date(value).toLocaleTimeString('km-KH', { hour: '2-digit', minute: '2-digit' });
        } catch {
            return '';
        }
    }

    function dayKey(value) {
        if (!value) return '';
        const d = new Date(value);
        return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    }

    function dateDividerText(value) {
        if (!value) return '';
        const d = new Date(value);
        const today = new Date();
        const yesterday = new Date(today);
        yesterday.setDate(today.getDate() - 1);
        if (d.toDateString() === today.toDateString()) return 'ថ្ងៃនេះ';
        if (d.toDateString() === yesterday.toDateString()) return 'ម្សិលមិញ';
        return d.toLocaleDateString('km-KH', { day: 'numeric', month: 'short', year: 'numeric' });
    }

    function lastSeenText(value) {
        if (memberOnline) return 'សកម្មឥឡូវនេះ';
        if (!value) return realtimeConnected ? 'Offline' : 'កំពុងភ្ជាប់…';
        const elapsed = Date.now() - new Date(value).getTime();
        if (elapsed < 60_000) return 'សកម្មមុននេះបន្តិច';
        if (elapsed < 3_600_000) return `សកម្ម ${Math.floor(elapsed / 60_000)} នាទីមុន`;
        if (elapsed < 86_400_000) return `សកម្ម ${Math.floor(elapsed / 3_600_000)} ម៉ោងមុន`;
        return `សកម្មចុងក្រោយ ${timeOf(value)}`;
    }

    function messageStatus(message) {
        if (message.read_at) return 'បានមើល ✓✓';
        if (message.delivered_at) return 'បានទទួល ✓✓';
        return 'បានផ្ញើ ✓';
    }

    function fileSize(value) {
        const size = Number(value || 0);
        if (size < 1024) return `${size} B`;
        if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
        return `${(size / 1024 / 1024).toFixed(1)} MB`;
    }

    function isImage(message) {
        return String(message?.attachment_type || '').startsWith('image/');
    }

    function isAudio(message) {
        return String(message?.attachment_type || '').startsWith('audio/');
    }

    function baseMime(type) {
        return String(type || '').split(';')[0].trim().toLowerCase();
    }

    function formatDuration(seconds) {
        const mins = Math.floor(seconds / 60);
        const secs = seconds % 60;
        return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
    }

    function playNotificationTone() {
        try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx) return;
            audioContext = audioContext || new Ctx();
            if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
            const now = audioContext.currentTime;
            const osc = audioContext.createOscillator();
            const gain = audioContext.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(660, now);
            osc.frequency.exponentialRampToValueAtTime(880, now + 0.12);
            gain.gain.setValueAtTime(0.05, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
            osc.connect(gain);
            gain.connect(audioContext.destination);
            osc.start(now);
            osc.stop(now + 0.25);
        } catch {
            // Ignore audio restrictions if browser has not unlocked Web Audio yet.
        }
    }

    function canEdit(message) {
        return message.sender_id === currentUser?.id && !message.deleted_at;
    }

    function cleanupRealtime() {
        if (realtimeChannel && supabase) {
            realtimeChannel.untrack().catch(() => {});
            supabase.removeChannel(realtimeChannel).catch(() => {});
        }
        realtimeChannel = null;
        realtimeConnected = false;
        memberOnline = false;
        typing = false;
        clearTimeout(typingTimer);
    }

    function connectRealtime(topic) {
        cleanupRealtime();
        if (!supabase || !topic) return;
        realtimeChannel = supabase.channel(`private-chat:${topic}`, {
            config: {
                private: false,
                broadcast: { self: false, ack: false },
                presence: { key: currentUser?.id }
            }
        });
        realtimeChannel
            .on('broadcast', { event: 'message' }, ({ payload }) => {
                if (payload?.sender_id !== currentUser?.id) {
                    if (!activeConversation?.settings?.muted) playNotificationTone();
                    loadMessages(false);
                }
            })
            .on('broadcast', { event: 'message_update' }, () => loadMessages(false))
            .on('broadcast', { event: 'receipt' }, () => loadMessages(false))
            .on('broadcast', { event: 'block' }, () => loadMessages(false))
            .on('broadcast', { event: 'typing' }, ({ payload }) => {
                if (payload?.user_id === currentUser?.id) return;
                typing = Boolean(payload?.typing);
                clearTimeout(typingTimer);
                if (typing) typingTimer = setTimeout(() => typing = false, 2500);
            })
            .on('presence', { event: 'sync' }, () => {
                const present = Object.values(realtimeChannel?.presenceState() || {}).flat();
                memberOnline = present.some(item => item?.user_id === activeMember?.id);
            })
            .subscribe(async status => {
                realtimeConnected = status === 'SUBSCRIBED';
                if (status === 'SUBSCRIBED') {
                    await realtimeChannel.track({ user_id: currentUser?.id, online_at: new Date().toISOString() }).catch(() => {});
                }
            });
    }

    function sendTyping(isTyping = true) {
        if (!realtimeChannel || !realtimeConnected) return;
        const now = Date.now();
        if (isTyping && now - lastTypingSent < 900) return;
        lastTypingSent = now;
        realtimeChannel.send({
            type: 'broadcast', event: 'typing',
            payload: { user_id: currentUser?.id, typing: isTyping }
        }).catch(() => {});
    }

    function handleComposerInput() {
        sendTyping(Boolean(composer.trim()));
    }

    function urlBase64ToUint8Array(value) {
        const padding = '='.repeat((4 - value.length % 4) % 4);
        const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
        return Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    }

    async function savePushSubscription(subscription) {
        const response = await fetch('/api/subscribe', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
            body: JSON.stringify({ subscription: subscription.toJSON() })
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || 'មិនអាចរក្សាទុក Push Notification បានទេ។');
    }

    async function syncPushSubscription() {
        try {
            const registration = await navigator.serviceWorker.ready;
            const subscription = await registration.pushManager.getSubscription();
            pushEnabled = Boolean(subscription);
            if (subscription) await savePushSubscription(subscription);
        } catch (error) {
            console.warn('Unable to sync push subscription:', error);
        }
    }

    async function enablePushNotifications() {
        if (!pushSupported || pushBusy) return;
        pushBusy = true;
        try {
            const configResponse = await fetch('/api/subscribe', { credentials: 'same-origin', cache: 'no-store' });
            const config = await configResponse.json().catch(() => ({}));
            if (!configResponse.ok || !config.available || !config.public_key) throw new Error('Push Notification មិនទាន់បានកំណត់នៅ Server ទេ។');
            const permission = await Notification.requestPermission();
            pushDenied = permission === 'denied';
            if (permission !== 'granted') throw new Error('សូមអនុញ្ញាត Notification ក្នុង Browser settings។');
            const registration = await navigator.serviceWorker.ready;
            let subscription = await registration.pushManager.getSubscription();
            if (!subscription) subscription = await registration.pushManager.subscribe({
                userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(config.public_key)
            });
            await savePushSubscription(subscription);
            pushEnabled = true;
            errorMessage = '';
        } catch (error) {
            errorMessage = error.message || 'មិនអាចបើក Push Notification បានទេ។';
        } finally {
            pushBusy = false;
        }
    }

    async function loadInstructors() {
        if (instructorsLoaded) return;
        try {
            const response = await fetch('/api/private-chat?instructors=1', { credentials: 'same-origin', cache: 'no-store' });
            const payload = await response.json().catch(() => ({}));
            if (response.ok) {
                instructors = payload.instructors || [];
                instructorsLoaded = true;
            }
        } catch {
            // Non-critical shortcut list.
        }
    }

    async function loadConversations(showLoader = true) {
        if (showLoader) loading = true;
        if (!showArchived) loadInstructors();
        try {
            const response = await fetch(`/api/private-chat${showArchived ? '?archived=1' : ''}`, { credentials: 'same-origin', cache: 'no-store' });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.error || 'មិនអាចទាញយកសារបានទេ។');
            conversations = payload.conversations || [];
            archivedCount = payload.archived_count || 0;
            dispatch('count', payload.unread_count || 0);
            errorMessage = '';
        } catch (error) {
            errorMessage = error.message || 'មិនអាចទាញយកសារបានទេ។';
        } finally {
            loading = false;
        }
    }

    async function toggleArchivedList() {
        showArchived = !showArchived;
        conversations = [];
        await loadConversations();
    }

    function scheduleMemberSearch() {
        clearTimeout(searchTimer);
        const query = memberSearch.trim();
        if (query.length < 2) {
            memberResults = [];
            searching = false;
            return;
        }
        searching = true;
        searchTimer = setTimeout(searchMembers, 350);
    }

    async function searchMembers() {
        try {
            const response = await fetch(`/api/private-chat?search=${encodeURIComponent(memberSearch.trim())}`, { credentials: 'same-origin', cache: 'no-store' });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.error || 'មិនអាចស្វែងរកសមាជិកបានទេ។');
            memberResults = payload.members || [];
        } catch (error) {
            errorMessage = error.message || 'មិនអាចស្វែងរកសមាជិកបានទេ។';
        } finally {
            searching = false;
        }
    }

    async function startChat(member) {
        loading = true;
        try {
            const response = await fetch('/api/private-chat', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
                body: JSON.stringify({ action: 'start', user_id: member.id })
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.error || 'មិនអាចចាប់ផ្ដើម Chat បានទេ។');
            activeConversation = { ...payload.conversation, block_state: payload.block_state || {}, settings: payload.settings || {} };
            activeMember = payload.member;
            memberSearch = '';
            memberResults = [];
            connectRealtime(activeConversation.realtime_topic);
            await loadMessages();
        } catch (error) {
            errorMessage = error.message || 'មិនអាចចាប់ផ្ដើម Chat បានទេ។';
        } finally {
            loading = false;
        }
    }

    async function openConversation(conversation) {
        activeConversation = conversation;
        activeMember = conversation.conversation_type === 'group' ? null : conversation.member;
        groupMembers = [];
        groupMemberCount = conversation.group_member_count || 0;
        groupCourse = null;
        canPost = true;
        canManageGroup = false;
        canDeleteGroup = false;
        connectRealtime(conversation.realtime_topic);
        await loadMessages();
    }

    function mergeMessages(existing, incoming) {
        const map = new Map(existing.map(message => [message.id, message]));
        for (const message of incoming) map.set(message.id, message);
        return [...map.values()].sort((left, right) => new Date(left.created_at) - new Date(right.created_at));
    }

    async function loadMessages(showLoader = true, older = false) {
        if (!activeConversation?.id || loadingOlder) return;
        if (older) loadingOlder = true;
        else if (showLoader) loading = true;
        const previousLast = messages.at(-1)?.id;
        const previousHeight = listElement?.scrollHeight || 0;
        try {
            const before = older && messages[0]?.created_at ? `&before=${encodeURIComponent(messages[0].created_at)}` : '';
            const response = await fetch(`/api/private-chat?conversation_id=${encodeURIComponent(activeConversation.id)}&limit=50${before}`, { credentials: 'same-origin', cache: 'no-store' });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.error || 'មិនអាចទាញយកសារបានទេ។');
            if (older) messages = mergeMessages(payload.messages || [], messages);
            else if (showLoader) messages = payload.messages || [];
            else messages = mergeMessages(messages, payload.messages || []);
            if (payload.member) activeMember = payload.member;
            pinnedMessage = payload.pinned_message || null;
            if (payload.conversation?.conversation_type === 'group') {
                groupMembers = payload.group_members || [];
                groupMemberCount = payload.group_member_count ?? groupMembers.length;
                groupCourse = payload.course || null;
                canPost = payload.can_post ?? true;
                canManageGroup = Boolean(payload.can_manage_group);
                canDeleteGroup = Boolean(payload.can_delete_group);
                conversations = conversations.map(item => item.id === activeConversation.id ? { ...item, unread_count: 0, group_member_count: groupMemberCount } : item);
                dispatch('count', conversations.reduce((total, item) => total + Number(item.unread_count || 0), 0));
            }
            activeConversation = {
                ...activeConversation, ...(payload.conversation || {}),
                block_state: payload.block_state || activeConversation.block_state || {},
                settings: payload.settings || activeConversation.settings || {}
            };
            if (older || showLoader) hasMore = Boolean(payload.has_more);
            if (!isGroupConv) await markRead();
            await tick();
            if (older && listElement) listElement.scrollTop = listElement.scrollHeight - previousHeight;
            else if (showLoader || previousLast !== messages.at(-1)?.id) listElement?.scrollTo({ top: listElement.scrollHeight, behavior: showLoader ? 'auto' : 'smooth' });
        } catch (error) {
            errorMessage = error.message || 'មិនអាចទាញយកសារបានទេ។';
        } finally {
            loading = false;
            loadingOlder = false;
        }
    }

    async function markRead() {
        if (!activeConversation?.id || !messages.some(message => message.sender_id !== currentUser?.id && !message.read_at)) return;
        const response = await fetch('/api/private-chat', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
            body: JSON.stringify({ action: 'mark_read', conversation_id: activeConversation.id })
        });
        if (response.ok) {
            const now = new Date().toISOString();
            messages = messages.map(message => message.sender_id !== currentUser?.id && !message.read_at ? { ...message, read_at: now } : message);
            conversations = conversations.map(item => item.id === activeConversation.id ? { ...item, unread_count: 0 } : item);
            dispatch('count', conversations.reduce((total, item) => total + Number(item.unread_count || 0), 0));
        }
    }

    function handleFileObject(file) {
        if (!file) return;
        const normalizedMime = baseMime(file.type);
        if (!allowedFileTypes.has(normalizedMime)) {
            errorMessage = 'អនុញ្ញាតតែរូបភាព សំឡេង PDF Word Excel PowerPoint និង TXT ប៉ុណ្ណោះ។';
            if (fileInput) fileInput.value = '';
            return;
        }
        if (file.size > maxFileSize) {
            errorMessage = 'ឯកសារត្រូវមានទំហំមិនលើស 10MB។';
            if (fileInput) fileInput.value = '';
            return;
        }
        selectedFile = file;
        editingMessage = null;
        errorMessage = '';
    }

    function chooseFile(event) {
        handleFileObject(event.currentTarget.files?.[0] || null);
    }

    function handlePaste(event) {
        if (editingMessage) return;
        const items = event.clipboardData?.items || [];
        for (const item of items) {
            if (item.kind === 'file') {
                const file = item.getAsFile();
                if (file) {
                    event.preventDefault();
                    const ext = baseMime(file.type).split('/')[1] || 'png';
                    const namedFile = file.name && file.name !== 'image.png'
                        ? file
                        : new File([file], `pasted-${Date.now()}.${ext}`, { type: baseMime(file.type) });
                    handleFileObject(namedFile);
                    return;
                }
            }
        }
    }

    function handleDrop(event) {
        dragOver = false;
        if (editingMessage || !activeConversation || !canPost || activeConversation.block_state?.blocked_by_me || activeConversation.block_state?.blocked_by_member) return;
        const file = event.dataTransfer?.files?.[0];
        if (file) handleFileObject(file);
    }

    function stopVoiceStream(discard = true) {
        clearInterval(recordingTimer);
        if (mediaRecorder && mediaRecorder.state !== 'inactive') {
            try {
                if (discard) mediaRecorder.onstop = null;
                mediaRecorder.stop();
            } catch {}
        }
        mediaStream?.getTracks().forEach(track => track.stop());
        mediaStream = null;
        mediaRecorder = null;
        recording = false;
        recordingSeconds = 0;
        if (discard) recordingChunks = [];
    }

    async function startVoiceRecording() {
        if (recording || sending || editingMessage || !activeConversation?.id) return;
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            errorMessage = 'កម្មវិធីរុករកនេះមិនគាំទ្រការថតសំឡេងទេ។';
            return;
        }
        try {
            mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
            const mimeType = preferredTypes.find(t => MediaRecorder.isTypeSupported?.(t)) || '';
            mediaRecorder = mimeType ? new MediaRecorder(mediaStream, { mimeType }) : new MediaRecorder(mediaStream);
            recordingChunks = [];
            recordingSeconds = 0;
            recording = true;
            errorMessage = '';

            mediaRecorder.ondataavailable = event => {
                if (event.data && event.data.size > 0) recordingChunks.push(event.data);
            };
            mediaRecorder.start(250);
            recordingTimer = setInterval(() => {
                recordingSeconds += 1;
                if (recordingSeconds >= 120) finishVoiceRecording(true);
            }, 1000);
        } catch {
            stopVoiceStream(true);
            errorMessage = 'សូមអនុញ្ញាត Microphone ដើម្បីថតសារសំឡេង។';
        }
    }

    async function finishVoiceRecording(sendNow = true) {
        if (!mediaRecorder || !recording) return;
        const recorder = mediaRecorder;
        const mime = baseMime(recorder.mimeType || 'audio/webm') || 'audio/webm';
        const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
        clearInterval(recordingTimer);
        await new Promise(resolve => {
            recorder.onstop = resolve;
            try { recorder.stop(); } catch { resolve(); }
        });
        mediaStream?.getTracks().forEach(track => track.stop());
        mediaStream = null;
        mediaRecorder = null;
        recording = false;
        recordingSeconds = 0;

        if (!sendNow || recordingChunks.length === 0) {
            recordingChunks = [];
            return;
        }
        const blob = new Blob(recordingChunks, { type: mime });
        recordingChunks = [];
        if (blob.size < 100) return;
        const voiceFile = new File([blob], `voice-${Date.now()}.${ext}`, { type: mime });
        selectedFile = voiceFile;
        editingMessage = null;
        await sendMessage();
    }

    async function copyMessageText(message) {
        if (!message?.body) return;
        try {
            await navigator.clipboard.writeText(message.body);
            successMessage = 'បានចម្លងខ្លឹមសាររួចរាល់។';
            setTimeout(() => { if (successMessage === 'បានចម្លងខ្លឹមសាររួចរាល់។') successMessage = ''; }, 2000);
        } catch {
            errorMessage = 'មិនអាចចម្លងសារបានទេ។';
        }
    }

    async function togglePinMessage(message) {
        if (!activeConversation?.id) return;
        const nextId = pinnedMessage?.id === message?.id ? null : message?.id;
        try {
            const response = await fetch('/api/private-chat', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
                body: JSON.stringify({ action: 'pin_message', conversation_id: activeConversation.id, message_id: nextId })
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.error || 'មិនអាច Pin សារបានទេ។');
            pinnedMessage = payload.pinned_message || null;
        } catch (error) {
            errorMessage = error.message || 'មិនអាច Pin សារបានទេ។';
        }
    }

    function scrollToMessage(messageId) {
        if (!messageId || !listElement) return;
        const target = listElement.querySelector(`[data-message-id="${messageId}"]`);
        if (target) {
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }

    function scheduleChatSearch() {
        clearTimeout(chatSearchTimer);
        const q = chatSearchQuery.trim();
        if (q.length < 2) {
            chatSearchResults = [];
            searchingChat = false;
            return;
        }
        searchingChat = true;
        chatSearchTimer = setTimeout(runChatSearch, 300);
    }

    async function runChatSearch() {
        if (!activeConversation?.id) return;
        try {
            const response = await fetch(`/api/private-chat?conversation_id=${encodeURIComponent(activeConversation.id)}&q=${encodeURIComponent(chatSearchQuery.trim())}`, { credentials: 'same-origin', cache: 'no-store' });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.error || 'មិនអាចស្វែងរកសារបានទេ។');
            chatSearchResults = payload.messages || [];
        } catch (error) {
            errorMessage = error.message || 'មិនអាចស្វែងរកសារបានទេ។';
        } finally {
            searchingChat = false;
        }
    }

    async function openMediaDrawer() {
        if (!activeConversation?.id) return;
        showMediaDrawer = true;
        showSafetyMenu = false;
        mediaLoading = true;
        try {
            const response = await fetch(`/api/private-chat?conversation_id=${encodeURIComponent(activeConversation.id)}&media=1`, { credentials: 'same-origin', cache: 'no-store' });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.error || 'មិនអាចទាញឯកសាររួមបានទេ។');
            sharedMedia = payload.media || [];
        } catch (error) {
            errorMessage = error.message || 'មិនអាចទាញឯកសាររួមបានទេ។';
        } finally {
            mediaLoading = false;
        }
    }

    function clearComposerContext() {
        replyTo = null;
        editingMessage = null;
        selectedFile = null;
        if (fileInput) fileInput.value = '';
    }

    function beginReply(message) {
        replyTo = message;
        editingMessage = null;
    }

    function beginEdit(message) {
        editingMessage = message;
        replyTo = null;
        selectedFile = null;
        composer = message.body || '';
    }

    async function sendMessage() {
        const text = composer.trim();
        if ((!text && !selectedFile) || sending || !activeConversation?.id) return;
        sending = true;
        try {
            let response;
            if (editingMessage) {
                response = await fetch('/api/private-chat', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
                    body: JSON.stringify({ action: 'edit', conversation_id: activeConversation.id, message_id: editingMessage.id, body: text })
                });
            } else if (selectedFile) {
                const form = new FormData();
                form.append('action', 'send');
                form.append('conversation_id', activeConversation.id);
                form.append('body', text);
                if (replyTo?.id) form.append('reply_to_id', replyTo.id);
                form.append('file', selectedFile);
                response = await fetch('/api/private-chat', { method: 'POST', credentials: 'same-origin', body: form });
            } else {
                response = await fetch('/api/private-chat', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
                    body: JSON.stringify({ action: 'send', conversation_id: activeConversation.id, body: text, reply_to_id: replyTo?.id || null })
                });
            }
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.error || 'មិនអាចផ្ញើសារបានទេ។');
            messages = mergeMessages(messages, [payload.message]);
            composer = '';
            clearComposerContext();
            sendTyping(false);
            errorMessage = '';
            await tick();
            listElement?.scrollTo({ top: listElement.scrollHeight, behavior: 'smooth' });
        } catch (error) {
            errorMessage = error.message || 'មិនអាចផ្ញើសារបានទេ។';
        } finally {
            sending = false;
        }
    }

    async function deleteMessage(message) {
        if (!confirm('លុបសារនេះមែនទេ?')) return;
        try {
            const response = await fetch('/api/private-chat', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
                body: JSON.stringify({ action: 'delete', conversation_id: activeConversation.id, message_id: message.id })
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.error || 'មិនអាចលុបសារបានទេ។');
            messages = mergeMessages(messages, [payload.message]);
        } catch (error) {
            errorMessage = error.message || 'មិនអាចលុបសារបានទេ។';
        }
    }

    async function reactToMessage(message, emoji) {
        try {
            const response = await fetch('/api/private-chat', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
                body: JSON.stringify({ action: 'react', conversation_id: activeConversation.id, message_id: message.id, emoji })
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.error || 'មិនអាចដាក់ Reaction បានទេ។');
            await loadMessages(false);
        } catch (error) {
            errorMessage = error.message || 'មិនអាចដាក់ Reaction បានទេ។';
        }
    }

    async function updateSetting(action, enabled) {
        if (!activeConversation?.id || safetyBusy) return;
        safetyBusy = true;
        try {
            const response = await fetch('/api/private-chat', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
                body: JSON.stringify({ action, conversation_id: activeConversation.id, enabled })
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.error || 'មិនអាចកែការកំណត់បានទេ។');
            activeConversation = { ...activeConversation, settings: payload.settings || {} };
            showSafetyMenu = false;
            if (action === 'set_archive') backToList();
        } catch (error) {
            errorMessage = error.message || 'មិនអាចកែការកំណត់បានទេ។';
        } finally {
            safetyBusy = false;
        }
    }

    async function updateBlock(action) {
        if (!activeConversation?.id || safetyBusy) return;
        const label = action === 'block' ? `បិទការទាក់ទងពី ${nameOf(activeMember)}?` : `បើកការទាក់ទងជាមួយ ${nameOf(activeMember)} វិញ?`;
        if (!confirm(label)) return;
        safetyBusy = true;
        try {
            const response = await fetch('/api/private-chat', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
                body: JSON.stringify({ action, conversation_id: activeConversation.id })
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.error || 'មិនអាចកែស្ថានភាព Block បានទេ។');
            activeConversation = { ...activeConversation, block_state: payload.block_state || {} };
            showSafetyMenu = false;
        } catch (error) {
            errorMessage = error.message || 'មិនអាចកែស្ថានភាព Block បានទេ។';
        } finally {
            safetyBusy = false;
        }
    }

    async function submitReport() {
        if (!activeConversation?.id || safetyBusy) return;
        safetyBusy = true;
        try {
            const response = await fetch('/api/private-chat', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
                body: JSON.stringify({ action: 'report', conversation_id: activeConversation.id, reason: reportReason, details: reportDetails.trim() })
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.error || 'មិនអាចផ្ញើ Report បានទេ។');
            showReportForm = false;
            reportReason = 'spam';
            reportDetails = '';
            successMessage = 'បានផ្ញើ Report ទៅអ្នកគ្រប់គ្រងរួចហើយ។';
        } catch (error) {
            errorMessage = error.message || 'មិនអាចផ្ញើ Report បានទេ។';
        } finally {
            safetyBusy = false;
        }
    }

    function resetActiveConversation() {
        sendTyping(false);
        stopVoiceStream(true);
        cleanupRealtime();
        activeConversation = null;
        activeMember = null;
        pinnedMessage = null;
        groupMembers = [];
        groupMemberCount = 0;
        groupCourse = null;
        canPost = true;
        canManageGroup = false;
        canDeleteGroup = false;
        showGroupInfo = false;
        showCreateGroup = false;
        messages = [];
        composer = '';
        hasMore = false;
        activeMessageMenuId = null;
        showSafetyMenu = false;
        showChatSearch = false;
        chatSearchQuery = '';
        chatSearchResults = [];
        showMediaDrawer = false;
        sharedMedia = [];
        dragOver = false;
        clearComposerContext();
    }

    function handleGroupCreated(event) {
        const payload = event.detail;
        showCreateGroup = false;
        if (!payload?.conversation) return;
        activeConversation = {
            ...payload.conversation,
            group_member_count: payload.group_member_count || 1,
            block_state: payload.block_state || {},
            settings: payload.settings || {}
        };
        activeMember = null;
        groupMembers = payload.group_members || [];
        groupMemberCount = payload.group_member_count || groupMembers.length;
        groupCourse = payload.course || null;
        canPost = payload.can_post ?? true;
        canManageGroup = Boolean(payload.can_manage_group);
        canDeleteGroup = Boolean(payload.can_delete_group);
        connectRealtime(activeConversation.realtime_topic);
        loadMessages();
        loadConversations(false);
    }

    function handleGroupUpdated(event) {
        const payload = event.detail;
        if (payload?.conversation) {
            activeConversation = { ...activeConversation, ...payload.conversation };
            if (payload.can_post !== undefined) canPost = Boolean(payload.can_post);
        }
        if (payload?.group_members) groupMembers = payload.group_members;
        if (payload?.group_member_count !== undefined) groupMemberCount = payload.group_member_count;
        if (payload?.course !== undefined) groupCourse = payload.course;
    }

    function backToList() {
        resetActiveConversation();
        loadConversations(false);
    }
</script>

<svelte:window on:click={() => { activeMessageMenuId = null; showSafetyMenu = false; }} />

{#if open}
    <div class="fixed inset-0 z-[105]">
        <button class="absolute inset-0 border-0 bg-slate-950/45 backdrop-blur-[1px]" on:click={() => dispatch('close')} aria-label="បិទ Private Chat"></button>
        <div class="absolute right-0 top-0 flex h-full w-full max-w-[430px] flex-col bg-white shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="private-chat-title">
            <header class="relative flex shrink-0 items-center gap-3 bg-gradient-to-r from-blue-700 via-blue-600 to-sky-600 px-4 py-3 text-white shadow-sm">
                {#if activeConversation}
                    <button class="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/15 transition hover:bg-white/25" on:click={backToList} aria-label="ត្រឡប់ក្រោយ">
                        <ArrowLeftIcon size={17} />
                    </button>
                    {#if isGroupConv}
                        <button
                            class="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-indigo-500/40 text-white ring-2 ring-white/30 transition hover:bg-indigo-500/60"
                            on:click={() => showGroupInfo = true}
                            aria-label="ព័ត៌មានក្រុម"
                        >
                            <UsersIcon size={19} />
                        </button>
                    {:else}
                        <div class="relative grid h-10 w-10 shrink-0 place-items-center overflow-visible rounded-full bg-white/20 text-xs font-extrabold">
                            <div class="h-full w-full overflow-hidden rounded-full ring-2 ring-white/30 grid place-items-center">
                                {#if activeMember?.avatar_url}
                                    <img src={activeMember.avatar_url} alt="" class="h-full w-full object-cover" />
                                {:else}
                                    {initials(activeMember)}
                                {/if}
                            </div>
                            {#if memberOnline}
                                <span class="absolute bottom-0 right-0 h-3 w-3 rounded-full bg-emerald-400 ring-2 ring-blue-600" title="កំពុងអនឡាញ"></span>
                            {/if}
                        </div>
                    {/if}
                {:else}
                    <span class="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/15">
                        <MessageCircleIcon size={19} />
                    </span>
                {/if}

                <div class="min-w-0 flex-1">
                    {#if isGroupConv}
                        <button class="block w-full text-left" on:click={() => showGroupInfo = true}>
                            <h2 id="private-chat-title" class="flex items-center gap-1 truncate text-sm font-extrabold tracking-tight">
                                <span class="truncate">{activeConversation.group_name}</span>
                                {#if activeConversation.announcement_only}<LockIcon size={12} class="shrink-0 text-amber-200" />{/if}
                            </h2>
                            <p class="truncate text-[11px] font-medium text-blue-100">
                                {groupMemberCount} សមាជិក{activeConversation.announcement_only ? ' · ក្រុមប្រកាសដំណឹង' : ''}
                            </p>
                        </button>
                    {:else}
                        <h2 id="private-chat-title" class="truncate text-sm font-extrabold tracking-tight">
                            {activeMember ? nameOf(activeMember) : 'ការជជែកឯកជន'}
                        </h2>
                        <p class="truncate text-[11px] font-medium text-blue-100">
                            {#if activeMember && typing}
                                <span class="text-emerald-200 font-bold">កំពុងវាយសារ…</span>
                            {:else if activeMember}
                                {lastSeenText(activeMember.last_seen_at)}
                            {:else}
                                ស្វែងរក និងផ្ញើសារទៅសមាជិក
                            {/if}
                        </p>
                    {/if}
                </div>

                {#if !activeConversation && isSiteAdmin}
                    <button
                        class="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-white px-2.5 text-[11px] font-extrabold text-blue-700 shadow-sm transition hover:bg-blue-50"
                        on:click={() => showCreateGroup = true}
                        title="បង្កើតក្រុមឆាតថ្មី"
                    >
                        <PlusIcon size={14} /> បង្កើតក្រុម
                    </button>
                {/if}

                {#if activeConversation}
                    {#if isGroupConv}
                        <button
                            class="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/15 transition hover:bg-white/25"
                            on:click={() => showGroupInfo = true}
                            aria-label="សមាជិកក្រុម"
                            title="សមាជិក & ការកំណត់ក្រុម"
                        >
                            <UsersIcon size={16} />
                        </button>
                    {/if}
                    <button
                        class="grid h-8 w-8 shrink-0 place-items-center rounded-full transition {showChatSearch ? 'bg-white text-blue-700' : 'bg-white/15 hover:bg-white/25'}"
                        on:click={() => { showChatSearch = !showChatSearch; if (!showChatSearch) { chatSearchQuery = ''; chatSearchResults = []; } }}
                        aria-label="ស្វែងរកសារ"
                        title="ស្វែងរកសារក្នុងការសន្ទនា"
                    >
                        <SearchIcon size={16} />
                    </button>
                    <div class="relative shrink-0">
                        <button
                            class="grid h-8 w-8 place-items-center rounded-full bg-white/15 transition hover:bg-white/25"
                            on:click|stopPropagation={() => showSafetyMenu = !showSafetyMenu}
                            aria-label="ការកំណត់ Chat"
                        >
                            <MoreVerticalIcon size={17} />
                        </button>
                        {#if showSafetyMenu}
                            <div
                                class="absolute right-0 top-10 z-30 w-56 overflow-hidden rounded-2xl border border-slate-200 bg-white py-1.5 text-xs font-bold text-slate-700 shadow-xl"
                                on:click|stopPropagation
                            >
                                {#if isGroupConv}
                                    <button class="flex w-full items-center gap-2.5 px-3.5 py-2 text-left hover:bg-slate-50" on:click={() => { showGroupInfo = true; showSafetyMenu = false; }}>
                                        <UsersIcon size={14} class="text-indigo-600" /> ព័ត៌មាន & សមាជិកក្រុម
                                    </button>
                                {/if}
                                <button class="flex w-full items-center gap-2.5 px-3.5 py-2 text-left hover:bg-slate-50" on:click={openMediaDrawer}>
                                    <FolderOpenIcon size={14} class="text-blue-600" /> រូបភាព & ឯកសាររួម
                                </button>
                                <button class="flex w-full items-center gap-2.5 px-3.5 py-2 text-left hover:bg-slate-50" on:click={() => updateSetting('set_mute', !activeConversation.settings?.muted)}>
                                    {#if activeConversation.settings?.muted}<BellIcon size={14} class="text-blue-600" /> បើកការជូនដំណឹង{:else}<BellOffIcon size={14} class="text-slate-500" /> បិទការជូនដំណឹង{/if}
                                </button>
                                <button class="flex w-full items-center gap-2.5 px-3.5 py-2 text-left hover:bg-slate-50" on:click={() => updateSetting('set_archive', !activeConversation.settings?.archived_at)}>
                                    <ArchiveIcon size={14} class="text-slate-500" /> {activeConversation.settings?.archived_at ? 'យកចេញពី Archive' : 'ដាក់ក្នុង Archive'}
                                </button>
                                {#if !isGroupConv}
                                    <button class="flex w-full items-center gap-2.5 px-3.5 py-2 text-left hover:bg-orange-50 hover:text-orange-700" on:click={() => { showReportForm = true; showSafetyMenu = false; }}>
                                        <FlagIcon size={14} /> រាយការណ៍
                                    </button>
                                    {#if activeConversation.block_state?.blocked_by_me}
                                        <button class="flex w-full items-center gap-2.5 border-t border-slate-100 px-3.5 py-2 text-left text-blue-700 hover:bg-blue-50" on:click={() => updateBlock('unblock')} disabled={safetyBusy}>
                                            <CheckIcon size={14} /> បើកការទាក់ទងវិញ
                                        </button>
                                    {:else}
                                        <button class="flex w-full items-center gap-2.5 border-t border-slate-100 px-3.5 py-2 text-left text-red-600 hover:bg-red-50" on:click={() => updateBlock('block')} disabled={safetyBusy}>
                                            <BanIcon size={14} /> Block សមាជិក
                                        </button>
                                    {/if}
                                {/if}
                            </div>
                        {/if}
                    </div>
                {/if}
                <button class="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/15 transition hover:bg-white/25" on:click={() => dispatch('close')} aria-label="បិទ">
                    <XIcon size={17} />
                </button>
            </header>

            {#if errorMessage}<div class="border-b border-red-200 bg-red-50 px-4 py-2 text-xs font-bold text-red-700">{errorMessage}</div>{/if}
            {#if successMessage}<div class="border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-700">{successMessage}</div>{/if}

            {#if activeConversation}
                {#if showChatSearch}
                    <div class="shrink-0 border-b border-slate-200 bg-slate-50 px-3.5 py-2">
                        <div class="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5">
                            <SearchIcon size={14} class="shrink-0 text-slate-400" />
                            <input
                                bind:value={chatSearchQuery}
                                on:input={scheduleChatSearch}
                                class="min-w-0 flex-1 border-0 bg-transparent text-xs text-slate-800 outline-none placeholder:text-slate-400"
                                placeholder="ស្វែងរកសារ ឬឈ្មោះឯកសារក្នុង Chat..."
                            />
                            {#if searchingChat}<LoaderCircleIcon size={14} class="animate-spin text-blue-600" />{/if}
                            {#if chatSearchQuery}
                                <button class="text-slate-400 hover:text-slate-600" on:click={() => { chatSearchQuery = ''; chatSearchResults = []; }} aria-label="សម្អាត">
                                    <XIcon size={14} />
                                </button>
                            {/if}
                        </div>
                        {#if chatSearchQuery.trim().length >= 2 && !searchingChat}
                            <div class="mt-2 max-h-40 space-y-1 overflow-y-auto">
                                {#if chatSearchResults.length === 0}
                                    <div class="py-2 text-center text-[11px] text-slate-400">រកមិនឃើញសារ</div>
                                {:else}
                                    {#each chatSearchResults as found (found.id)}
                                        <button
                                            class="flex w-full items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 text-left text-xs ring-1 ring-slate-200/70 hover:bg-blue-50"
                                            on:click={() => { showChatSearch = false; scrollToMessage(found.id); }}
                                        >
                                            <span class="min-w-0 flex-1 truncate text-slate-700">{found.body || found.attachment_name}</span>
                                            <span class="shrink-0 text-[10px] text-slate-400">{timeOf(found.created_at)}</span>
                                        </button>
                                    {/each}
                                {/if}
                            </div>
                        {/if}
                    </div>
                {/if}

                {#if pinnedMessage}
                    <div class="flex shrink-0 items-center gap-2 border-b border-amber-200/80 bg-amber-50/90 px-3.5 py-2 text-xs text-amber-900">
                        <PinIcon size={14} class="shrink-0 text-amber-600" />
                        <button class="min-w-0 flex-1 truncate text-left font-semibold hover:underline" on:click={() => scrollToMessage(pinnedMessage.id)}>
                            {pinnedMessage.body || (isAudio(pinnedMessage) ? 'សារសំឡេង' : pinnedMessage.attachment_name || 'សារដែលបាន Pin')}
                        </button>
                        {#if !isGroupConv || canManageGroup}
                            <button class="grid h-6 w-6 shrink-0 place-items-center rounded-full text-amber-700 hover:bg-amber-200/60" on:click={() => togglePinMessage(pinnedMessage)} title="ដក Pin" aria-label="ដក Pin">
                                <PinOffIcon size={13} />
                            </button>
                        {/if}
                    </div>
                {/if}

                <div
                    bind:this={listElement}
                    class="relative flex-1 space-y-1.5 overflow-y-auto bg-[#eef2f6] px-3.5 py-3 {dragOver ? 'ring-2 ring-inset ring-blue-500 bg-blue-50/60' : ''}"
                    role="region"
                    aria-label="ផ្ទាំងសារ"
                    on:dragover|preventDefault={() => dragOver = true}
                    on:dragleave={() => dragOver = false}
                    on:drop|preventDefault={handleDrop}
                >
                    {#if dragOver}
                        <div class="pointer-events-none sticky top-2 z-20 mx-auto w-fit rounded-full bg-blue-600 px-4 py-1.5 text-xs font-bold text-white shadow-lg">
                            ទម្លាក់ឯកសារ ឬរូបភាពនៅទីនេះដើម្បីផ្ញើ
                        </div>
                    {/if}
                    {#if hasMore}
                        <div class="pb-2 text-center">
                            <button class="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-600 shadow-sm hover:bg-slate-50 disabled:opacity-50" on:click={() => loadMessages(false, true)} disabled={loadingOlder}>
                                {#if loadingOlder}<LoaderCircleIcon size={13} class="animate-spin" />{/if}
                                {loadingOlder ? 'កំពុងទាញ…' : 'ទាញសារចាស់បន្ថែម'}
                            </button>
                        </div>
                    {/if}
                    {#if loading && messages.length === 0}
                        <div class="flex h-48 flex-col items-center justify-center gap-2 text-xs text-slate-400">
                            <LoaderCircleIcon size={24} class="animate-spin text-blue-600" />
                            <span>កំពុងផ្ទុកសារ…</span>
                        </div>
                    {:else if messages.length === 0}
                        <div class="flex h-56 flex-col items-center justify-center text-center text-slate-400">
                            <span class="grid h-14 w-14 place-items-center rounded-2xl bg-white text-2xl shadow-sm">{isGroupConv ? '👥' : '👋'}</span>
                            <strong class="mt-3 text-sm text-slate-700">{isGroupConv ? activeConversation.group_name : 'ចាប់ផ្ដើមការសន្ទនា'}</strong>
                            <span class="mt-1 text-xs">{isGroupConv ? 'មិនទាន់មានសារនៅក្នុងក្រុមនេះទេ។' : `ផ្ញើសារដំបូងទៅ ${nameOf(activeMember)}`}</span>
                        </div>
                    {:else}
                        {#each messages as message, index (message.id)}
                            {@const isMine = message.sender_id === currentUser?.id}
                            {@const showDate = index === 0 || dayKey(messages[index - 1]?.created_at) !== dayKey(message.created_at)}
                            {@const sameSenderPrev = !showDate && messages[index - 1]?.sender_id === message.sender_id}
                            {@const activeReacts = (message.reactions || []).filter(r => r.count > 0)}

                            {#if showDate}
                                <div class="py-2 text-center">
                                    <span class="inline-block rounded-full bg-slate-300/60 px-3 py-0.5 text-[10px] font-bold text-slate-600">
                                        {dateDividerText(message.created_at)}
                                    </span>
                                </div>
                            {/if}

                            <div data-message-id={message.id} class="group relative flex items-end gap-1.5 {isMine ? 'justify-end' : 'justify-start'} {sameSenderPrev ? 'mt-0.5' : 'mt-2.5'} {activeReacts.length ? 'mb-3' : ''}">
                                {#if isMine && !message.deleted_at}
                                    <div class="relative flex shrink-0 items-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                                        <button
                                            class="grid h-7 w-7 place-items-center rounded-full text-slate-400 hover:bg-white hover:text-slate-700"
                                            on:click|stopPropagation={() => activeMessageMenuId = activeMessageMenuId === message.id ? null : message.id}
                                            aria-label="សកម្មភាពសារ"
                                        >
                                            <SmilePlusIcon size={15} />
                                        </button>
                                        {#if activeMessageMenuId === message.id}
                                            <div
                                                class="absolute bottom-8 right-0 z-30 flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-1 shadow-xl"
                                                on:click|stopPropagation
                                            >
                                                {#each reactionOptions as emoji}
                                                    <button class="grid h-7 w-7 place-items-center rounded-full text-base transition hover:scale-110 hover:bg-blue-50" on:click={() => { activeMessageMenuId = null; reactToMessage(message, emoji); }}>{emoji}</button>
                                                {/each}
                                                <span class="mx-0.5 h-4 w-px bg-slate-200"></span>
                                                {#if canPost}
                                                    <button class="grid h-7 w-7 place-items-center rounded-full text-slate-600 hover:bg-slate-100" title="ឆ្លើយតប" on:click={() => { activeMessageMenuId = null; beginReply(message); }}><ReplyIcon size={14} /></button>
                                                {/if}
                                                {#if message.body}
                                                    <button class="grid h-7 w-7 place-items-center rounded-full text-slate-600 hover:bg-slate-100" title="ចម្លង" on:click={() => { activeMessageMenuId = null; copyMessageText(message); }}><CopyIcon size={13} /></button>
                                                {/if}
                                                {#if !isGroupConv || canManageGroup}
                                                    <button class="grid h-7 w-7 place-items-center rounded-full {pinnedMessage?.id === message.id ? 'text-amber-600 bg-amber-50' : 'text-slate-600 hover:bg-slate-100'}" title={pinnedMessage?.id === message.id ? 'ដក Pin' : 'Pin សារ'} on:click={() => { activeMessageMenuId = null; togglePinMessage(message); }}><PinIcon size={13} /></button>
                                                {/if}
                                                {#if canEdit(message)}
                                                    <button class="grid h-7 w-7 place-items-center rounded-full text-blue-600 hover:bg-blue-50" title="កែសារ" on:click={() => { activeMessageMenuId = null; beginEdit(message); }}><PencilIcon size={13} /></button>
                                                {/if}
                                                <button class="grid h-7 w-7 place-items-center rounded-full text-red-500 hover:bg-red-50" title="លុប" on:click={() => { activeMessageMenuId = null; deleteMessage(message); }}><Trash2Icon size={13} /></button>
                                            </div>
                                        {/if}
                                    </div>
                                {/if}

                                <div class="relative max-w-[80%]">
                                    {#if isGroupConv && !isMine && !sameSenderPrev && !message.deleted_at}
                                        <div class="mb-1 flex items-center gap-1.5 px-1 text-[11px] font-bold text-slate-600">
                                            <span>{nameOf(message.sender)}</span>
                                            {#if ['admin', 'owner'].includes(message.sender?.role)}
                                                <span class="rounded-full bg-blue-100 px-1.5 py-0 text-[9.5px] font-extrabold text-blue-700">Admin</span>
                                            {/if}
                                        </div>
                                    {/if}
                                    <div
                                        class="rounded-2xl px-3.5 py-2 shadow-sm {isMine
                                            ? 'rounded-br-sm bg-gradient-to-br from-blue-600 to-indigo-600 text-white'
                                            : 'rounded-bl-sm border border-slate-200/70 bg-white text-slate-800'}"
                                    >
                                        {#if message.reply_to}
                                            <div class="mb-2 rounded-xl border-l-4 px-2.5 py-1.5 text-[11px] {isMine ? 'border-sky-200 bg-white/15 text-blue-50' : 'border-blue-500 bg-slate-100 text-slate-600'}">
                                                {#if isGroupConv && message.reply_to.sender_name && !message.reply_to.deleted}
                                                    <strong class="mr-1">{message.reply_to.sender_name}:</strong>
                                                {/if}
                                                {message.reply_to.deleted ? 'សារដែលបានលុប' : (message.reply_to.body || `📎 ${message.reply_to.attachment_name || 'ឯកសារ'}`)}
                                            </div>
                                        {/if}

                                        {#if message.deleted_at}
                                            <p class="text-xs italic opacity-70">សារនេះត្រូវបានលុប</p>
                                        {:else}
                                            {#if message.attachment_url}
                                                {#if isImage(message)}
                                                    <button type="button" class="mb-1.5 block w-full overflow-hidden rounded-xl" on:click={() => previewImageUrl = message.attachment_url}>
                                                        <img src={message.attachment_url} alt={message.attachment_name || 'រូបភាព'} class="max-h-60 w-full rounded-xl object-cover" loading="lazy" />
                                                    </button>
                                                {:else if isAudio(message)}
                                                    <div class="mb-1.5 flex flex-col gap-1 rounded-xl p-2 {isMine ? 'bg-white/15' : 'bg-slate-100'}">
                                                        <div class="flex items-center gap-1.5 text-[11px] font-bold {isMine ? 'text-blue-50' : 'text-slate-600'}">
                                                            <MicIcon size={13} /> សារសំឡេង ({fileSize(message.attachment_size)})
                                                        </div>
                                                        <audio controls preload="metadata" src={message.attachment_url} class="h-8 w-56 max-w-full"></audio>
                                                    </div>
                                                {:else}
                                                    <a href={message.attachment_url} target="_blank" rel="noopener" class="mb-1.5 flex items-center gap-2.5 rounded-xl p-2 text-xs font-bold transition {isMine ? 'bg-white/15 text-white hover:bg-white/25' : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'}">
                                                        <span class="grid h-8 w-8 shrink-0 place-items-center rounded-lg {isMine ? 'bg-white/20' : 'bg-blue-100 text-blue-600'}">
                                                            <FileTextIcon size={16} />
                                                        </span>
                                                        <span class="min-w-0 flex-1 break-all">
                                                            {message.attachment_name}
                                                            <small class="block font-normal opacity-75">{fileSize(message.attachment_size)}</small>
                                                        </span>
                                                    </a>
                                                {/if}
                                            {/if}
                                            {#if message.body}
                                                <p class="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed">{message.body}</p>
                                            {/if}
                                        {/if}

                                        <div class="mt-1 flex items-center justify-end gap-1 text-[10px] {isMine ? 'text-blue-100/80' : 'text-slate-400'}">
                                            <span>{bubbleTimeOf(message.created_at)}</span>
                                            {#if message.edited_at && !message.deleted_at}<span>· បានកែ</span>{/if}
                                            {#if !isGroupConv && isMine && !message.deleted_at}
                                                {#if message.read_at}
                                                    <CheckCheckIcon size={13} class="text-sky-200" aria-label="បានមើល" />
                                                {:else if message.delivered_at}
                                                    <CheckCheckIcon size={13} class="opacity-70" aria-label="បានទទួល" />
                                                {:else}
                                                    <CheckIcon size={12} class="opacity-70" aria-label="បានផ្ញើ" />
                                                {/if}
                                            {/if}
                                        </div>
                                    </div>

                                    {#if !message.deleted_at && activeReacts.length > 0}
                                        <div class="absolute -bottom-3 {isMine ? 'right-2' : 'left-2'} flex items-center gap-1">
                                            {#each activeReacts as reaction (reaction.emoji)}
                                                <button
                                                    class="inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px] font-bold shadow-sm transition {reaction.reacted_by_me ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600'}"
                                                    on:click={() => reactToMessage(message, reaction.emoji)}
                                                >
                                                    <span>{reaction.emoji}</span>
                                                    {#if reaction.count > 1}<span>{reaction.count}</span>{/if}
                                                </button>
                                            {/each}
                                        </div>
                                    {/if}
                                </div>

                                {#if !isMine && !message.deleted_at}
                                    <div class="relative flex shrink-0 items-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                                        <button
                                            class="grid h-7 w-7 place-items-center rounded-full text-slate-400 hover:bg-white hover:text-slate-700"
                                            on:click|stopPropagation={() => activeMessageMenuId = activeMessageMenuId === message.id ? null : message.id}
                                            aria-label="សកម្មភាពសារ"
                                        >
                                            <SmilePlusIcon size={15} />
                                        </button>
                                        {#if activeMessageMenuId === message.id}
                                            <div
                                                class="absolute bottom-8 left-0 z-30 flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-1 shadow-xl"
                                                on:click|stopPropagation
                                            >
                                                {#each reactionOptions as emoji}
                                                    <button class="grid h-7 w-7 place-items-center rounded-full text-base transition hover:scale-110 hover:bg-blue-50" on:click={() => { activeMessageMenuId = null; reactToMessage(message, emoji); }}>{emoji}</button>
                                                {/each}
                                                <span class="mx-0.5 h-4 w-px bg-slate-200"></span>
                                                {#if canPost}
                                                    <button class="grid h-7 w-7 place-items-center rounded-full text-slate-600 hover:bg-slate-100" title="ឆ្លើយតប" on:click={() => { activeMessageMenuId = null; beginReply(message); }}><ReplyIcon size={14} /></button>
                                                {/if}
                                                {#if message.body}
                                                    <button class="grid h-7 w-7 place-items-center rounded-full text-slate-600 hover:bg-slate-100" title="ចម្លង" on:click={() => { activeMessageMenuId = null; copyMessageText(message); }}><CopyIcon size={13} /></button>
                                                {/if}
                                                {#if !isGroupConv || canManageGroup}
                                                    <button class="grid h-7 w-7 place-items-center rounded-full {pinnedMessage?.id === message.id ? 'text-amber-600 bg-amber-50' : 'text-slate-600 hover:bg-slate-100'}" title={pinnedMessage?.id === message.id ? 'ដក Pin' : 'Pin សារ'} on:click={() => { activeMessageMenuId = null; togglePinMessage(message); }}><PinIcon size={13} /></button>
                                                {/if}
                                                {#if isGroupConv && canManageGroup}
                                                    <button class="grid h-7 w-7 place-items-center rounded-full text-red-500 hover:bg-red-50" title="លុប (Admin)" on:click={() => { activeMessageMenuId = null; deleteMessage(message); }}><Trash2Icon size={13} /></button>
                                                {/if}
                                            </div>
                                        {/if}
                                    </div>
                                {/if}
                            </div>
                        {/each}
                    {/if}
                </div>

                <div class="shrink-0 border-t border-slate-200 bg-white px-3 pb-2.5 pt-2">
                    {#if isGroupConv && !canPost}
                        <div class="flex items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-center text-xs font-bold text-amber-800">
                            <LockIcon size={14} class="shrink-0" /> ក្រុមនេះអនុញ្ញាតឱ្យតែ Admin ផ្ញើសារ និងប្រកាសដំណឹងប៉ុណ្ណោះ។
                        </div>
                    {:else if activeConversation.block_state?.blocked_by_me}
                        <div class="rounded-xl border border-red-200 bg-red-50 p-3 text-center text-xs font-bold text-red-700">
                            អ្នកបាន Block សមាជិកនេះ។ <button class="ml-1 underline" on:click={() => updateBlock('unblock')}>បើកវិញ</button>
                        </div>
                    {:else if activeConversation.block_state?.blocked_by_member}
                        <div class="rounded-xl border border-slate-200 bg-slate-100 p-3 text-center text-xs font-bold text-slate-600">មិនអាចផ្ញើសារក្នុងការសន្ទនានេះបានទេ។</div>
                    {:else}
                        {#if typing}<div class="mb-1.5 px-1 text-[11px] font-bold text-blue-600">{nameOf(activeMember)} កំពុងវាយសារ…</div>{/if}
                        {#if replyTo || editingMessage || selectedFile}
                            <div class="mb-2 flex items-center gap-2.5 rounded-xl border-l-4 border-blue-500 bg-slate-100 px-3 py-2 text-xs text-slate-700">
                                {#if selectedFilePreview}
                                    <img src={selectedFilePreview} alt="" class="h-9 w-9 shrink-0 rounded-lg object-cover" />
                                {/if}
                                <span class="min-w-0 flex-1 truncate font-medium">
                                    {editingMessage
                                        ? 'កំពុងកែសារ'
                                        : replyTo
                                            ? `ឆ្លើយតប៖ ${replyTo.body || replyTo.attachment_name || 'ឯកសារ'}`
                                            : `${selectedFile?.name} (${fileSize(selectedFile?.size)})`}
                                </span>
                                <button class="grid h-6 w-6 place-items-center rounded-full hover:bg-slate-200" on:click={clearComposerContext} aria-label="បោះបង់">
                                    <XIcon size={14} />
                                </button>
                            </div>
                        {/if}
                        {#if recording}
                            <div class="flex items-center gap-2 rounded-2xl border border-red-200 bg-red-50 px-3 py-2">
                                <span class="h-2.5 w-2.5 animate-pulse rounded-full bg-red-600"></span>
                                <span class="flex-1 text-xs font-extrabold text-red-700">កំពុងថតសំឡេង… {formatDuration(recordingSeconds)}</span>
                                <button
                                    class="grid h-8 w-8 place-items-center rounded-full bg-white text-slate-500 shadow-sm hover:text-red-600"
                                    on:click={() => stopVoiceStream(true)}
                                    title="បោះបង់"
                                    aria-label="បោះបង់សំឡេង"
                                >
                                    <Trash2Icon size={15} />
                                </button>
                                <button
                                    class="inline-flex h-8 items-center gap-1 rounded-full bg-red-600 px-3 text-xs font-bold text-white shadow-sm hover:bg-red-700"
                                    on:click={() => finishVoiceRecording(true)}
                                    aria-label="បញ្ឈប់ និងផ្ញើ"
                                >
                                    <SquareIcon size={12} /> ផ្ញើសំឡេង
                                </button>
                            </div>
                        {:else}
                            <div class="flex items-end gap-2">
                                <label class="grid h-10 w-10 shrink-0 cursor-pointer place-items-center rounded-full bg-slate-100 text-slate-600 transition hover:bg-blue-50 hover:text-blue-600" title="ផ្ញើរូបភាព ឬឯកសារ">
                                    <PaperclipIcon size={18} />
                                    <input bind:this={fileInput} type="file" class="hidden" accept=".jpg,.jpeg,.png,.webp,.gif,.pdf,.txt,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.mp3,.m4a,.wav,.ogg,.webm" on:change={chooseFile} disabled={Boolean(editingMessage)} />
                                </label>
                                <textarea
                                    bind:value={composer}
                                    rows={composer.includes('\n') || composer.length > 55 ? 3 : 1}
                                    maxlength="2000"
                                    placeholder={editingMessage ? 'កែសារ...' : 'សរសេរសារ (Ctrl+V បិទភ្ជាប់រូប)...'}
                                    class="max-h-28 min-h-10 flex-1 resize-none rounded-2xl border border-slate-200 bg-slate-100 px-3.5 py-2 text-[13.5px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/15"
                                    on:input={handleComposerInput}
                                    on:paste={handlePaste}
                                    on:blur={() => sendTyping(false)}
                                    on:keydown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sendMessage(); } }}
                                ></textarea>
                                {#if !composer.trim() && !selectedFile && !editingMessage}
                                    <button
                                        class="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-600 transition hover:bg-red-50 hover:text-red-600"
                                        on:click={startVoiceRecording}
                                        disabled={sending}
                                        title="ផ្ញើសារសំឡេង"
                                        aria-label="ថតសារសំឡេង"
                                    >
                                        <MicIcon size={18} />
                                    </button>
                                {:else}
                                    <button
                                        class="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-sm transition hover:brightness-105 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
                                        on:click={sendMessage}
                                        disabled={(!composer.trim() && !selectedFile) || sending}
                                        aria-label="ផ្ញើសារ"
                                    >
                                        {#if sending}<LoaderCircleIcon size={17} class="animate-spin" />{:else}<SendIcon size={17} />{/if}
                                    </button>
                                {/if}
                            </div>
                        {/if}
                        {#if composer.length > 1500}
                            <div class="mt-1 text-right text-[10px] font-bold text-slate-400">{composer.length}/2000</div>
                        {/if}
                    {/if}
                </div>
            {:else}
                <div class="shrink-0 space-y-2.5 border-b border-slate-200/80 bg-white px-3.5 py-3">
                    <label class="flex items-center gap-2 rounded-full bg-slate-100 px-3.5 py-2 text-slate-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-blue-500/20">
                        <SearchIcon size={15} class="shrink-0" />
                        <input
                            bind:value={memberSearch}
                            on:input={scheduleMemberSearch}
                            class="min-w-0 flex-1 border-0 bg-transparent text-xs text-slate-800 outline-none placeholder:text-slate-400"
                            placeholder="ស្វែងរកឈ្មោះសមាជិកដើម្បីជជែក..."
                        />
                        {#if searching}
                            <LoaderCircleIcon size={14} class="animate-spin text-blue-600" />
                        {:else if memberSearch}
                            <button class="text-slate-400 hover:text-slate-600" on:click={() => { memberSearch = ''; memberResults = []; }} aria-label="សម្អាត">
                                <XIcon size={14} />
                            </button>
                        {/if}
                    </label>

                    {#if memberSearch.trim().length < 2}
                        <div class="grid grid-cols-2 rounded-xl bg-slate-100 p-1 text-xs font-bold">
                            <button
                                class="rounded-lg py-1.5 transition {!showArchived ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}"
                                on:click={() => { if (showArchived) toggleArchivedList(); }}
                            >
                                ការសន្ទនា
                            </button>
                            <button
                                class="rounded-lg py-1.5 transition {showArchived ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}"
                                on:click={() => { if (!showArchived) toggleArchivedList(); }}
                            >
                                Archive{archivedCount ? ` (${archivedCount})` : ''}
                            </button>
                        </div>
                    {/if}
                </div>

                <div class="flex-1 overflow-y-auto bg-slate-50/70 px-3 py-2.5">
                    {#if pushSupported && !pushEnabled}
                        <div class="mb-2.5 flex items-center gap-2.5 rounded-2xl border border-blue-200/70 bg-blue-50/80 px-3 py-2 text-blue-900">
                            <span class="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-blue-100 text-blue-600">
                                <BellIcon size={16} />
                            </span>
                            <div class="min-w-0 flex-1">
                                <strong class="block text-[11px] font-extrabold">បើកការជូនដំណឹង (Push)</strong>
                                <span class="block truncate text-[10px] text-blue-700/80">ទទួលដំណឹងភ្លាមៗពេលមានសារថ្មី</span>
                            </div>
                            <button
                                class="shrink-0 rounded-full bg-blue-600 px-3 py-1 text-[11px] font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50"
                                on:click={enablePushNotifications}
                                disabled={pushBusy || pushDenied}
                            >
                                {#if pushBusy}<LoaderCircleIcon size={12} class="animate-spin" />{:else}បើក{/if}
                            </button>
                        </div>
                    {/if}

                    {#if !showArchived && memberSearch.trim().length < 2 && instructors.length > 0}
                        <div class="mb-3 rounded-2xl border border-slate-200/80 bg-white p-2.5 shadow-sm">
                            <div class="mb-2 flex items-center gap-1.5 text-[11px] font-extrabold text-slate-600">
                                <ShieldCheckIcon size={14} class="text-blue-600" />
                                <span>គ្រូបង្រៀន / Admin ជំនួយការ</span>
                            </div>
                            <div class="flex gap-2 overflow-x-auto pb-1">
                                {#each instructors as staff (staff.id)}
                                    <button
                                        class="flex w-20 shrink-0 flex-col items-center gap-1 rounded-xl p-1.5 text-center transition hover:bg-blue-50"
                                        on:click={() => startChat(staff)}
                                    >
                                        <div class="relative grid h-10 w-10 place-items-center overflow-hidden rounded-full bg-blue-100 text-xs font-extrabold text-blue-700 ring-2 ring-blue-100">
                                            {#if staff.avatar_url}<img src={staff.avatar_url} alt="" class="h-full w-full object-cover" />{:else}{initials(staff)}{/if}
                                        </div>
                                        <span class="w-full truncate text-[10.5px] font-bold text-slate-700">{nameOf(staff)}</span>
                                    </button>
                                {/each}
                            </div>
                        </div>
                    {/if}

                    {#if memberSearch.trim().length >= 2}
                        <div class="mb-2 px-1 text-[11px] font-extrabold uppercase tracking-wide text-slate-400">លទ្ធផលស្វែងរក</div>
                        {#if !searching && memberResults.length === 0}
                            <div class="rounded-2xl bg-white p-6 text-center text-xs text-slate-500 shadow-sm">រកមិនឃើញសមាជិក</div>
                        {:else}
                            <div class="space-y-1.5">
                                {#each memberResults as member (member.id)}
                                    <button class="flex w-full items-center gap-3 rounded-2xl bg-white p-2.5 text-left shadow-sm ring-1 ring-slate-200/60 transition hover:bg-blue-50/60 hover:ring-blue-200" on:click={() => startChat(member)}>
                                        <div class="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-full bg-gradient-to-br from-blue-100 to-sky-100 text-xs font-extrabold text-blue-700">
                                            {#if member.avatar_url}<img src={member.avatar_url} alt="" class="h-full w-full object-cover" />{:else}{initials(member)}{/if}
                                        </div>
                                        <div class="min-w-0 flex-1">
                                            <strong class="block truncate text-[13px] font-bold text-slate-800">{nameOf(member)}</strong>
                                            <span class="text-[11px] text-blue-600 font-semibold">ចុចដើម្បីជជែក</span>
                                        </div>
                                    </button>
                                {/each}
                            </div>
                        {/if}
                    {:else if loading}
                        <div class="flex h-48 items-center justify-center"><LoaderCircleIcon size={24} class="animate-spin text-blue-600" /></div>
                    {:else if conversations.length === 0}
                        <div class="flex h-56 flex-col items-center justify-center text-center text-slate-400">
                            <span class="grid h-14 w-14 place-items-center rounded-2xl bg-white text-blue-500 shadow-sm">
                                <MessageCircleIcon size={26} />
                            </span>
                            <strong class="mt-3 text-sm text-slate-700">{showArchived ? 'មិនមានសារ Archive' : 'មិនទាន់មានការសន្ទនា'}</strong>
                            <span class="mt-1 text-xs">{showArchived ? 'ការសន្ទនាដែលដាក់ Archive នឹងបង្ហាញនៅទីនេះ។' : 'ស្វែងរកឈ្មោះសមាជិកខាងលើដើម្បីចាប់ផ្ដើម។'}</span>
                        </div>
                    {:else}
                        <div class="space-y-1.5">
                            {#each conversations as conversation (conversation.id)}
                                {@const lastMsg = conversation.last_message}
                                {@const hasUnread = Boolean(conversation.unread_count)}
                                {@const itemIsGroup = conversation.conversation_type === 'group'}
                                <button
                                    class="flex w-full items-center gap-3 rounded-2xl p-2.5 text-left transition {hasUnread ? 'bg-blue-50/70 ring-1 ring-blue-200/80 hover:bg-blue-50' : 'bg-white ring-1 ring-slate-200/60 hover:bg-slate-50'}"
                                    on:click={() => openConversation(conversation)}
                                >
                                    {#if itemIsGroup}
                                        <div class="relative grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white ring-2 {hasUnread ? 'ring-blue-400' : 'ring-indigo-100'}">
                                            <UsersIcon size={20} />
                                        </div>
                                    {:else}
                                        <div class="relative grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-full bg-gradient-to-br from-blue-100 to-sky-100 text-xs font-extrabold text-blue-700 ring-2 {hasUnread ? 'ring-blue-400' : 'ring-slate-100'}">
                                            {#if conversation.member?.avatar_url}
                                                <img src={conversation.member.avatar_url} alt="" class="h-full w-full object-cover" />
                                            {:else}
                                                {initials(conversation.member)}
                                            {/if}
                                        </div>
                                    {/if}
                                    <div class="min-w-0 flex-1">
                                        <div class="flex items-center justify-between gap-2">
                                            <strong class="flex min-w-0 items-center gap-1 truncate text-[13.5px] font-bold text-slate-800">
                                                <span class="truncate">{itemIsGroup ? conversation.group_name : nameOf(conversation.member)}</span>
                                                {#if itemIsGroup && conversation.announcement_only}<LockIcon size={11} class="shrink-0 text-amber-600" />{/if}
                                                {#if itemIsGroup && conversation.group_member_count}<span class="shrink-0 rounded-full bg-slate-100 px-1.5 py-0 text-[10px] font-bold text-slate-500">{conversation.group_member_count}</span>{/if}
                                                {#if conversation.settings?.muted}<BellOffIcon size={12} class="shrink-0 text-slate-400" />{/if}
                                            </strong>
                                            <span class="shrink-0 text-[10px] {hasUnread ? 'font-bold text-blue-600' : 'text-slate-400'}">
                                                {timeOf(lastMsg?.created_at || conversation.last_message_at)}
                                            </span>
                                        </div>
                                        <div class="mt-0.5 flex items-center justify-between gap-2">
                                            <p class="flex min-w-0 flex-1 items-center gap-1 truncate text-xs {hasUnread ? 'font-bold text-slate-700' : 'text-slate-500'}">
                                                {#if lastMsg?.sender_id === currentUser?.id}
                                                    <span class="shrink-0 text-slate-400">អ្នក៖</span>
                                                {:else if itemIsGroup && lastMsg?.sender_name}
                                                    <span class="shrink-0 font-semibold text-slate-600">{lastMsg.sender_name}៖</span>
                                                {/if}
                                                {#if lastMsg?.attachment_name && !lastMsg?.body}
                                                    {#if String(lastMsg.attachment_type || '').startsWith('image/')}
                                                        <ImageIcon size={12} class="shrink-0 text-blue-500" /> <span>រូបភាព</span>
                                                    {:else if String(lastMsg.attachment_type || '').startsWith('audio/')}
                                                        <MicIcon size={12} class="shrink-0 text-blue-500" /> <span>សារសំឡេង</span>
                                                    {:else}
                                                        <FileTextIcon size={12} class="shrink-0 text-blue-500" /> <span class="truncate">{lastMsg.attachment_name}</span>
                                                    {/if}
                                                {:else}
                                                    <span class="truncate">{lastMsg?.body || (itemIsGroup ? 'ក្រុមឆាតថ្មី' : 'ការសន្ទនាថ្មី')}</span>
                                                {/if}
                                            </p>
                                            {#if hasUnread}
                                                <span class="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-gradient-to-r from-blue-600 to-indigo-600 px-1.5 text-[10px] font-extrabold text-white shadow-sm">
                                                    {conversation.unread_count > 99 ? '99+' : conversation.unread_count}
                                                </span>
                                            {/if}
                                        </div>
                                    </div>
                                </button>
                            {/each}
                        </div>
                    {/if}
                </div>
            {/if}

            {#if showMediaDrawer}
                <div class="absolute inset-0 z-30 flex flex-col bg-white">
                    <div class="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3">
                        <div class="flex items-center gap-2 text-sm font-extrabold text-slate-800">
                            <FolderOpenIcon size={17} class="text-blue-600" /> រូបភាព & ឯកសាររួម
                        </div>
                        <button class="grid h-8 w-8 place-items-center rounded-full hover:bg-slate-200" on:click={() => showMediaDrawer = false} aria-label="បិទ">
                            <XIcon size={16} />
                        </button>
                    </div>
                    <div class="flex-1 overflow-y-auto p-3.5">
                        {#if mediaLoading}
                            <div class="flex h-40 items-center justify-center"><LoaderCircleIcon size={24} class="animate-spin text-blue-600" /></div>
                        {:else if sharedMedia.length === 0}
                            <div class="flex h-48 flex-col items-center justify-center text-xs text-slate-400">
                                មិនទាន់មានរូបភាព ឬឯកសារដែលបានផ្ញើរួមគ្នាទេ។
                            </div>
                        {:else}
                            {@const images = sharedMedia.filter(item => isImage(item))}
                            {@const files = sharedMedia.filter(item => !isImage(item))}
                            {#if images.length > 0}
                                <h4 class="mb-2 text-[11px] font-extrabold uppercase text-slate-400">រូបភាព ({images.length})</h4>
                                <div class="mb-4 grid grid-cols-3 gap-1.5">
                                    {#each images as item (item.id)}
                                        <button type="button" class="aspect-square overflow-hidden rounded-xl bg-slate-100" on:click={() => previewImageUrl = item.attachment_url}>
                                            <img src={item.attachment_url} alt={item.attachment_name || 'រូបភាព'} class="h-full w-full object-cover transition hover:scale-105" loading="lazy" />
                                        </button>
                                    {/each}
                                </div>
                            {/if}
                            {#if files.length > 0}
                                <h4 class="mb-2 text-[11px] font-extrabold uppercase text-slate-400">ឯកសារ & សំឡេង ({files.length})</h4>
                                <div class="space-y-1.5">
                                    {#each files as item (item.id)}
                                        <a href={item.attachment_url} target="_blank" rel="noopener" class="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs hover:bg-blue-50">
                                            <span class="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-blue-100 text-blue-600">
                                                {#if isAudio(item)}<MicIcon size={15} />{:else}<FileTextIcon size={15} />{/if}
                                            </span>
                                            <span class="min-w-0 flex-1 truncate font-bold text-slate-700">{item.attachment_name}</span>
                                            <span class="shrink-0 text-[10px] text-slate-400">{fileSize(item.attachment_size)}</span>
                                        </a>
                                    {/each}
                                </div>
                            {/if}
                        {/if}
                    </div>
                </div>
            {/if}

            {#if showCreateGroup}
                <PrivateChatGroupModal
                    mode="create"
                    {currentUser}
                    on:close={() => showCreateGroup = false}
                    on:created={handleGroupCreated}
                />
            {/if}

            {#if showGroupInfo && isGroupConv}
                <PrivateChatGroupModal
                    mode="info"
                    conversation={activeConversation}
                    {groupMembers}
                    {groupMemberCount}
                    course={groupCourse}
                    {canManageGroup}
                    {canDeleteGroup}
                    {currentUser}
                    on:close={() => showGroupInfo = false}
                    on:updated={handleGroupUpdated}
                    on:left={() => { showGroupInfo = false; backToList(); }}
                    on:deleted={() => { showGroupInfo = false; backToList(); }}
                />
            {/if}

            {#if previewImageUrl}
                <div class="fixed inset-0 z-[120] grid place-items-center bg-slate-950/85 p-4" role="presentation" on:click={() => previewImageUrl = ''}>
                    <button class="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25" on:click={() => previewImageUrl = ''} aria-label="បិទរូបភាព">
                        <XIcon size={20} />
                    </button>
                    <img src={previewImageUrl} alt="រូបភាពក្នុង Chat" class="max-h-[88vh] max-w-full rounded-2xl object-contain shadow-2xl" on:click|stopPropagation />
                </div>
            {/if}

            {#if showReportForm}
                <div class="absolute inset-0 z-30 grid place-items-center bg-slate-950/50 p-4">
                    <div class="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl">
                        <h3 class="text-base font-extrabold text-slate-900">រាយការណ៍ {nameOf(activeMember)}</h3>
                        <p class="mt-1 text-xs text-slate-500">ការរាយការណ៍នឹងត្រូវផ្ញើទៅអ្នកគ្រប់គ្រងដោយសម្ងាត់។</p>
                        <label class="mt-4 block text-xs font-bold text-slate-700" for="chat-report-reason">មូលហេតុ</label>
                        <select id="chat-report-reason" bind:value={reportReason} class="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-blue-500">
                            <option value="spam">Spam</option>
                            <option value="harassment">ការរំខាន ឬគំរាមកំហែង</option>
                            <option value="inappropriate">ខ្លឹមសារមិនសមរម្យ</option>
                            <option value="privacy">បញ្ហាឯកជនភាព</option>
                            <option value="other">ផ្សេងៗ</option>
                        </select>
                        <label class="mt-3 block text-xs font-bold text-slate-700" for="chat-report-details">ព័ត៌មានបន្ថែម</label>
                        <textarea id="chat-report-details" bind:value={reportDetails} maxlength="1000" rows="4" class="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-sm outline-none focus:border-blue-500" placeholder="ពណ៌នាបញ្ហា..."></textarea>
                        <div class="mt-4 flex gap-2">
                            <button class="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50" on:click={() => showReportForm = false} disabled={safetyBusy}>បោះបង់</button>
                            <button class="flex-1 rounded-xl bg-red-600 px-3 py-2 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50" on:click={submitReport} disabled={safetyBusy}>{safetyBusy ? 'កំពុងផ្ញើ…' : 'ផ្ញើរាយការណ៍'}</button>
                        </div>
                    </div>
                </div>
            {/if}
        </div>
    </div>
{/if}
