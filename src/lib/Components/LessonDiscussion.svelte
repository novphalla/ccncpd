<script>
    import { createEventDispatcher, onDestroy, onMount, tick } from 'svelte';
    import {
        AlertCircleIcon,
        BellIcon,
        BellOffIcon,
        ChevronDownIcon,
        ChevronUpIcon,
        FlagIcon,
        ImagePlusIcon,
        LoaderCircleIcon,
        MessageCircleIcon,
        RefreshCwIcon,
        SearchIcon,
        SendIcon,
        SparklesIcon,
        XIcon
    } from 'lucide-svelte';
    import { supabase } from '$lib/supabaseClient';
    import LessonCommentItem from './LessonCommentItem.svelte';

    export let lesson;
    export let course;
    export let currentUser;
    export let focusCommentId = null;

    const dispatch = createEventDispatcher();
    let comments = [];
    let loading = true;
    let refreshing = false;
    let submitting = false;
    let actionBusy = false;
    let errorMessage = '';
    let composer = '';
    let composerElement;
    let replyTo = null;
    let reportTarget = null;
    let reportReason = 'spam';
    let reportDetails = '';
    let activeLessonId = null;
    let refreshTimer;
    let searchTerm = '';
    let commentFilter = 'all';
    let sortMode = 'newest';
    let subscribed = false;
    let hasMore = false;
    let nextCursor = null;
    let loadingMore = false;
    let totalThreads = 0;
    let mentionSuggestions = [];
    let mentionLoading = false;
    let mentionTimer;
    let historyTarget = null;
    let historyEntries = [];
    let historyLoading = false;
    let copiedNotice = '';
    let selectedFile = null;
    let selectedFilePreview = '';
    let fileInput;
    let previewImageUrl = '';
    let expandedThreads = new Set();
    let aiDrafting = false;
    let realtimeChannel;
    let subscribedLessonId = null;

    $: isStaff = ['admin', 'owner'].includes(currentUser?.role);
    $: if (selectedFile) {
        if (selectedFilePreview) URL.revokeObjectURL(selectedFilePreview);
        selectedFilePreview = URL.createObjectURL(selectedFile);
    } else if (selectedFilePreview) {
        URL.revokeObjectURL(selectedFilePreview);
        selectedFilePreview = '';
    }
    $: if (typeof window !== 'undefined' && lesson?.id && lesson.id !== 'fallback' && lesson.id !== subscribedLessonId) {
        connectDiscussionRealtime(lesson.id);
    }

    const filterChips = [
        { id: 'all', label: 'ទាំងអស់' },
        { id: 'pinned', label: 'Pin' },
        { id: 'resolved', label: 'ដោះស្រាយរួច' },
        { id: 'instructor', label: 'គ្រូបង្រៀន' },
        { id: 'mine', label: 'របស់ខ្ញុំ' }
    ];

    $: topLevelComments = comments.filter(comment => !comment.parent_id);
    $: filteredComments = topLevelComments
        .filter(comment => threadMatches(comment))
        .sort(compareComments);
    $: if (typeof window !== 'undefined' && lesson?.id && lesson.id !== activeLessonId) {
        activeLessonId = lesson.id;
        composer = '';
        replyTo = null;
        loadComments(true);
    }

    function repliesFor(commentId) {
        return comments.filter(comment => comment.parent_id === commentId && comment.status !== 'deleted');
    }

    function commentMatchesSearch(comment) {
        const query = searchTerm.trim().toLocaleLowerCase();
        if (!query) return true;
        return [comment.body, comment.author?.full_name, comment.author?.name_latin]
            .filter(Boolean)
            .some(value => String(value).toLocaleLowerCase().includes(query));
    }

    function isInstructor(comment) {
        return ['admin', 'owner'].includes(comment.author?.role);
    }

    function threadMatches(comment) {
        const activeReplies = repliesFor(comment.id);
        if (comment.status === 'deleted' && activeReplies.length === 0) return false;
        const thread = [comment, ...activeReplies];
        if (!thread.some(commentMatchesSearch)) return false;
        if (commentFilter === 'pinned') return comment.is_pinned;
        if (commentFilter === 'resolved') return comment.is_resolved;
        if (commentFilter === 'instructor') return thread.some(isInstructor);
        if (commentFilter === 'mine') return thread.some(item => item.author_id === currentUser?.id);
        return true;
    }

    function reactionTotal(comment) {
        return Object.values(comment.reactions || {}).reduce((total, value) => total + Number(value || 0), 0);
    }

    function threadReactionTotal(comment) {
        return [comment, ...repliesFor(comment.id)].reduce((total, item) => total + reactionTotal(item), 0);
    }

    function compareComments(left, right) {
        if (left.is_pinned !== right.is_pinned) return left.is_pinned ? -1 : 1;
        if (sortMode === 'popular') return threadReactionTotal(right) - threadReactionTotal(left);
        const difference = new Date(left.created_at).getTime() - new Date(right.created_at).getTime();
        return sortMode === 'newest' ? -difference : difference;
    }

    function apiError(payload, fallback) {
        const message = payload?.error || fallback;
        const translations = {
            Unauthorized: 'សូមចូលគណនីឡើងវិញ។',
            Forbidden: 'អ្នកមិនមានសិទ្ធិធ្វើសកម្មភាពនេះទេ។',
            'Please wait before posting more comments': 'អ្នកបានផ្ញើមតិញឹកញាប់ពេក។ សូមរង់ចាំបន្តិច។',
            'Course discussion is not available': 'ការពិភាក្សាសម្រាប់វគ្គនេះមិនទាន់បើកទេ។'
        };
        return translations[message] || message;
    }

    function formatHistoryDate(value) {
        try {
            return new Intl.DateTimeFormat('km-KH', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
        } catch {
            return '';
        }
    }

    async function markCommentsRead() {
        if (!lesson?.id || lesson.id === 'fallback' || !course?.id || !currentUser) return;

        const latestCommentTime = comments.reduce((latest, comment) => {
            const createdAt = new Date(comment.created_at).getTime();
            return Number.isNaN(createdAt) ? latest : Math.max(latest, createdAt);
        }, 0);

        try {
            const response = await fetch('/api/lesson-comments', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({
                    action: 'mark_read',
                    lesson_id: lesson.id,
                    course_id: course.id,
                    seen_at: latestCommentTime ? new Date(latestCommentTime).toISOString() : new Date().toISOString()
                })
            });

            if (!response.ok) return;
            dispatch('read', { lesson_id: lesson.id, course_id: course.id });
        } catch (error) {
            console.warn('Unable to mark lesson discussion as read:', error);
        }
    }

    function mergeComments(current, incoming) {
        const merged = new Map(current.map(comment => [comment.id, comment]));
        for (const comment of incoming) merged.set(comment.id, comment);
        return [...merged.values()];
    }

    async function loadComments(showLoader = false, append = false) {
        if (!lesson?.id || lesson.id === 'fallback' || !currentUser) return;
        if (append) loadingMore = true;
        else if (showLoader) loading = true;
        else refreshing = true;

        try {
            const pageSize = append ? 20 : Math.min(50, Math.max(20, topLevelComments.length));
            const params = new URLSearchParams({ lesson_id: lesson.id, limit: String(pageSize) });
            if (append && nextCursor) params.set('before', nextCursor);
            if (!append && focusCommentId) params.set('focus_comment_id', focusCommentId);
            const response = await fetch(`/api/lesson-comments?${params.toString()}`, {
                credentials: 'same-origin',
                cache: 'no-store'
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(apiError(payload, 'មិនអាចទាញយកមតិបានទេ។'));
            const incoming = payload.comments || [];
            comments = append || (!showLoader && comments.length > 20)
                ? mergeComments(comments, incoming)
                : incoming;
            subscribed = Boolean(payload.subscribed);
            hasMore = Boolean(payload.has_more);
            nextCursor = payload.next_cursor || null;
            if (!append) totalThreads = Number(payload.total_threads) || 0;
            errorMessage = '';
            dispatch('count', comments.filter(comment => comment.status === 'visible').length);
            await markCommentsRead();
            if (focusCommentId) {
                await tick();
                document.querySelector(`[data-comment-id="${focusCommentId}"]`)?.scrollIntoView({
                    behavior: 'smooth',
                    block: 'center'
                });
            }
        } catch (error) {
            errorMessage = error.message || 'មិនអាចទាញយកមតិបានទេ។';
        } finally {
            loading = false;
            refreshing = false;
            loadingMore = false;
        }
    }

    function clearSelectedFile() {
        selectedFile = null;
        if (fileInput) fileInput.value = '';
    }

    function chooseCommentImage(file) {
        if (!file) return;
        const allowed = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
        if (!allowed.has(file.type)) {
            errorMessage = 'អនុញ្ញាតតែរូបភាព JPG, PNG, WEBP និង GIF ប៉ុណ្ណោះ។';
            return;
        }
        if (file.size > 5 * 1024 * 1024) {
            errorMessage = 'រូបភាពត្រូវមានទំហំមិនលើស 5MB។';
            return;
        }
        selectedFile = file;
        errorMessage = '';
    }

    function handlePaste(event) {
        const items = event.clipboardData?.items || [];
        for (const item of items) {
            if (item.type?.startsWith('image/')) {
                const file = item.getAsFile();
                if (file) {
                    event.preventDefault();
                    chooseCommentImage(file);
                    break;
                }
            }
        }
    }

    function toggleExpandThread(commentId) {
        const next = new Set(expandedThreads);
        if (next.has(commentId)) next.delete(commentId);
        else next.add(commentId);
        expandedThreads = next;
    }

    function connectDiscussionRealtime(lessonId) {
        cleanupDiscussionRealtime();
        if (!supabase || !lessonId) return;
        subscribedLessonId = lessonId;
        realtimeChannel = supabase
            .channel(`lesson-discussion:${lessonId}`, { config: { private: false, broadcast: { self: false } } })
            .on('broadcast', { event: 'comment_update' }, () => {
                if (!submitting && !actionBusy) loadComments(false);
            })
            .subscribe();
    }

    function cleanupDiscussionRealtime() {
        if (realtimeChannel && supabase) {
            supabase.removeChannel(realtimeChannel).catch(() => {});
        }
        realtimeChannel = null;
        subscribedLessonId = null;
    }

    async function draftWithAi() {
        if (!isStaff || aiDrafting) return;
        aiDrafting = true;
        errorMessage = '';
        try {
            const question = replyTo?.body
                ? `សិស្សសួរអំពីមេរៀន "${lesson?.title || ''}" ថា៖ "${replyTo.body}"។ សូមជួយព្រាងចម្លើយខ្លី ច្បាស់ និងសមរម្យជាភាសាខ្មែរ សម្រាប់គ្រូបង្រៀនឆ្លើយតប។`
                : `សូមជួយសរសេរចំណុចសង្ខេបឬសារលើកទឹកចិត្តខ្លីសម្រាប់សិស្សអំពីមេរៀន "${lesson?.title || ''}" ជាភាសាខ្មែរ។`;
            const response = await fetch('/api/ai', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ prompt: question })
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok || !payload.text) throw new Error(payload.error || 'មិនអាចបង្កើតចម្លើយ AI បានទេ។');
            composer = payload.text.trim().slice(0, 2000);
            await tick();
            composerElement?.focus();
        } catch (error) {
            errorMessage = error.message || 'មិនអាចបង្កើតចម្លើយ AI បានទេ។';
        } finally {
            aiDrafting = false;
        }
    }

    async function submitComment() {
        const body = composer.trim();
        if ((!body && !selectedFile) || submitting || !lesson?.id || !course?.id) return;
        submitting = true;
        errorMessage = '';

        try {
            let response;
            if (selectedFile) {
                const form = new FormData();
                form.append('lesson_id', lesson.id);
                form.append('course_id', course.id);
                form.append('body', body);
                if (replyTo?.id) form.append('parent_id', replyTo.id);
                form.append('file', selectedFile);
                response = await fetch('/api/lesson-comments', {
                    method: 'POST',
                    credentials: 'same-origin',
                    body: form
                });
            } else {
                response = await fetch('/api/lesson-comments', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'same-origin',
                    body: JSON.stringify({
                        lesson_id: lesson.id,
                        course_id: course.id,
                        body,
                        parent_id: replyTo?.id || null
                    })
                });
            }
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(apiError(payload, 'មិនអាចផ្ញើមតិបានទេ។'));
            comments = [...comments, payload.comment];
            if (replyTo?.id) {
                const next = new Set(expandedThreads);
                next.add(replyTo.id);
                expandedThreads = next;
            }
            composer = '';
            replyTo = null;
            clearSelectedFile();
            dispatch('count', comments.filter(comment => comment.status === 'visible').length);
        } catch (error) {
            errorMessage = error.message || 'មិនអាចផ្ញើមតិបានទេ។';
        } finally {
            submitting = false;
        }
    }

    async function editComment(event) {
        if (actionBusy) return;
        actionBusy = true;
        errorMessage = '';
        const { comment, body } = event.detail;

        try {
            const response = await fetch('/api/lesson-comments', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ comment_id: comment.id, body })
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(apiError(payload, 'មិនអាចកែមតិបានទេ។'));
            comments = comments.map(item => item.id === payload.comment.id ? payload.comment : item);
        } catch (error) {
            errorMessage = error.message || 'មិនអាចកែមតិបានទេ។';
        } finally {
            actionBusy = false;
        }
    }

    async function deleteComment(event) {
        const comment = event.detail;
        if (actionBusy || !confirm('តើអ្នកពិតជាចង់លុបមតិនេះមែនទេ?')) return;
        actionBusy = true;
        errorMessage = '';

        try {
            const response = await fetch(`/api/lesson-comments?comment_id=${encodeURIComponent(comment.id)}`, {
                method: 'DELETE',
                credentials: 'same-origin'
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(apiError(payload, 'មិនអាចលុបមតិបានទេ។'));
            comments = comments.map(item => item.id === comment.id
                ? { ...item, body: null, status: 'deleted', can_edit: false }
                : item);
            dispatch('count', comments.filter(item => item.status === 'visible').length);
        } catch (error) {
            errorMessage = error.message || 'មិនអាចលុបមតិបានទេ។';
        } finally {
            actionBusy = false;
        }
    }

    async function moderateComment(event) {
        if (actionBusy) return;
        actionBusy = true;
        errorMessage = '';
        const { comment, status } = event.detail;

        try {
            const response = await fetch('/api/lesson-comments', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ action: 'moderate', comment_id: comment.id, status })
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(apiError(payload, 'មិនអាចគ្រប់គ្រងមតិបានទេ។'));
            comments = comments.map(item => item.id === payload.comment.id ? payload.comment : item);
            dispatch('count', comments.filter(item => item.status === 'visible').length);
        } catch (error) {
            errorMessage = error.message || 'មិនអាចគ្រប់គ្រងមតិបានទេ។';
        } finally {
            actionBusy = false;
        }
    }

    async function reactToComment(event) {
        if (actionBusy) return;
        actionBusy = true;
        const { comment, reaction_type } = event.detail;
        try {
            const response = await fetch('/api/lesson-comments', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ action: 'reaction', comment_id: comment.id, reaction_type })
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(apiError(payload, 'មិនអាចដាក់ reaction បានទេ។'));
            comments = comments.map(item => item.id === payload.comment_id
                ? { ...item, reactions: payload.reactions, my_reaction: payload.my_reaction }
                : item);
        } catch (error) {
            errorMessage = error.message || 'មិនអាចដាក់ reaction បានទេ។';
        } finally {
            actionBusy = false;
        }
    }

    async function pinComment(event) {
        if (actionBusy) return;
        actionBusy = true;
        const { comment, pinned } = event.detail;
        try {
            const response = await fetch('/api/lesson-comments', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ action: 'pin', comment_id: comment.id, pinned })
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(apiError(payload, 'មិនអាច Pin comment បានទេ។'));
            comments = comments.map(item => item.id === payload.comment.id
                ? { ...item, ...payload.comment, reactions: item.reactions, my_reaction: item.my_reaction }
                : item);
        } catch (error) {
            errorMessage = error.message || 'មិនអាច Pin comment បានទេ។';
        } finally {
            actionBusy = false;
        }
    }

    async function resolveComment(event) {
        if (actionBusy) return;
        actionBusy = true;
        const { comment, resolved } = event.detail;
        try {
            const response = await fetch('/api/lesson-comments', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ action: 'resolve', comment_id: comment.id, resolved })
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(apiError(payload, 'មិនអាចកំណត់ស្ថានភាពដោះស្រាយបានទេ។'));
            comments = comments.map(item => item.id === payload.comment.id
                ? { ...item, ...payload.comment, reactions: item.reactions, my_reaction: item.my_reaction }
                : item);
        } catch (error) {
            errorMessage = error.message || 'មិនអាចកំណត់ស្ថានភាពដោះស្រាយបានទេ។';
        } finally {
            actionBusy = false;
        }
    }

    async function toggleSubscription() {
        if (actionBusy) return;
        actionBusy = true;
        try {
            const response = await fetch('/api/lesson-comments', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({
                    action: 'subscription',
                    lesson_id: lesson.id,
                    course_id: course.id,
                    subscribed: !subscribed
                })
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(apiError(payload, 'មិនអាចប្ដូរការតាមដានបានទេ។'));
            subscribed = Boolean(payload.subscribed);
        } catch (error) {
            errorMessage = error.message || 'មិនអាចប្ដូរការតាមដានបានទេ។';
        } finally {
            actionBusy = false;
        }
    }

    async function copyCommentLink(event) {
        const comment = event.detail;
        const params = new URLSearchParams({
            openDiscussion: '1',
            course_id: course.id,
            lesson_id: lesson.id,
            comment_id: comment.id
        });
        const link = `${window.location.origin}/?${params.toString()}`;
        try {
            await navigator.clipboard.writeText(link);
            copiedNotice = 'បានចម្លងតំណ Comment រួចហើយ';
            setTimeout(() => { copiedNotice = ''; }, 2500);
        } catch {
            prompt('ចម្លងតំណ Comment:', link);
        }
    }

    async function showEditHistory(event) {
        historyTarget = event.detail;
        historyEntries = [];
        historyLoading = true;
        try {
            const response = await fetch(`/api/lesson-comments?history_comment_id=${encodeURIComponent(historyTarget.id)}`, {
                credentials: 'same-origin',
                cache: 'no-store'
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(apiError(payload, 'មិនអាចទាញប្រវត្តិកែបានទេ។'));
            historyEntries = payload.edits || [];
        } catch (error) {
            errorMessage = error.message || 'មិនអាចទាញប្រវត្តិកែបានទេ។';
            historyTarget = null;
        } finally {
            historyLoading = false;
        }
    }

    function handleComposerInput() {
        clearTimeout(mentionTimer);
        const match = composer.match(/(?:^|\s)@([^@\s]{1,40})$/u);
        if (!match) {
            mentionSuggestions = [];
            return;
        }
        mentionTimer = setTimeout(() => searchMentions(match[1]), 250);
    }

    async function searchMentions(query) {
        mentionLoading = true;
        try {
            const params = new URLSearchParams({ lesson_id: lesson.id, mention_search: query });
            const response = await fetch(`/api/lesson-comments?${params.toString()}`, { credentials: 'same-origin' });
            const payload = await response.json().catch(() => ({}));
            mentionSuggestions = response.ok ? (payload.users || []) : [];
        } finally {
            mentionLoading = false;
        }
    }

    function selectMention(user) {
        const name = user.full_name || user.name_latin || 'សមាជិក';
        composer = composer.replace(/@[^@\s]{1,40}$/u, `@[${name}](${user.id}) `);
        mentionSuggestions = [];
        tick().then(() => composerElement?.focus());
    }

    function beginReply(event) {
        replyTo = event.detail;
        tick().then(() => composerElement?.focus());
    }

    function beginReport(event) {
        reportTarget = event.detail;
        reportReason = 'spam';
        reportDetails = '';
    }

    async function submitReport() {
        if (!reportTarget || actionBusy) return;
        actionBusy = true;
        errorMessage = '';

        try {
            const response = await fetch('/api/lesson-comments', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({
                    action: 'report',
                    comment_id: reportTarget.id,
                    reason: reportReason,
                    details: reportDetails
                })
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(apiError(payload, 'មិនអាចរាយការណ៍មតិបានទេ។'));
            comments = comments.map(item => item.id === reportTarget.id
                ? { ...item, reported_by_me: true }
                : item);
            reportTarget = null;
        } catch (error) {
            errorMessage = error.message || 'មិនអាចរាយការណ៍មតិបានទេ។';
        } finally {
            actionBusy = false;
        }
    }

    function refreshWhenVisible() {
        if (document.visibilityState === 'visible') loadComments(false);
    }

    onMount(() => {
        refreshTimer = setInterval(() => {
            if (document.visibilityState === 'visible' && !submitting && !actionBusy) loadComments(false);
        }, 15000);
        document.addEventListener('visibilitychange', refreshWhenVisible);
    });

    onDestroy(() => {
        clearInterval(refreshTimer);
        clearTimeout(mentionTimer);
        if (selectedFilePreview) URL.revokeObjectURL(selectedFilePreview);
        cleanupDiscussionRealtime();
        document.removeEventListener('visibilitychange', refreshWhenVisible);
    });
</script>

<aside
    class="absolute inset-y-0 right-0 z-50 flex w-[min(96vw,430px)] flex-col bg-slate-50 text-slate-800 shadow-2xl border-l border-slate-200/80"
    aria-label="ការពិភាក្សាមេរៀន"
    on:touchstart|stopPropagation
    on:touchmove|stopPropagation
    on:touchend|stopPropagation
>
    <header class="flex shrink-0 items-center justify-between gap-3 bg-gradient-to-r from-teal-700 via-teal-600 to-emerald-600 px-4 py-3 text-white shadow-sm">
        <div class="flex min-w-0 items-center gap-2.5">
            <span class="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/15 backdrop-blur-sm">
                <MessageCircleIcon size={19} />
            </span>
            <div class="min-w-0">
                <div class="flex items-center gap-2">
                    <h2 class="text-sm font-extrabold tracking-tight">ការពិភាក្សាមេរៀន</h2>
                    {#if topLevelComments.length > 0}
                        <span class="rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-extrabold">{topLevelComments.length}</span>
                    {/if}
                </div>
                <p class="truncate text-[11px] text-teal-100">{lesson?.title || ''}</p>
            </div>
        </div>
        <div class="flex shrink-0 items-center gap-1">
            <button
                class="grid h-8 w-8 place-items-center rounded-full transition {subscribed ? 'bg-white text-teal-700 shadow-sm' : 'bg-white/15 text-white hover:bg-white/25'}"
                on:click={toggleSubscription}
                disabled={actionBusy}
                aria-label={subscribed ? 'ឈប់តាមដានការពិភាក្សា' : 'តាមដានការពិភាក្សា'}
                title={subscribed ? 'កំពុងតាមដាន' : 'តាមដាន និងទទួលការជូនដំណឹង'}
            >
                {#if subscribed}<BellIcon size={15} />{:else}<BellOffIcon size={15} />{/if}
            </button>
            <button
                class="grid h-8 w-8 place-items-center rounded-full bg-white/15 text-white transition hover:bg-white/25 disabled:opacity-50"
                on:click={() => loadComments(false)}
                disabled={refreshing}
                aria-label="ផ្ទុកមតិឡើងវិញ"
                title="ផ្ទុកឡើងវិញ"
            >
                <RefreshCwIcon size={15} class={refreshing ? 'animate-spin' : ''} />
            </button>
            <button
                class="grid h-8 w-8 place-items-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
                on:click={() => dispatch('close')}
                aria-label="បិទការពិភាក្សា"
                title="បិទ"
            >
                <XIcon size={17} />
            </button>
        </div>
    </header>

    <div class="shrink-0 space-y-2 border-b border-slate-200/80 bg-white px-3.5 py-2.5">
        <div class="flex items-center gap-2">
            <label class="flex min-w-0 flex-1 items-center gap-2 rounded-full bg-slate-100 px-3 py-1.5 text-slate-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-teal-500/25">
                <SearchIcon size={14} class="shrink-0" />
                <input
                    bind:value={searchTerm}
                    placeholder="ស្វែងរកមតិ ឬឈ្មោះ..."
                    aria-label="ស្វែងរក comment"
                    class="min-w-0 flex-1 border-0 bg-transparent text-xs text-slate-800 outline-none placeholder:text-slate-400"
                />
                {#if searchTerm}
                    <button class="text-slate-400 hover:text-slate-600" on:click={() => searchTerm = ''} aria-label="សម្អាតការស្វែងរក">
                        <XIcon size={13} />
                    </button>
                {/if}
            </label>
            <select
                bind:value={sortMode}
                aria-label="តម្រៀប comment"
                class="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-600 outline-none focus:border-teal-500"
            >
                <option value="newest">ថ្មីមុន</option>
                <option value="oldest">ចាស់មុន</option>
                <option value="popular">ពេញនិយម</option>
            </select>
        </div>

        <div class="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
            {#each filterChips as chip (chip.id)}
                <button
                    class="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold transition {commentFilter === chip.id
                        ? 'bg-teal-600 text-white shadow-sm'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'}"
                    on:click={() => commentFilter = chip.id}
                >
                    {chip.label}
                </button>
            {/each}
        </div>
    </div>

    {#if errorMessage}
        <div class="mx-3 mt-2.5 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
            <AlertCircleIcon size={15} class="shrink-0" />
            <span class="min-w-0 flex-1">{errorMessage}</span>
            <button on:click={() => errorMessage = ''} aria-label="បិទសារ"><XIcon size={14} /></button>
        </div>
    {/if}

    {#if copiedNotice}
        <div class="mx-3 mt-2.5 rounded-xl border border-teal-200 bg-teal-50 px-3 py-1.5 text-center text-xs font-bold text-teal-700">
            {copiedNotice}
        </div>
    {/if}

    <div class="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3 py-3">
        {#if loading}
            <div class="flex min-h-48 flex-col items-center justify-center gap-2 text-xs text-slate-400">
                <LoaderCircleIcon class="animate-spin text-teal-600" size={24} />
                <span>កំពុងផ្ទុកមតិ...</span>
            </div>
        {:else if filteredComments.length === 0}
            <div class="flex min-h-52 flex-col items-center justify-center gap-1.5 text-center text-slate-400">
                <span class="grid h-12 w-12 place-items-center rounded-2xl bg-teal-50 text-teal-600">
                    <MessageCircleIcon size={24} />
                </span>
                <strong class="mt-1 text-sm text-slate-700">{topLevelComments.length === 0 ? 'មិនទាន់មានការពិភាក្សា' : 'រកមិនឃើញមតិ'}</strong>
                <span class="max-w-xs text-xs">{topLevelComments.length === 0 ? 'សរសេរសំណួរ ឬមតិដំបូងអំពីមេរៀននេះនៅខាងក្រោម។' : 'សូមប្ដូរពាក្យស្វែងរក ឬតម្រងផ្សេង។'}</span>
            </div>
        {:else}
            {#each filteredComments as comment (comment.id)}
                {@const allReplies = repliesFor(comment.id)}
                {@const isExpanded = expandedThreads.has(comment.id) || allReplies.length <= 2 || Boolean(focusCommentId && allReplies.some(r => r.id === focusCommentId))}
                {@const visibleReplies = isExpanded ? allReplies : allReplies.slice(0, 1)}
                <div class="space-y-2">
                    <div data-comment-id={comment.id} class:focused-comment={focusCommentId === comment.id}>
                        <LessonCommentItem
                            {comment}
                            on:reply={beginReply}
                            on:edit={editComment}
                            on:delete={deleteComment}
                            on:report={beginReport}
                            on:moderate={moderateComment}
                            on:reaction={reactToComment}
                            on:pin={pinComment}
                            on:resolve={resolveComment}
                            on:copylink={copyCommentLink}
                            on:history={showEditHistory}
                            on:previewImage={(e) => previewImageUrl = e.detail}
                            on:goToPage={(e) => dispatch('goToPage', e.detail)}
                        />
                    </div>
                    {#each visibleReplies as reply (reply.id)}
                        <div data-comment-id={reply.id} class:focused-comment={focusCommentId === reply.id}>
                            <LessonCommentItem
                                comment={reply}
                                depth={1}
                                on:reply={beginReply}
                                on:edit={editComment}
                                on:delete={deleteComment}
                                on:report={beginReport}
                                on:moderate={moderateComment}
                                on:reaction={reactToComment}
                                on:copylink={copyCommentLink}
                                on:history={showEditHistory}
                                on:previewImage={(e) => previewImageUrl = e.detail}
                                on:goToPage={(e) => dispatch('goToPage', e.detail)}
                            />
                        </div>
                    {/each}
                    {#if allReplies.length > 2}
                        <button
                            class="ml-7 inline-flex items-center gap-1 rounded-full bg-teal-50 px-3 py-1 text-[11px] font-bold text-teal-700 hover:bg-teal-100"
                            on:click={() => toggleExpandThread(comment.id)}
                        >
                            {#if isExpanded}
                                <ChevronUpIcon size={13} /> បង្រួមចម្លើយ
                            {:else}
                                <ChevronDownIcon size={13} /> មើលចម្លើយ {allReplies.length - 1} ទៀត
                            {/if}
                        </button>
                    {/if}
                </div>
            {/each}
            {#if hasMore && !searchTerm && commentFilter === 'all'}
                <div class="pt-1 text-center">
                    <button
                        class="inline-flex items-center gap-1.5 rounded-full border border-teal-200 bg-white px-4 py-1.5 text-xs font-bold text-teal-700 shadow-sm transition hover:bg-teal-50 disabled:opacity-60"
                        on:click={() => loadComments(false, true)}
                        disabled={loadingMore}
                    >
                        {#if loadingMore}<LoaderCircleIcon class="animate-spin" size={14} />{/if}
                        បង្ហាញមតិចាស់បន្ថែម ({Math.max(0, totalThreads - topLevelComments.length)})
                    </button>
                </div>
            {/if}
        {/if}
    </div>

    <div class="relative shrink-0 border-t border-slate-200 bg-white px-3 pb-2.5 pt-2">
        {#if mentionLoading || mentionSuggestions.length}
            <div class="absolute bottom-full left-3 right-3 mb-1.5 max-h-44 overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-xl">
                {#if mentionLoading}
                    <div class="flex items-center gap-2 p-2.5 text-xs text-slate-500">
                        <LoaderCircleIcon class="animate-spin text-teal-600" size={14} /> កំពុងស្វែងរក...
                    </div>
                {:else}
                    {#each mentionSuggestions as user (user.id)}
                        <button
                            class="flex w-full items-center gap-2.5 border-b border-slate-100 px-3 py-2 text-left text-xs text-slate-700 last:border-b-0 hover:bg-teal-50"
                            on:click={() => selectMention(user)}
                        >
                            <span class="grid h-7 w-7 place-items-center rounded-full bg-teal-100 text-[10px] font-extrabold text-teal-700">
                                {(user.full_name || user.name_latin || 'សមាជិក').slice(0, 2)}
                            </span>
                            <strong class="font-bold">{user.full_name || user.name_latin || 'សមាជិក'}</strong>
                        </button>
                    {/each}
                {/if}
            </div>
        {/if}

        {#if replyTo}
            <div class="mb-2 flex items-center justify-between gap-2 rounded-xl border-l-4 border-teal-500 bg-teal-50/80 px-3 py-1.5 text-xs text-teal-800">
                <span class="truncate">កំពុងឆ្លើយតប <strong>{replyTo.author?.full_name || replyTo.author?.name_latin || 'សមាជិក'}</strong></span>
                <button class="rounded-full p-0.5 hover:bg-teal-100" on:click={() => replyTo = null} aria-label="បោះបង់ការឆ្លើយតប">
                    <XIcon size={14} />
                </button>
            </div>
        {/if}

        {#if selectedFile}
            <div class="mb-2 flex items-center gap-2.5 rounded-xl border border-teal-200 bg-teal-50/60 px-3 py-1.5 text-xs text-teal-900">
                {#if selectedFilePreview}
                    <img src={selectedFilePreview} alt="" class="h-10 w-10 shrink-0 rounded-lg object-cover" />
                {/if}
                <span class="min-w-0 flex-1 truncate font-semibold">{selectedFile.name}</span>
                <button class="grid h-6 w-6 place-items-center rounded-full hover:bg-teal-100" on:click={clearSelectedFile} aria-label="លុបរូបភាព">
                    <XIcon size={14} />
                </button>
            </div>
        {/if}

        <div class="flex items-end gap-1.5">
            <label class="grid h-10 w-10 shrink-0 cursor-pointer place-items-center rounded-full bg-slate-100 text-slate-600 transition hover:bg-teal-50 hover:text-teal-700" title="ភ្ជាប់រូបភាព / Screenshot">
                <ImagePlusIcon size={18} />
                <input bind:this={fileInput} type="file" class="hidden" accept=".jpg,.jpeg,.png,.webp,.gif" on:change={(e) => chooseCommentImage(e.currentTarget.files?.[0])} />
            </label>
            {#if isStaff}
                <button
                    type="button"
                    class="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-amber-50 text-amber-600 transition hover:bg-amber-100 disabled:opacity-50"
                    on:click={draftWithAi}
                    disabled={aiDrafting}
                    title="AI ជួយព្រាងចម្លើយ"
                    aria-label="AI ជួយព្រាងចម្លើយ"
                >
                    {#if aiDrafting}<LoaderCircleIcon class="animate-spin" size={17} />{:else}<SparklesIcon size={17} />{/if}
                </button>
            {/if}
            <textarea
                bind:this={composerElement}
                bind:value={composer}
                maxlength="2000"
                rows={composer.includes('\n') || composer.length > 55 ? 3 : 1}
                placeholder="សរសេរមតិ, @mention, ឬ Paste រូបភាព..."
                aria-label="សរសេរមតិ"
                on:input={handleComposerInput}
                on:paste={handlePaste}
                on:keydown={(event) => {
                    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') submitComment();
                }}
                class="max-h-28 min-h-10 flex-1 resize-none rounded-2xl border border-slate-200 bg-slate-100/90 px-3.5 py-2 text-[13px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:ring-2 focus:ring-teal-500/15"
            ></textarea>
            <button
                class="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-teal-600 to-emerald-600 text-white shadow-sm transition hover:brightness-105 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
                on:click={submitComment}
                disabled={(!composer.trim() && !selectedFile) || submitting}
                aria-label="ផ្ញើមតិ"
                title="ផ្ញើ"
            >
                {#if submitting}<LoaderCircleIcon class="animate-spin" size={17} />{:else}<SendIcon size={17} />{/if}
            </button>
        </div>

        <div class="mt-1.5 flex items-center justify-between gap-2 px-1 text-[10px] text-slate-400">
            <span class="truncate">សូមកុំបង្ហោះទិន្នន័យឯកជនអ្នកជំងឺ</span>
            {#if composer.length > 1500}<span class="font-bold">{composer.length}/2000</span>{/if}
        </div>
    </div>
</aside>

{#if previewImageUrl}
    <div class="fixed inset-0 z-[120] grid place-items-center bg-slate-950/85 p-4" role="presentation" on:click={() => previewImageUrl = ''}>
        <button class="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25" on:click={() => previewImageUrl = ''} aria-label="បិទរូបភាព">
            <XIcon size={20} />
        </button>
        <img src={previewImageUrl} alt="រូបភាពក្នុង Comment" class="max-h-[88vh] max-w-full rounded-2xl object-contain shadow-2xl" on:click|stopPropagation />
    </div>
{/if}

{#if reportTarget}
    <div class="fixed inset-0 z-[90] grid place-items-center bg-slate-950/55 p-4" role="presentation" on:click|self={() => reportTarget = null}>
        <dialog open class="static w-full max-w-md rounded-2xl border-0 bg-white p-5 text-slate-800 shadow-2xl" aria-labelledby="report-title">
            <div class="flex items-center justify-between gap-3">
                <h3 id="report-title" class="flex items-center gap-2 text-base font-extrabold"><FlagIcon size={17} class="text-orange-600" /> រាយការណ៍មតិ</h3>
                <button class="grid h-8 w-8 place-items-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200" on:click={() => reportTarget = null} aria-label="បិទ"><XIcon size={16} /></button>
            </div>
            <label for="report-reason" class="mt-3 block text-xs font-bold text-slate-600">មូលហេតុ</label>
            <select id="report-reason" bind:value={reportReason} class="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-teal-500">
                <option value="spam">Spam ឬការផ្សាយពាណិជ្ជកម្ម</option>
                <option value="harassment">ការរំខាន ឬប្រមាថ</option>
                <option value="privacy">បង្ហាញព័ត៌មានឯកជន/អ្នកជំងឺ</option>
                <option value="misinformation">ព័ត៌មានមិនត្រឹមត្រូវ</option>
                <option value="other">ផ្សេងៗ</option>
            </select>
            <label for="report-details" class="mt-3 block text-xs font-bold text-slate-600">ព័ត៌មានបន្ថែម (មិនបង្ខំ)</label>
            <textarea id="report-details" bind:value={reportDetails} maxlength="500" rows="3" class="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-sm outline-none focus:border-teal-500"></textarea>
            <div class="mt-4 flex justify-end gap-2">
                <button class="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50" on:click={() => reportTarget = null}>បោះបង់</button>
                <button class="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50" on:click={submitReport} disabled={actionBusy}>
                    {#if actionBusy}<LoaderCircleIcon class="animate-spin" size={14} />{/if}
                    រាយការណ៍
                </button>
            </div>
        </dialog>
    </div>
{/if}

{#if historyTarget}
    <div class="fixed inset-0 z-[90] grid place-items-center bg-slate-950/55 p-4" role="presentation" on:click|self={() => historyTarget = null}>
        <dialog open class="static max-h-[80vh] w-full max-w-md overflow-y-auto rounded-2xl border-0 bg-white p-5 text-slate-800 shadow-2xl" aria-labelledby="history-title">
            <div class="flex items-center justify-between gap-3">
                <h3 id="history-title" class="text-base font-extrabold">ប្រវត្តិកែ Comment</h3>
                <button class="grid h-8 w-8 place-items-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200" on:click={() => historyTarget = null} aria-label="បិទ"><XIcon size={16} /></button>
            </div>
            {#if historyLoading}
                <div class="flex min-h-24 items-center justify-center gap-2 text-xs text-slate-500"><LoaderCircleIcon class="animate-spin text-teal-600" size={18} /> កំពុងផ្ទុក...</div>
            {:else if historyEntries.length === 0}
                <div class="flex min-h-24 items-center justify-center text-xs text-slate-400">មិនមានប្រវត្តិកែទេ។</div>
            {:else}
                <div class="mt-3 space-y-2.5">
                    {#each historyEntries as entry (entry.id)}
                        <section class="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                            <time datetime={entry.edited_at} class="text-[11px] font-bold text-slate-500">{formatHistoryDate(entry.edited_at)}</time>
                            <div class="mt-2"><small class="text-[10px] font-extrabold text-slate-500">មុនកែ</small><p class="mt-0.5 whitespace-pre-wrap break-words text-xs text-slate-600">{entry.previous_body}</p></div>
                            <div class="mt-2"><small class="text-[10px] font-extrabold text-teal-700">ក្រោយកែ</small><p class="mt-0.5 whitespace-pre-wrap break-words text-xs text-slate-800">{entry.new_body}</p></div>
                        </section>
                    {/each}
                </div>
            {/if}
        </dialog>
    </div>
{/if}

<style>
    .focused-comment {
        border-radius: 1rem;
        animation: comment-focus 2.5s ease-out;
    }
    @keyframes comment-focus {
        0%, 35% { background: #fef3c7; box-shadow: 0 0 0 3px #f59e0b; }
        100% { background: transparent; box-shadow: 0 0 0 0 transparent; }
    }
    .no-scrollbar::-webkit-scrollbar { display: none; }
    .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
</style>
