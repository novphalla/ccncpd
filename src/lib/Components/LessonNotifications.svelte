<script>
    import { createEventDispatcher, onMount } from 'svelte';
    import {
        AtSignIcon,
        BellIcon,
        CheckCheckIcon,
        CheckCircle2Icon,
        LoaderCircleIcon,
        MegaphoneIcon,
        MessageSquareIcon,
        RefreshCwIcon,
        ReplyIcon,
        XIcon
    } from 'lucide-svelte';

    export let open = false;
    export let supabase = null;
    export let currentUser = null;
    export let refreshTrigger = 0;
    $: void supabase;

    const dispatch = createEventDispatcher();
    let notifications = [];
    let systemNotices = [];
    let loading = false;
    let systemLoading = false;
    let busyId = null;
    let errorMessage = '';
    let activeTab = 'comments'; // 'comments' | 'system'
    let filterMode = 'all'; // 'all' | 'unread'
    let wasOpen = false;
    let lastUserId = null;
    let lastRefreshTrigger = 0;

    $: unreadCount = notifications.filter(item => !item.read_at).length;
    $: systemUnreadCount = systemNotices.filter(item => !item.read).length;
    $: totalUnreadCount = unreadCount + systemUnreadCount;
    $: visibleNotifications = filterMode === 'unread'
        ? notifications.filter(item => !item.read_at)
        : notifications;

    $: if (currentUser?.id && currentUser.id !== lastUserId) {
        lastUserId = currentUser.id;
        loadAll(false);
    } else if (!currentUser?.id && lastUserId) {
        lastUserId = null;
        notifications = [];
        systemNotices = [];
        dispatch('count', 0);
        dispatch('systemCount', 0);
    }

    $: if (open && !wasOpen) {
        wasOpen = true;
        loadAll(true);
    } else if (!open && wasOpen) {
        wasOpen = false;
    }

    $: if (open && refreshTrigger !== lastRefreshTrigger) {
        lastRefreshTrigger = refreshTrigger;
        loadAll(false);
    }

    onMount(() => {
        if (currentUser?.id) loadAll(false);
    });

    function displayName(user) {
        return user?.full_name || user?.name_latin || 'សមាជិក';
    }

    function formatDate(value) {
        if (!value) return '';
        try {
            return new Intl.DateTimeFormat('km-KH', {
                dateStyle: 'medium',
                timeStyle: 'short'
            }).format(new Date(value));
        } catch {
            return '';
        }
    }

    function notificationMessage(type) {
        if (type === 'reply') return ' បានឆ្លើយតបមតិរបស់អ្នក';
        if (type === 'mention') return ' បាន Mention អ្នកក្នុង Comment';
        if (type === 'resolved') return ' បានកំណត់សំណួររបស់អ្នកថាដោះស្រាយរួច';
        return ' បានបញ្ចេញមតិក្នុងមេរៀនដែលអ្នកតាមដាន';
    }

    function cleanPreview(comment) {
        if (!comment) return 'មតិនេះមិនអាចមើលបានទេ';
        if (comment.status !== 'visible') return 'មតិនេះត្រូវបានលុប ឬលាក់';
        const text = String(comment.body || '').replace(/@\[([^\]]+)\]\([^)]+\)/g, '@$1').trim();
        if (text) return text;
        if (comment.attachment_name) return '📷 បានភ្ជាប់រូបភាព';
        return 'មតិថ្មី';
    }

    async function loadAll(showSpinner = true) {
        await Promise.all([loadNotifications(showSpinner), loadSystemNotices(showSpinner)]);
    }

    async function loadSystemNotices(showSpinner = true) {
        if (!currentUser?.id) return;
        if (showSpinner && systemNotices.length === 0) systemLoading = true;
        try {
            const response = await fetch('/api/system-notifications', {
                credentials: 'same-origin',
                cache: 'no-store'
            });
            const payload = await response.json().catch(() => ({}));
            if (response.ok) {
                systemNotices = payload.notifications || [];
                dispatch('systemCount', payload.unread_count || 0);
            }
        } catch {
            // Best-effort announcements load.
        } finally {
            systemLoading = false;
        }
    }

    async function loadNotifications(showSpinner = true) {
        if (!currentUser?.id) return;
        if (showSpinner && notifications.length === 0) loading = true;
        try {
            const response = await fetch('/api/lesson-notifications', {
                credentials: 'same-origin',
                cache: 'no-store'
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.error || 'មិនអាចទាញយកការជូនដំណឹងបានទេ។');
            notifications = payload.notifications || [];
            errorMessage = '';
            dispatch('count', payload.unread_count || 0);
        } catch (error) {
            errorMessage = error.message || 'មិនអាចទាញយកការជូនដំណឹងបានទេ។';
        } finally {
            loading = false;
        }
    }

    async function markRead(notification) {
        if (notification.read_at) return true;
        const response = await fetch('/api/lesson-notifications', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ notification_id: notification.id })
        });
        if (!response.ok) return false;

        const readAt = new Date().toISOString();
        notifications = notifications.map(item => item.id === notification.id
            ? { ...item, read_at: readAt }
            : item);
        dispatch('count', notifications.filter(item => !item.read_at).length);
        return true;
    }

    async function openNotification(notification) {
        if (busyId) return;
        busyId = notification.id;
        await markRead(notification);
        dispatch('openDiscussion', {
            course_id: notification.course_id,
            lesson_id: notification.lesson_id,
            comment_id: notification.comment_id
        });
        busyId = null;
    }

    async function markAllRead() {
        if (busyId || unreadCount === 0) return;
        busyId = 'all';
        try {
            const response = await fetch('/api/lesson-notifications', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ action: 'mark_all_read' })
            });
            if (!response.ok) throw new Error();
            const readAt = new Date().toISOString();
            notifications = notifications.map(item => ({ ...item, read_at: item.read_at || readAt }));
            dispatch('count', 0);
        } catch {
            errorMessage = 'មិនអាចសម្គាល់ការជូនដំណឹងទាំងអស់បានទេ។';
        } finally {
            busyId = null;
        }
    }

    async function markSystemRead(notice) {
        if (notice.read) return;
        const response = await fetch('/api/system-notifications', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ action: 'mark_read', notification_id: notice.id })
        });
        if (response.ok) {
            systemNotices = systemNotices.map(item => item.id === notice.id ? { ...item, read: true } : item);
            dispatch('systemCount', systemNotices.filter(item => !item.read).length);
        }
    }

    async function markAllSystemRead() {
        if (busyId || systemUnreadCount === 0) return;
        busyId = 'all-sys';
        try {
            const response = await fetch('/api/system-notifications', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ action: 'mark_all_read' })
            });
            if (response.ok) {
                systemNotices = systemNotices.map(item => ({ ...item, read: true }));
                dispatch('systemCount', 0);
            }
        } finally {
            busyId = null;
        }
    }
</script>

{#if open}
    <div class="fixed inset-0 z-[100]">
        <button class="absolute inset-0 border-0 bg-slate-950/45 backdrop-blur-[1px]" on:click={() => dispatch('close')} aria-label="បិទការជូនដំណឹង"></button>
        <div class="absolute right-0 top-0 flex h-full w-full max-w-[420px] flex-col bg-white shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="lesson-notifications-title">
            <header class="flex shrink-0 items-center justify-between gap-3 bg-gradient-to-r from-teal-700 via-teal-600 to-cyan-600 px-4 py-3.5 text-white shadow-sm">
                <div class="flex items-center gap-2.5">
                    <span class="grid h-9 w-9 place-items-center rounded-xl bg-white/15">
                        <BellIcon size={18} />
                    </span>
                    <div>
                        <h2 id="lesson-notifications-title" class="flex items-center gap-2 text-sm font-extrabold">
                            ការជូនដំណឹង
                            {#if totalUnreadCount > 0}
                                <span class="rounded-full bg-red-500 px-2 py-0.5 text-[10px] font-black text-white">{totalUnreadCount} ថ្មី</span>
                            {/if}
                        </h2>
                        <p class="text-[11px] font-medium text-teal-100">មតិយោបល់ Reply និងប្រកាសផ្សេងៗ</p>
                    </div>
                </div>
                <button class="grid h-8 w-8 place-items-center rounded-full bg-white/15 transition hover:bg-white/25" on:click={() => dispatch('close')} aria-label="បិទ">
                    <XIcon size={17} />
                </button>
            </header>

            <div class="shrink-0 space-y-2 border-b border-slate-200 bg-white px-3.5 py-2.5">
                <div class="grid grid-cols-2 rounded-xl bg-slate-100 p-1 text-xs font-bold">
                    <button
                        class="rounded-lg py-1.5 transition {activeTab === 'comments' ? 'bg-white text-teal-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}"
                        on:click={() => activeTab = 'comments'}
                    >
                        មេរៀន & មតិ{unreadCount ? ` (${unreadCount})` : ''}
                    </button>
                    <button
                        class="rounded-lg py-1.5 transition {activeTab === 'system' ? 'bg-white text-teal-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}"
                        on:click={() => activeTab = 'system'}
                    >
                        ប្រកាសប្រព័ន្ធ{systemUnreadCount ? ` (${systemUnreadCount})` : ''}
                    </button>
                </div>

                {#if activeTab === 'comments'}
                    <div class="flex items-center justify-between">
                        <div class="flex gap-1">
                            <button
                                class="rounded-full px-2.5 py-1 text-[11px] font-bold transition {filterMode === 'all' ? 'bg-teal-50 text-teal-700 ring-1 ring-teal-200' : 'text-slate-500 hover:bg-slate-100'}"
                                on:click={() => filterMode = 'all'}
                            >
                                ទាំងអស់ ({notifications.length})
                            </button>
                            <button
                                class="rounded-full px-2.5 py-1 text-[11px] font-bold transition {filterMode === 'unread' ? 'bg-teal-50 text-teal-700 ring-1 ring-teal-200' : 'text-slate-500 hover:bg-slate-100'}"
                                on:click={() => filterMode = 'unread'}
                            >
                                មិនទាន់មើល ({unreadCount})
                            </button>
                        </div>
                        <div class="flex items-center gap-1">
                            <button
                                class="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold text-teal-700 hover:bg-teal-50 disabled:opacity-40"
                                on:click={markAllRead}
                                disabled={unreadCount === 0 || busyId === 'all'}
                            >
                                <CheckCheckIcon size={13} /> អានទាំងអស់
                            </button>
                            <button
                                class="grid h-7 w-7 place-items-center rounded-lg text-slate-500 hover:bg-slate-100"
                                on:click={() => loadAll(true)}
                                title="ផ្ទុកឡើងវិញ"
                                aria-label="ផ្ទុកឡើងវិញ"
                            >
                                <RefreshCwIcon size={14} class={loading ? 'animate-spin text-teal-600' : ''} />
                            </button>
                        </div>
                    </div>
                {:else}
                    <div class="flex items-center justify-between">
                        <span class="text-[11px] font-bold text-slate-500">មិនទាន់មើល {systemUnreadCount}</span>
                        <div class="flex items-center gap-1">
                            <button
                                class="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold text-teal-700 hover:bg-teal-50 disabled:opacity-40"
                                on:click={markAllSystemRead}
                                disabled={systemUnreadCount === 0 || busyId === 'all-sys'}
                            >
                                <CheckCheckIcon size={13} /> អានទាំងអស់
                            </button>
                            <button
                                class="grid h-7 w-7 place-items-center rounded-lg text-slate-500 hover:bg-slate-100"
                                on:click={() => loadSystemNotices(true)}
                                title="ផ្ទុកឡើងវិញ"
                                aria-label="ផ្ទុកឡើងវិញ"
                            >
                                <RefreshCwIcon size={14} class={systemLoading ? 'animate-spin text-teal-600' : ''} />
                            </button>
                        </div>
                    </div>
                {/if}
            </div>

            <div class="flex-1 overflow-y-auto bg-slate-50/70 p-3">
                {#if activeTab === 'system'}
                    {#if systemLoading && systemNotices.length === 0}
                        <div class="flex h-40 items-center justify-center"><LoaderCircleIcon size={24} class="animate-spin text-teal-600" /></div>
                    {:else if systemNotices.length === 0}
                        <div class="flex h-56 flex-col items-center justify-center text-center text-slate-400">
                            <span class="grid h-14 w-14 place-items-center rounded-2xl bg-white text-teal-600 shadow-sm"><MegaphoneIcon size={24} /></span>
                            <strong class="mt-3 text-sm text-slate-700">មិនទាន់មានប្រកាសប្រព័ន្ធទេ</strong>
                            <span class="mt-1 text-xs">សេចក្ដីប្រកាសពីគណៈគ្រប់គ្រងនឹងបង្ហាញនៅទីនេះ។</span>
                        </div>
                    {:else}
                        <div class="space-y-2">
                            {#each systemNotices as notice (notice.id)}
                                <button
                                    class="relative w-full rounded-2xl border p-3.5 text-left shadow-sm transition hover:shadow-md {notice.read ? 'border-slate-200 bg-white' : 'border-teal-300 bg-teal-50/60'}"
                                    on:click={() => markSystemRead(notice)}
                                >
                                    {#if !notice.read}
                                        <span class="absolute right-3 top-3 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-white"></span>
                                    {/if}
                                    <div class="flex items-start gap-2.5 pr-4">
                                        <span class="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl {notice.type === 'warning' ? 'bg-amber-100 text-amber-700' : notice.type === 'success' ? 'bg-emerald-100 text-emerald-700' : 'bg-teal-100 text-teal-700'}">
                                            <MegaphoneIcon size={15} />
                                        </span>
                                        <div class="min-w-0 flex-1">
                                            <strong class="block text-xs font-extrabold text-slate-900">{notice.title}</strong>
                                            {#if notice.course_title}
                                                <span class="mt-0.5 inline-block rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-bold text-teal-800">{notice.course_title}</span>
                                            {/if}
                                            <p class="mt-1 whitespace-pre-wrap text-xs text-slate-600">{notice.message}</p>
                                            <span class="mt-1.5 block text-[10px] text-slate-400">{formatDate(notice.created_at)}</span>
                                        </div>
                                    </div>
                                </button>
                            {/each}
                        </div>
                    {/if}
                {:else if loading && notifications.length === 0}
                    <div class="flex h-40 items-center justify-center"><LoaderCircleIcon size={24} class="animate-spin text-teal-600" /></div>
                {:else if errorMessage}
                    <div class="rounded-xl border border-red-200 bg-red-50 p-4 text-xs font-bold text-red-700">{errorMessage}</div>
                {:else if visibleNotifications.length === 0}
                    <div class="flex h-56 flex-col items-center justify-center text-center text-slate-400">
                        <span class="grid h-14 w-14 place-items-center rounded-2xl bg-white text-amber-500 shadow-sm"><BellIcon size={26} /></span>
                        <strong class="mt-3 text-sm text-slate-700">{filterMode === 'unread' ? 'គ្មានការជូនដំណឹងដែលមិនទាន់មើលទេ' : 'មិនទាន់មានការជូនដំណឹងទេ'}</strong>
                        <span class="mt-1 text-xs">Comment, Reply និង Mention ថ្មីនឹងបង្ហាញនៅទីនេះដោយស្វ័យប្រវត្តិ។</span>
                    </div>
                {:else}
                    <div class="space-y-2">
                        {#each visibleNotifications as notification (notification.id)}
                            <button
                                class="relative w-full rounded-2xl border p-3 text-left transition hover:shadow-md {notification.read_at ? 'border-slate-200/80 bg-white' : 'border-teal-300 bg-teal-50/70 shadow-sm'}"
                                on:click={() => openNotification(notification)}
                                disabled={busyId === notification.id}
                            >
                                {#if !notification.read_at}
                                    <span class="absolute right-3 top-3 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-white"></span>
                                {/if}
                                <div class="flex gap-3 pr-4">
                                    <div class="relative grid h-10 w-10 shrink-0 place-items-center rounded-full bg-teal-100 text-xs font-black text-teal-700">
                                        <div class="h-full w-full overflow-hidden rounded-full grid place-items-center">
                                            {#if notification.actor?.avatar_url}
                                                <img src={notification.actor.avatar_url} alt="" class="h-full w-full object-cover" />
                                            {:else}
                                                {displayName(notification.actor).slice(0, 2).toUpperCase()}
                                            {/if}
                                        </div>
                                        <span class="absolute -bottom-0.5 -right-0.5 grid h-4 w-4 place-items-center rounded-full bg-white shadow-sm ring-1 ring-slate-200">
                                            {#if notification.notification_type === 'reply'}
                                                <ReplyIcon size={10} class="text-blue-600" />
                                            {:else if notification.notification_type === 'mention'}
                                                <AtSignIcon size={10} class="text-indigo-600" />
                                            {:else if notification.notification_type === 'resolved'}
                                                <CheckCircle2Icon size={10} class="text-emerald-600" />
                                            {:else}
                                                <MessageSquareIcon size={10} class="text-teal-600" />
                                            {/if}
                                        </span>
                                    </div>
                                    <div class="min-w-0 flex-1">
                                        <p class="text-xs leading-snug text-slate-800">
                                            <strong class="font-extrabold">{displayName(notification.actor)}</strong>
                                            {notificationMessage(notification.notification_type)}
                                        </p>
                                        <p class="mt-1 line-clamp-2 text-[11.5px] font-medium text-slate-600">
                                            {cleanPreview(notification.comment)}
                                        </p>
                                        <p class="mt-1.5 truncate text-[10.5px] font-bold text-teal-700">{notification.course?.title || 'វគ្គសិក្សា'} · {notification.lesson?.title || 'មេរៀន'}</p>
                                        <p class="mt-0.5 text-[10px] text-slate-400">{formatDate(notification.created_at)}</p>
                                    </div>
                                </div>
                            </button>
                        {/each}
                    </div>
                {/if}
            </div>
        </div>
    </div>
{/if}
