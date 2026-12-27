<script>
    import { onMount } from 'svelte';

    export let supabase = null;
    export let courses = [];
    $: void supabase;

    let notificationForm = { title: '', message: '', type: 'info', course_id: '', send_push: true };
    let adminNotifications = [];
    let sendingNotification = false;
    let loading = false;
    let statusMessage = '';
    let errorMessage = '';

    onMount(() => {
        loadAdminNotifications();
    });

    async function loadAdminNotifications() {
        loading = true;
        try {
            const response = await fetch('/api/system-notifications?admin=1', {
                credentials: 'same-origin',
                cache: 'no-store'
            });
            const payload = await response.json().catch(() => ({}));
            if (response.ok) {
                adminNotifications = payload.notifications || [];
            }
        } catch (error) {
            console.warn('Unable to load admin notifications:', error);
        } finally {
            loading = false;
        }
    }

    async function sendNotification() {
        if (!notificationForm.title.trim() || !notificationForm.message.trim()) {
            errorMessage = 'សូមបំពេញចំណងជើង និងខ្លឹមសារ!';
            statusMessage = '';
            return;
        }

        sendingNotification = true;
        errorMessage = '';
        statusMessage = '';
        try {
            const response = await fetch('/api/system-notifications', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({
                    action: 'send',
                    title: notificationForm.title.trim(),
                    message: notificationForm.message.trim(),
                    type: notificationForm.type,
                    course_id: notificationForm.course_id || null,
                    send_push: notificationForm.send_push
                })
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.error || 'មិនអាចផ្ញើការជូនដំណឹងបានទេ។');

            statusMessage = payload.push_targets > 0
                ? `បានផ្ញើការជូនដំណឹងជោគជ័យ (រួមទាំង Web Push ${payload.push_targets} គណនី)!`
                : 'បានផ្ញើការជូនដំណឹងជោគជ័យ!';
            notificationForm = { title: '', message: '', type: 'info', course_id: '', send_push: true };
            await loadAdminNotifications();
        } catch (error) {
            errorMessage = error.message || 'បរាជ័យក្នុងការផ្ញើការជូនដំណឹង។';
        } finally {
            sendingNotification = false;
        }
    }

    async function deleteNotification(id) {
        if (!confirm('លុបការជូនដំណឹងនេះ?')) return;
        try {
            const response = await fetch('/api/system-notifications', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ action: 'delete', id })
            });
            if (response.ok) {
                adminNotifications = adminNotifications.filter(item => item.id !== id);
            }
        } catch (error) {
            console.warn('Unable to delete notification:', error);
        }
    }
</script>

<div class="glass-panel rounded-3xl p-5">
    <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div class="bg-white p-4 rounded-xl shadow-sm border h-fit">
            <h3 class="font-bold text-lg mb-4">ផ្ញើការជូនដំណឹងថ្មី</h3>
            {#if errorMessage}
                <div class="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{errorMessage}</div>
            {/if}
            {#if statusMessage}
                <div class="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700">{statusMessage}</div>
            {/if}
            <div class="form-control w-full mb-2">
                <label class="label" for="sys-notif-title">ចំណងជើង</label>
                <input id="sys-notif-title" bind:value={notificationForm.title} class="input input-bordered w-full" placeholder="ចំណងជើង..." />
            </div>
            <div class="form-control w-full mb-2">
                <label class="label" for="sys-notif-body">ខ្លឹមសារ</label>
                <textarea id="sys-notif-body" bind:value={notificationForm.message} class="textarea textarea-bordered w-full h-24" placeholder="សរសេរខ្លឹមសារនៅទីនេះ..."></textarea>
            </div>
            <div class="form-control w-full mb-2">
                <label class="label" for="sys-notif-type">ប្រភេទ</label>
                <select id="sys-notif-type" bind:value={notificationForm.type} class="select select-bordered w-full">
                    <option value="info">ព័ត៌មាន (Info)</option>
                    <option value="warning">ព្រមាន (Warning)</option>
                    <option value="success">ជោគជ័យ (Success)</option>
                </select>
            </div>
            <div class="form-control w-full mb-3">
                <label class="label" for="sys-notif-course">គោលដៅអ្នកទទួល</label>
                <select id="sys-notif-course" bind:value={notificationForm.course_id} class="select select-bordered w-full text-sm">
                    <option value="">-- ផ្ញើទៅសមាជិកទាំងអស់ --</option>
                    {#each courses as c (c.id)}
                        <option value={c.id}>{c.title}</option>
                    {/each}
                </select>
            </div>
            <label class="mb-4 flex cursor-pointer items-center gap-2 text-xs font-semibold text-gray-700">
                <input type="checkbox" bind:checked={notificationForm.send_push} class="checkbox checkbox-primary checkbox-xs" />
                <span>បាញ់ Web Push Notification ទៅទូរស័ព្ទ/Browser ផង</span>
            </label>
            <button on:click={sendNotification} class="btn btn-primary w-full" disabled={sendingNotification}>
                {#if sendingNotification}<span class="loading loading-spinner loading-xs"></span>{/if}
                ផ្ញើការជូនដំណឹង
            </button>
        </div>

        <div class="md:col-span-2 bg-white p-4 rounded-xl shadow-sm border">
            <h3 class="font-bold text-lg mb-4">ប្រវត្តិការជូនដំណឹង</h3>
            {#if loading && adminNotifications.length === 0}
                <div class="flex h-36 items-center justify-center"><span class="loading loading-spinner text-primary"></span></div>
            {:else if adminNotifications.length === 0}
                <div class="py-12 text-center text-sm text-gray-400">មិនទាន់មានប្រវត្តិការជូនដំណឹងទេ។</div>
            {:else}
                <div class="flex flex-col gap-2 max-h-[500px] overflow-y-auto">
                    {#each adminNotifications as notif (notif.id)}
                        <div class="p-3 border rounded-lg flex justify-between items-start gap-3 hover:bg-gray-50">
                            <div class="min-w-0 flex-1">
                                <div class="flex flex-wrap items-center gap-1.5 font-bold text-gray-800">
                                    <span>{notif.title}</span>
                                    <span class="badge badge-xs {notif.type === 'warning' ? 'badge-warning' : notif.type === 'success' ? 'badge-success' : 'badge-info'}">{notif.type}</span>
                                    {#if notif.course_title}
                                        <span class="badge badge-xs badge-outline">{notif.course_title}</span>
                                    {/if}
                                </div>
                                <p class="text-sm text-gray-600 mt-1 whitespace-pre-wrap">{notif.message}</p>
                                <div class="text-xs text-gray-400 mt-2">{new Date(notif.created_at).toLocaleString('km-KH')}</div>
                            </div>
                            <button on:click={() => deleteNotification(notif.id)} class="btn btn-xs btn-ghost text-error shrink-0">លុប</button>
                        </div>
                    {/each}
                </div>
            {/if}
        </div>
    </div>
</div>
