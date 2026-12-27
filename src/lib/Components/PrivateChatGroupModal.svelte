<script>
    import { createEventDispatcher, onMount } from 'svelte';
    import {
        BookOpenIcon,
        CrownIcon,
        LoaderCircleIcon,
        LockIcon,
        LogOutIcon,
        PlusIcon,
        RefreshCwIcon,
        SearchIcon,
        ShieldCheckIcon,
        Trash2Icon,
        UserMinusIcon,
        UserPlusIcon,
        UsersIcon,
        XIcon
    } from 'lucide-svelte';

    export let mode = 'create'; // 'create' | 'info'
    export let conversation = null;
    export let groupMembers = [];
    export let groupMemberCount = 0;
    export let course = null;
    export let canManageGroup = false;
    export let canDeleteGroup = false;
    export let currentUser;

    const dispatch = createEventDispatcher();

    let groupName = mode === 'info' ? (conversation?.group_name || '') : '';
    let groupDescription = mode === 'info' ? (conversation?.group_description || '') : '';
    let announcementOnly = mode === 'info' ? Boolean(conversation?.announcement_only) : false;
    let courseId = mode === 'info' ? (conversation?.course_id || '') : '';
    let courses = [];
    let loadingCourses = false;

    let search = '';
    let searchResults = [];
    let searching = false;
    let searchTimer;
    let selectedMembers = [];

    let busy = false;
    let error = '';
    let notice = '';

    $: if (mode === 'info' && conversation) {
        if (!busy) {
            groupName = conversation.group_name || '';
            groupDescription = conversation.group_description || '';
            announcementOnly = Boolean(conversation.announcement_only);
            courseId = conversation.course_id || '';
        }
    }

    onMount(async () => {
        if (mode === 'create' || canManageGroup) {
            loadingCourses = true;
            try {
                const res = await fetch('/api/private-chat?admin_courses=1', { credentials: 'same-origin', cache: 'no-store' });
                const data = await res.json().catch(() => ({}));
                if (res.ok) courses = data.courses || [];
            } catch {
                // Non-admin group admins simply won't get full site course list.
            } finally {
                loadingCourses = false;
            }
        }
    });

    function nameOf(member) {
        return member?.full_name || member?.name_latin || 'សមាជិក';
    }

    function initials(member) {
        return nameOf(member).trim().slice(0, 2).toUpperCase();
    }

    function scheduleSearch() {
        clearTimeout(searchTimer);
        const q = search.trim();
        if (q.length < 2) {
            searchResults = [];
            searching = false;
            return;
        }
        searching = true;
        searchTimer = setTimeout(async () => {
            try {
                const res = await fetch(`/api/private-chat?search=${encodeURIComponent(q)}`, { credentials: 'same-origin', cache: 'no-store' });
                const data = await res.json().catch(() => ({}));
                if (res.ok) {
                    const existingIds = new Set([
                        ...selectedMembers.map(m => m.id),
                        ...(mode === 'info' ? groupMembers.map(m => m.id) : [])
                    ]);
                    searchResults = (data.members || []).filter(m => !existingIds.has(m.id));
                }
            } finally {
                searching = false;
            }
        }, 300);
    }

    function pickMember(member) {
        if (!selectedMembers.some(m => m.id === member.id)) {
            selectedMembers = [...selectedMembers, member];
        }
        search = '';
        searchResults = [];
    }

    function removePicked(id) {
        selectedMembers = selectedMembers.filter(m => m.id !== id);
    }

    async function createGroup() {
        if (!groupName.trim() || busy) return;
        busy = true;
        error = '';
        try {
            const res = await fetch('/api/private-chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({
                    action: 'create_group',
                    group_name: groupName.trim(),
                    group_description: groupDescription.trim() || null,
                    announcement_only: announcementOnly,
                    course_id: courseId || null,
                    member_ids: selectedMembers.map(m => m.id)
                })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'មិនអាចបង្កើតក្រុមឆាតបានទេ។');
            dispatch('created', data);
        } catch (err) {
            error = err.message || 'មិនអាចបង្កើតក្រុមឆាតបានទេ។';
        } finally {
            busy = false;
        }
    }

    async function saveGroupSettings(syncCourse = false) {
        if (!conversation?.id || !groupName.trim() || busy) return;
        busy = true;
        error = '';
        notice = '';
        try {
            const res = await fetch('/api/private-chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({
                    action: 'update_group',
                    conversation_id: conversation.id,
                    group_name: groupName.trim(),
                    group_description: groupDescription.trim() || null,
                    announcement_only: announcementOnly,
                    course_id: courseId || null,
                    sync_course: syncCourse
                })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'មិនអាចកែប្រែក្រុមបានទេ។');
            notice = syncCourse ? 'បានរក្សាទុក និងទាញសិស្សពីវគ្គសិក្សារួចរាល់។' : 'បានរក្សាទុកការកំណត់ក្រុម។';
            dispatch('updated', data);
        } catch (err) {
            error = err.message || 'មិនអាចកែប្រែក្រុមបានទេ។';
        } finally {
            busy = false;
        }
    }

    async function addMemberToGroup(member) {
        if (!conversation?.id || busy) return;
        busy = true;
        error = '';
        try {
            const res = await fetch('/api/private-chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({
                    action: 'add_group_members',
                    conversation_id: conversation.id,
                    user_id: member.id
                })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'មិនអាចបន្ថែមសមាជិកបានទេ។');
            search = '';
            searchResults = [];
            notice = `បានបន្ថែម ${nameOf(member)} ចូលក្រុម។`;
            dispatch('updated', data);
        } catch (err) {
            error = err.message || 'មិនអាចបន្ថែមសមាជិកបានទេ។';
        } finally {
            busy = false;
        }
    }

    async function toggleMemberRole(member) {
        if (!conversation?.id || busy) return;
        const nextRole = member.group_role === 'admin' ? 'member' : 'admin';
        busy = true;
        error = '';
        try {
            const res = await fetch('/api/private-chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({
                    action: 'set_group_member_role',
                    conversation_id: conversation.id,
                    user_id: member.id,
                    role: nextRole
                })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'មិនអាចប្តូរតួនាទីបានទេ។');
            dispatch('updated', data);
        } catch (err) {
            error = err.message || 'មិនអាចប្តូរតួនាទីបានទេ។';
        } finally {
            busy = false;
        }
    }

    async function removeMember(userId, isSelf = false) {
        if (!conversation?.id || busy) return;
        const msg = isSelf ? 'ចាកចេញពីក្រុមឆាតនេះមែនទេ?' : 'ដកសមាជិកនេះចេញពីក្រុមមែនទេ?';
        if (!confirm(msg)) return;
        busy = true;
        error = '';
        try {
            const res = await fetch('/api/private-chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({
                    action: 'remove_group_member',
                    conversation_id: conversation.id,
                    user_id: userId
                })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'មិនអាចដកសមាជិកបានទេ។');
            if (isSelf || data.left) dispatch('left');
            else dispatch('updated', data);
        } catch (err) {
            error = err.message || 'មិនអាចដកសមាជិកបានទេ។';
        } finally {
            busy = false;
        }
    }

    async function deleteGroup() {
        if (!conversation?.id || busy) return;
        if (!confirm(`តើអ្នកប្រាកដជាចង់លុបក្រុម "${conversation.group_name}" ជាអចិន្ត្រៃយ៍មែនទេ? សារទាំងអស់នឹងត្រូវលុប។`)) return;
        busy = true;
        error = '';
        try {
            const res = await fetch('/api/private-chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ action: 'delete_group', conversation_id: conversation.id })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'មិនអាចលុបក្រុមបានទេ។');
            dispatch('deleted');
        } catch (err) {
            error = err.message || 'មិនអាចលុបក្រុមបានទេ។';
        } finally {
            busy = false;
        }
    }
</script>

<div class="absolute inset-0 z-40 flex flex-col bg-white">
    <div class="flex shrink-0 items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3">
        <div class="flex items-center gap-2 text-sm font-extrabold text-slate-800">
            <UsersIcon size={17} class="text-blue-600" />
            {mode === 'create' ? 'បង្កើតក្រុមឆាតថ្មី (Admin)' : 'ព័ត៌មាន & សមាជិកក្រុម'}
        </div>
        <button class="grid h-8 w-8 place-items-center rounded-full hover:bg-slate-200" on:click={() => dispatch('close')} aria-label="បិទ">
            <XIcon size={16} />
        </button>
    </div>

    {#if error}<div class="border-b border-red-200 bg-red-50 px-4 py-2 text-xs font-bold text-red-700">{error}</div>{/if}
    {#if notice}<div class="border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-700">{notice}</div>{/if}

    <div class="flex-1 space-y-4 overflow-y-auto p-4">
        {#if mode === 'create' || canManageGroup}
            <div class="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div>
                    <label class="mb-1 block text-xs font-bold text-slate-700" for="group-name-input">ឈ្មោះក្រុមឆាត *</label>
                    <input
                        id="group-name-input"
                        bind:value={groupName}
                        maxlength="120"
                        placeholder="ឧ. ក្រុមសិក្សាវគ្គ CPD ឬ ក្រុមប្រកាសព័ត៌មាន..."
                        class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 outline-none focus:border-blue-500"
                    />
                </div>
                <div>
                    <label class="mb-1 block text-xs font-bold text-slate-700" for="group-desc-input">ការពិពណ៌នា (ស្រេចចិត្ត)</label>
                    <textarea
                        id="group-desc-input"
                        bind:value={groupDescription}
                        maxlength="500"
                        rows="2"
                        placeholder="គោលបំណង ឬច្បាប់ប្រើប្រាស់ក្រុម..."
                        class="w-full resize-none rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 outline-none focus:border-blue-500"
                    ></textarea>
                </div>

                <label class="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-2.5">
                    <input type="checkbox" bind:checked={announcementOnly} class="checkbox checkbox-primary checkbox-xs mt-0.5" />
                    <div class="text-xs">
                        <strong class="flex items-center gap-1 text-slate-800"><LockIcon size={12} class="text-amber-600" /> របៀបប្រកាសដំណឹង (Announcement Only)</strong>
                        <span class="text-[11px] text-slate-500">មានតែ Admin ក្រុមប៉ុណ្ណោះដែលអាចផ្ញើសារបាន (ល្អសម្រាប់ក្រុមធំ)</span>
                    </div>
                </label>

                {#if courses.length > 0 || loadingCourses}
                    <div>
                        <label class="mb-1 flex items-center gap-1 text-xs font-bold text-slate-700" for="group-course-select">
                            <BookOpenIcon size={13} class="text-blue-600" /> ភ្ជាប់សិស្សពីវគ្គសិក្សា (Auto-Add)
                        </label>
                        <select
                            id="group-course-select"
                            bind:value={courseId}
                            class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 outline-none focus:border-blue-500"
                        >
                            <option value="">-- មិនភ្ជាប់វគ្គសិក្សា (ជ្រើសសមាជិកដៃ) --</option>
                            {#each courses as c (c.id)}
                                <option value={c.id}>{c.title}</option>
                            {/each}
                        </select>
                    </div>
                {/if}

                {#if mode === 'info'}
                    <div class="flex flex-wrap gap-2 pt-1">
                        <button
                            class="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                            on:click={() => saveGroupSettings(false)}
                            disabled={busy || !groupName.trim()}
                        >
                            {#if busy}<LoaderCircleIcon size={13} class="animate-spin" />{/if} រក្សាទុក
                        </button>
                        {#if courseId}
                            <button
                                class="inline-flex items-center justify-center gap-1 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                                on:click={() => saveGroupSettings(true)}
                                disabled={busy}
                                title="ទាញសិស្សដែលទើបចុះឈ្មោះថ្មីចូលក្រុម"
                            >
                                <RefreshCwIcon size={13} /> Sync សិស្ស
                            </button>
                        {/if}
                    </div>
                {/if}
            </div>
        {:else if conversation}
            <div class="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                <h3 class="text-sm font-extrabold text-slate-900">{conversation.group_name}</h3>
                {#if conversation.group_description}
                    <p class="mt-1 whitespace-pre-wrap text-xs text-slate-600">{conversation.group_description}</p>
                {/if}
                <div class="mt-2 flex flex-wrap gap-1.5 text-[11px] font-bold">
                    <span class="rounded-full bg-blue-100 px-2.5 py-0.5 text-blue-700">{groupMemberCount} សមាជិក</span>
                    {#if conversation.announcement_only}
                        <span class="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-amber-800"><LockIcon size={11} /> ក្រុមប្រកាសដំណឹង</span>
                    {/if}
                    {#if course}
                        <span class="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-emerald-800"><BookOpenIcon size={11} /> {course.title}</span>
                    {/if}
                </div>
            </div>
        {/if}

        {#if mode === 'create' || canManageGroup}
            <div class="space-y-2">
                <div class="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                    <UserPlusIcon size={14} class="text-blue-600" /> បន្ថែមសមាជិកដោយដៃ
                </div>
                <div class="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                    <SearchIcon size={14} class="text-slate-400" />
                    <input
                        bind:value={search}
                        on:input={scheduleSearch}
                        placeholder="ស្វែងរកឈ្មោះសមាជិក (យ៉ាងតិច ២ តួអក្សរ)..."
                        class="min-w-0 flex-1 border-0 bg-transparent text-xs outline-none"
                    />
                    {#if searching}<LoaderCircleIcon size={14} class="animate-spin text-blue-600" />{/if}
                </div>

                {#if searchResults.length > 0}
                    <div class="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm">
                        {#each searchResults as member (member.id)}
                            <button
                                class="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-blue-50"
                                on:click={() => mode === 'create' ? pickMember(member) : addMemberToGroup(member)}
                            >
                                <span class="truncate font-bold text-slate-700">{nameOf(member)}</span>
                                <span class="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600"><PlusIcon size={12} /> បន្ថែម</span>
                            </button>
                        {/each}
                    </div>
                {/if}

                {#if mode === 'create' && selectedMembers.length > 0}
                    <div class="flex flex-wrap gap-1.5 pt-1">
                        {#each selectedMembers as member (member.id)}
                            <span class="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-700 ring-1 ring-blue-200">
                                {nameOf(member)}
                                <button class="hover:text-red-600" on:click={() => removePicked(member.id)} aria-label="ដកចេញ"><XIcon size={12} /></button>
                            </span>
                        {/each}
                    </div>
                {/if}
            </div>
        {/if}

        {#if mode === 'create'}
            <button
                class="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 py-2.5 text-xs font-extrabold text-white shadow-sm hover:brightness-105 disabled:opacity-50"
                on:click={createGroup}
                disabled={busy || !groupName.trim()}
            >
                {#if busy}<LoaderCircleIcon size={15} class="animate-spin" />{:else}<PlusIcon size={15} />{/if}
                បង្កើតក្រុមឆាតឥឡូវនេះ
            </button>
        {:else}
            <div class="space-y-2">
                <div class="flex items-center justify-between text-xs font-extrabold text-slate-700">
                    <span>សមាជិក ({groupMemberCount})</span>
                    {#if groupMemberCount > groupMembers.length}
                        <span class="text-[10px] font-normal text-slate-400">បង្ហាញ {groupMembers.length} នាក់ដំបូង</span>
                    {/if}
                </div>
                <div class="space-y-1.5">
                    {#each groupMembers as member (member.id)}
                        <div class="flex items-center gap-2.5 rounded-xl border border-slate-200/80 bg-white px-2.5 py-2">
                            <div class="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-blue-100 text-[11px] font-extrabold text-blue-700">
                                {#if member.avatar_url}<img src={member.avatar_url} alt="" class="h-full w-full object-cover" />{:else}{initials(member)}{/if}
                            </div>
                            <div class="min-w-0 flex-1">
                                <div class="flex items-center gap-1.5">
                                    <strong class="truncate text-xs text-slate-800">{nameOf(member)}</strong>
                                    {#if member.group_role === 'admin'}
                                        <span class="inline-flex items-center gap-0.5 rounded-full bg-blue-100 px-1.5 py-0.5 text-[9.5px] font-extrabold text-blue-700">
                                            <CrownIcon size={10} /> Admin
                                        </span>
                                    {/if}
                                    {#if ['admin', 'owner'].includes(member.site_role)}
                                        <ShieldCheckIcon size={12} class="shrink-0 text-emerald-600" title="Admin ប្រព័ន្ធ" />
                                    {/if}
                                </div>
                                <span class="text-[10px] text-slate-400">{member.id === currentUser?.id ? 'អ្នក' : (member.group_role === 'admin' ? 'អ្នកគ្រប់គ្រងក្រុម' : 'សមាជិក')}</span>
                            </div>
                            {#if canManageGroup && member.id !== currentUser?.id}
                                <div class="flex shrink-0 items-center gap-1">
                                    <button
                                        class="rounded-lg border border-slate-200 px-2 py-1 text-[10px] font-bold text-slate-600 hover:bg-blue-50 hover:text-blue-700"
                                        on:click={() => toggleMemberRole(member)}
                                        disabled={busy}
                                        title={member.group_role === 'admin' ? 'ដកសិទ្ធិ Admin' : 'តែងតាំងជា Admin ក្រុម'}
                                    >
                                        {member.group_role === 'admin' ? 'ដក Admin' : 'តាំង Admin'}
                                    </button>
                                    <button
                                        class="grid h-7 w-7 place-items-center rounded-lg text-red-500 hover:bg-red-50"
                                        on:click={() => removeMember(member.id, false)}
                                        disabled={busy}
                                        title="ដកចេញពីក្រុម"
                                    >
                                        <UserMinusIcon size={14} />
                                    </button>
                                </div>
                            {/if}
                        </div>
                    {/each}
                </div>
            </div>

            <div class="space-y-2 border-t border-slate-200 pt-3">
                <button
                    class="flex w-full items-center justify-center gap-2 rounded-xl border border-orange-200 bg-orange-50 py-2 text-xs font-bold text-orange-700 hover:bg-orange-100 disabled:opacity-50"
                    on:click={() => removeMember(currentUser?.id, true)}
                    disabled={busy}
                >
                    <LogOutIcon size={14} /> ចាកចេញពីក្រុម
                </button>
                {#if canDeleteGroup}
                    <button
                        class="flex w-full items-center justify-center gap-2 rounded-xl bg-red-600 py-2 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                        on:click={deleteGroup}
                        disabled={busy}
                    >
                        <Trash2Icon size={14} /> លុបក្រុមឆាតនេះជាអចិន្ត្រៃយ៍
                    </button>
                {/if}
            </div>
        {/if}
    </div>
</div>
