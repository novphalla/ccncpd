<script>
    import { createEventDispatcher } from 'svelte';
    import {
        CheckCircle2Icon,
        CopyIcon,
        EyeIcon,
        EyeOffIcon,
        FlagIcon,
        HistoryIcon,
        MoreHorizontalIcon,
        PencilIcon,
        PinIcon,
        ReplyIcon,
        ShieldCheckIcon,
        SmilePlusIcon,
        Trash2Icon,
        XIcon
    } from 'lucide-svelte';

    export let comment;
    export let depth = 0;

    const dispatch = createEventDispatcher();
    const reactionsList = [
        { key: 'like', emoji: '👍', label: 'ពេញចិត្ត' },
        { key: 'love', emoji: '❤️', label: 'ស្រឡាញ់' },
        { key: 'helpful', emoji: '💡', label: 'មានប្រយោជន៍' }
    ];

    let editing = false;
    let draft = '';
    let showMenu = false;
    let showReactionPicker = false;

    $: displayName = comment?.author?.full_name || comment?.author?.name_latin || 'សមាជិក';
    $: initials = displayName.trim().slice(0, 2).toUpperCase();
    $: visible = comment?.status === 'visible';
    $: isInstructor = ['admin', 'owner'].includes(comment?.author?.role);
    $: bodyParts = parseBody(comment?.body || '');
    $: activeReactions = reactionsList.filter(
        r => (comment?.reactions?.[r.key] || 0) > 0 || comment?.my_reaction === r.key
    );
    $: hasMenuActions =
        visible ||
        comment?.can_edit ||
        comment?.can_view_history ||
        (comment?.can_delete && comment?.status !== 'deleted') ||
        (comment?.can_moderate && comment?.status !== 'deleted') ||
        comment?.can_pin ||
        comment?.can_resolve;

    function parseBody(value) {
        const parts = [];
        const expression = /@\[([^\]]+)\]\([0-9a-f-]{36}\)|(https?:\/\/[^\s<]+)|(?:ទំព័រ(?:ទី)?\s*|page\s+|p\.)(\d{1,4})\b/gi;
        let start = 0;
        for (const match of String(value).matchAll(expression)) {
            if (match.index > start) parts.push({ type: 'text', value: value.slice(start, match.index) });
            if (match[1]) {
                parts.push({ type: 'mention', value: `@${match[1]}` });
            } else if (match[2]) {
                parts.push({ type: 'link', value: match[2] });
            } else if (match[3]) {
                parts.push({ type: 'page', value: match[0], page: Number(match[3]) });
            }
            start = match.index + match[0].length;
        }
        if (start < value.length) parts.push({ type: 'text', value: value.slice(start) });
        return parts.length ? parts : [{ type: 'text', value }];
    }

    function formatDate(value) {
        if (!value) return '';
        try {
            const date = new Date(value);
            const diffMs = Date.now() - date.getTime();
            const mins = Math.floor(diffMs / 60000);
            if (mins < 1) return 'អម្បាញ់មិញ';
            if (mins < 60) return `${mins} នាទីមុន`;
            const hours = Math.floor(mins / 60);
            if (hours < 24) return `${hours} ម៉ោងមុន`;
            return new Intl.DateTimeFormat('km-KH', {
                day: 'numeric',
                month: 'short'
            }).format(date);
        } catch {
            return '';
        }
    }

    function beginEdit() {
        showMenu = false;
        draft = comment.body || '';
        editing = true;
    }

    function saveEdit() {
        const body = draft.trim();
        if (!body || body === comment.body) {
            editing = false;
            return;
        }
        dispatch('edit', { comment, body });
        editing = false;
    }

    function pickReaction(reactionType) {
        showReactionPicker = false;
        dispatch('reaction', { comment, reaction_type: reactionType });
    }

    function runMenuAction(eventName, detail) {
        showMenu = false;
        dispatch(eventName, detail);
    }
</script>

<svelte:window on:click={() => { showMenu = false; showReactionPicker = false; }} />

{#if comment.status === 'deleted' || comment.status === 'hidden'}
    <div class="flex items-center justify-between gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-100/70 px-3 py-2 text-xs text-slate-400 {depth > 0 ? 'ml-8' : ''}">
        <span class="italic">
            {comment.status === 'deleted' ? 'មតិនេះត្រូវបានលុប។' : 'មតិនេះត្រូវបានលាក់ដោយអ្នកគ្រប់គ្រង។'}
        </span>
        {#if comment.can_moderate && comment.status === 'hidden'}
            <button
                class="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px] font-bold text-teal-700 shadow-sm hover:bg-teal-50"
                on:click|stopPropagation={() => dispatch('moderate', { comment, status: 'visible' })}
            >
                <EyeIcon size={12} /> បង្ហាញវិញ
            </button>
        {/if}
    </div>
{:else}
    <article
        class="group relative rounded-2xl border p-3.5 transition-all {depth > 0
            ? 'ml-7 border-slate-200/80 bg-slate-50/90 shadow-sm'
            : comment.is_pinned
                ? 'border-amber-300/90 bg-gradient-to-br from-amber-50/70 to-white shadow-sm'
                : comment.is_resolved
                    ? 'border-emerald-200 bg-gradient-to-br from-emerald-50/40 to-white shadow-sm'
                    : 'border-slate-200/80 bg-white shadow-sm hover:border-slate-300/90'}"
    >
        {#if depth > 0}
            <span class="pointer-events-none absolute -left-4 top-5 h-px w-3.5 bg-teal-300" aria-hidden="true"></span>
        {/if}

        <div class="flex gap-2.5">
            <div
                class="relative grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full text-xs font-extrabold ring-2 {isInstructor
                    ? 'bg-gradient-to-br from-teal-500 to-emerald-600 text-white ring-teal-100'
                    : 'bg-gradient-to-br from-slate-200 to-slate-300 text-slate-700 ring-slate-100'}"
                aria-hidden="true"
            >
                {#if comment?.author?.avatar_url}
                    <img src={comment.author.avatar_url} alt="" class="h-full w-full object-cover" />
                {:else}
                    <span>{initials}</span>
                {/if}
            </div>

            <div class="min-w-0 flex-1">
                <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0">
                        <div class="flex flex-wrap items-center gap-1.5">
                            <strong class="truncate text-[13px] font-extrabold text-slate-800">{displayName}</strong>
                            {#if isInstructor}
                                <span class="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-extrabold text-teal-700 ring-1 ring-teal-200/70">
                                    <ShieldCheckIcon size={11} /> គ្រូបង្រៀន
                                </span>
                            {/if}
                            {#if comment.is_pinned}
                                <span class="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-800">
                                    <PinIcon size={10} /> Pin
                                </span>
                            {/if}
                            {#if comment.is_resolved}
                                <span class="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700">
                                    <CheckCircle2Icon size={10} /> ដោះស្រាយរួច
                                </span>
                            {/if}
                            {#if comment.can_moderate && comment.report_count > 0}
                                <span class="inline-flex items-center gap-1 rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-extrabold text-orange-700">
                                    <FlagIcon size={10} /> {comment.report_count}
                                </span>
                            {/if}
                        </div>
                        <div class="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                            <time datetime={comment.created_at}>{formatDate(comment.created_at)}</time>
                            {#if comment.edited_at}<span>· បានកែ</span>{/if}
                        </div>
                    </div>

                    {#if hasMenuActions && !editing}
                        <div class="relative shrink-0">
                            <button
                                class="grid h-7 w-7 place-items-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                                on:click|stopPropagation={() => { showMenu = !showMenu; showReactionPicker = false; }}
                                aria-label="ជម្រើសបន្ថែម"
                            >
                                <MoreHorizontalIcon size={16} />
                            </button>

                            {#if showMenu}
                                <div
                                    class="absolute right-0 top-8 z-30 w-44 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 text-xs font-bold text-slate-700 shadow-xl"
                                    on:click|stopPropagation
                                >
                                    {#if comment.can_edit}
                                        <button class="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-slate-50" on:click={beginEdit}>
                                            <PencilIcon size={13} class="text-slate-500" /> កែសម្រួល
                                        </button>
                                    {/if}
                                    {#if comment.can_view_history}
                                        <button class="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-slate-50" on:click={() => runMenuAction('history', comment)}>
                                            <HistoryIcon size={13} class="text-slate-500" /> ប្រវត្តិកែ
                                        </button>
                                    {/if}
                                    {#if comment.can_pin}
                                        <button class="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-amber-50 hover:text-amber-700" on:click={() => runMenuAction('pin', { comment, pinned: !comment.is_pinned })}>
                                            <PinIcon size={13} /> {comment.is_pinned ? 'ដក Pin ចេញ' : 'Pin ចម្លើយសំខាន់'}
                                        </button>
                                    {/if}
                                    {#if comment.can_resolve}
                                        <button class="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-emerald-50 hover:text-emerald-700" on:click={() => runMenuAction('resolve', { comment, resolved: !comment.is_resolved })}>
                                            <CheckCircle2Icon size={13} /> {comment.is_resolved ? 'បើកឡើងវិញ' : 'សម្គាល់ថាដោះស្រាយរួច'}
                                        </button>
                                    {/if}
                                    {#if visible}
                                        <button class="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-slate-50" on:click={() => runMenuAction('copylink', comment)}>
                                            <CopyIcon size={13} class="text-slate-500" /> ចម្លងតំណ
                                        </button>
                                    {/if}
                                    {#if comment.can_moderate}
                                        <button class="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-slate-50" on:click={() => runMenuAction('moderate', { comment, status: visible ? 'hidden' : 'visible' })}>
                                            <EyeOffIcon size={13} class="text-slate-500" /> {visible ? 'លាក់មតិនេះ' : 'បង្ហាញមតិ'}
                                        </button>
                                    {/if}
                                    {#if visible && !comment.can_edit}
                                        <button
                                            class="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-orange-50 hover:text-orange-700 disabled:opacity-50"
                                            disabled={comment.reported_by_me}
                                            on:click={() => runMenuAction('report', comment)}
                                        >
                                            <FlagIcon size={13} /> {comment.reported_by_me ? 'បានរាយការណ៍' : 'រាយការណ៍'}
                                        </button>
                                    {/if}
                                    {#if comment.can_delete}
                                        <button class="flex w-full items-center gap-2 border-t border-slate-100 px-3 py-2 text-left text-red-600 hover:bg-red-50" on:click={() => runMenuAction('delete', comment)}>
                                            <Trash2Icon size={13} /> លុបមតិ
                                        </button>
                                    {/if}
                                </div>
                            {/if}
                        </div>
                    {/if}
                </div>

                {#if editing}
                    <div class="mt-2.5">
                        <textarea
                            bind:value={draft}
                            maxlength="2000"
                            rows="3"
                            aria-label="កែសម្រួលមតិ"
                            class="w-full resize-y rounded-xl border border-teal-400 bg-white p-2.5 text-[13px] text-slate-800 outline-none ring-2 ring-teal-500/15"
                        ></textarea>
                        <div class="mt-2 flex justify-end gap-2">
                            <button class="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50" on:click={() => editing = false}>
                                <XIcon size={13} /> បោះបង់
                            </button>
                            <button class="rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-teal-700" on:click={saveEdit}>
                                រក្សាទុក
                            </button>
                        </div>
                    </div>
                {:else}
                    {#if comment.body}
                        <p class="mt-2 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-slate-700">
                            {#each bodyParts as part}
                                {#if part.type === 'mention'}
                                    <span class="rounded bg-teal-50 px-1 py-0.5 font-extrabold text-teal-700">{part.value}</span>
                                {:else if part.type === 'link'}
                                    <a href={part.value} target="_blank" rel="noopener noreferrer" class="font-semibold text-teal-700 underline hover:text-teal-800">{part.value}</a>
                                {:else if part.type === 'page'}
                                    <button type="button" class="mx-0.5 inline-flex items-center gap-0.5 rounded-md bg-teal-50 px-1.5 py-0.5 text-[11px] font-extrabold text-teal-700 ring-1 ring-teal-200 hover:bg-teal-100" on:click={() => dispatch('goToPage', part.page)}>
                                        📖 {part.value}
                                    </button>
                                {:else}
                                    {part.value}
                                {/if}
                            {/each}
                        </p>
                    {/if}
                    {#if comment.attachment_url}
                        <button
                            type="button"
                            class="mt-2 block overflow-hidden rounded-xl border border-slate-200/80 bg-slate-100 transition hover:opacity-95"
                            on:click={() => dispatch('previewImage', comment.attachment_url)}
                        >
                            <img src={comment.attachment_url} alt={comment.attachment_name || 'រូបភាព'} class="max-h-52 w-auto max-w-full rounded-xl object-contain" loading="lazy" />
                        </button>
                    {/if}

                    {#if visible}
                        <div class="mt-2.5 flex flex-wrap items-center justify-between gap-2 pt-1">
                            <div class="relative flex flex-wrap items-center gap-1.5">
                                {#each activeReactions as r (r.key)}
                                    <button
                                        class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold transition {comment.my_reaction === r.key
                                            ? 'border-teal-300 bg-teal-50 text-teal-700'
                                            : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'}"
                                        on:click|stopPropagation={() => pickReaction(r.key)}
                                        title={r.label}
                                    >
                                        <span>{r.emoji}</span>
                                        <span>{comment.reactions?.[r.key] || 0}</span>
                                    </button>
                                {/each}

                                <button
                                    class="inline-flex h-6 items-center gap-1 rounded-full border border-slate-200/80 bg-slate-50 px-2 text-[11px] font-bold text-slate-500 transition hover:border-teal-300 hover:bg-teal-50 hover:text-teal-700"
                                    on:click|stopPropagation={() => { showReactionPicker = !showReactionPicker; showMenu = false; }}
                                    title="បញ្ចេញអារម្មណ៍"
                                    aria-label="បញ្ចេញអារម្មណ៍"
                                >
                                    <SmilePlusIcon size={13} />
                                </button>

                                {#if showReactionPicker}
                                    <div
                                        class="absolute bottom-8 left-0 z-30 flex items-center gap-1 rounded-full border border-slate-200 bg-white p-1 shadow-lg"
                                        on:click|stopPropagation
                                    >
                                        {#each reactionsList as r (r.key)}
                                            <button
                                                class="grid h-7 w-7 place-items-center rounded-full text-base transition hover:scale-110 hover:bg-teal-50 {comment.my_reaction === r.key ? 'bg-teal-100' : ''}"
                                                on:click={() => pickReaction(r.key)}
                                                title={r.label}
                                            >
                                                {r.emoji}
                                            </button>
                                        {/each}
                                    </div>
                                {/if}
                            </div>

                            <button
                                class="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold text-slate-500 transition hover:bg-teal-50 hover:text-teal-700"
                                on:click={() => dispatch('reply', comment)}
                            >
                                <ReplyIcon size={13} /> ឆ្លើយតប
                            </button>
                        </div>
                    {/if}
                {/if}
            </div>
        </div>
    </article>
{/if}
