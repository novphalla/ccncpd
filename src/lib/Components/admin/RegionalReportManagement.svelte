<script>
    import { createEventDispatcher, onMount } from 'svelte';
    import {
        AwardIcon,
        Building2Icon,
        CheckCircle2Icon,
        DownloadIcon,
        FileSpreadsheetIcon,
        LoaderCircleIcon,
        MapPinIcon,
        RefreshCwIcon,
        SearchIcon,
        UsersIcon
    } from 'lucide-svelte';

    export let courses = [];

    const dispatch = createEventDispatcher();

    let courseId = '';
    let province = '';
    let workplace = '';
    let status = '';
    let search = '';
    let page = 1;
    const pageSize = 50;

    let activeView = 'province'; // 'province' | 'workplace' | 'students'
    let loading = true;
    let exporting = false;
    let errorMessage = '';

    let totals = {
        members: 0,
        participants: 0,
        enrolled: 0,
        tested: 0,
        passed: 0,
        failed: 0,
        certified: 0,
        pass_rate: 0,
        avg_score: 0
    };
    let byProvince = [];
    let byWorkplace = [];
    let rows = [];
    let totalRows = 0;
    let provinceOptions = [];
    let workplaceOptions = [];
    let searchTimer;

    $: totalPages = Math.max(1, Math.ceil(totalRows / pageSize));

    onMount(() => {
        loadReport();
    });

    function buildParams(extra = {}) {
        const params = new URLSearchParams();
        if (courseId) params.set('course_id', courseId);
        if (province) params.set('province', province);
        if (workplace) params.set('workplace', workplace);
        if (status) params.set('status', status);
        if (search.trim()) params.set('q', search.trim());
        params.set('page', String(extra.page || page));
        params.set('page_size', String(pageSize));
        if (extra.export) params.set('export', '1');
        return params.toString();
    }

    async function loadReport(resetPage = false) {
        if (resetPage) page = 1;
        loading = true;
        errorMessage = '';
        try {
            const response = await fetch(`/api/admin/regional-report?${buildParams()}`, {
                credentials: 'same-origin',
                cache: 'no-store'
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.error || 'មិនអាចទាញរបាយការណ៍បានទេ។');
            totals = payload.totals || totals;
            byProvince = payload.by_province || [];
            byWorkplace = payload.by_workplace || [];
            rows = payload.rows || [];
            totalRows = payload.total_rows || 0;
            if (payload.provinces) provinceOptions = payload.provinces;
            if (payload.workplaces) workplaceOptions = payload.workplaces;
        } catch (error) {
            errorMessage = error.message || 'មិនអាចទាញរបាយការណ៍បានទេ។';
        } finally {
            loading = false;
        }
    }

    function scheduleSearch() {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => loadReport(true), 350);
    }

    function drillProvince(name) {
        province = name;
        activeView = 'students';
        loadReport(true);
    }

    function drillWorkplace(name) {
        workplace = name;
        activeView = 'students';
        loadReport(true);
    }

    function resetFilters() {
        courseId = '';
        province = '';
        workplace = '';
        status = '';
        search = '';
        loadReport(true);
    }

    async function ensureXlsxLoaded() {
        if (typeof window === 'undefined') return null;
        if (window.XLSX) return window.XLSX;
        return new Promise((resolve) => {
            const script = document.createElement('script');
            script.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
            script.onload = () => resolve(window.XLSX || null);
            script.onerror = () => resolve(null);
            document.head.appendChild(script);
        });
    }

    function downloadCsvFallback(filename, headers, tableRows) {
        const escapeCell = (val) => {
            const text = String(val ?? '');
            return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
        };
        const csvContent = [headers, ...tableRows].map(r => r.map(escapeCell).join(',')).join('\n');
        const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = filename;
        link.click();
        URL.revokeObjectURL(link.href);
    }

    function formatStudentExportRow(item, index) {
        return {
            'ល.រ': index + 1,
            'ឈ្មោះ (ខ្មែរ)': item.full_name,
            'ឈ្មោះ (ឡាតាំង)': item.name_latin,
            'ភេទ': item.gender,
            'លេខទូរស័ព្ទ': item.phone_number,
            'តួនាទី': item.position,
            'មន្ទីរពេទ្យ/កន្លែងធ្វើការ': item.workplace,
            'រាជធានី/ខេត្ត': item.province,
            'អាជ្ញាប័ណ្ណ': item.license_status,
            'លេខអាជ្ញាប័ណ្ណ': item.license_number,
            'វគ្គសិក្សា': item.course_summary || (item.enrolled_count ? `${item.enrolled_count} វគ្គ` : '—'),
            'ចុះឈ្មោះ': item.is_enrolled ? 'បានចុះឈ្មោះ' : 'មិនទាន់',
            'ពិន្ទុ Pre-Test (%)': item.best_pre_score ?? '',
            'ពិន្ទុ Post-Test (%)': item.best_post_score ?? '',
            'លទ្ធផលប្រឡង': item.passed ? 'ជាប់' : (item.tested ? 'ធ្លាក់' : 'មិនទាន់ប្រឡង'),
            'លិខិតបញ្ជាក់': item.cert_issued ? `ចេញរួច (${item.cert_code})` : (item.has_certificate ? 'មានសិទ្ធិទទួល' : 'មិនទាន់')
        };
    }

    function formatGroupExportRow(item, index, includeProvince = false) {
        const base = {
            'ល.រ': index + 1,
            [includeProvince ? 'មន្ទីរពេទ្យ / កន្លែងធ្វើការ' : 'រាជធានី / ខេត្ត']: item.name
        };
        if (includeProvince) base['រាជធានី / ខេត្ត'] = item.province || '';
        return {
            ...base,
            'សមាជិកសរុប': item.members,
            'អ្នកចូលរួមវគ្គ': item.participants,
            'អត្រាចូលរួម (%)': item.participation_rate,
            'បានចុះឈ្មោះវគ្គ': item.enrolled,
            'បានប្រឡង': item.tested,
            'ប្រឡងជាប់': item.passed,
            'ប្រឡងធ្លាក់': item.failed,
            'អត្រាជាប់ (%)': item.pass_rate,
            'មធ្យមភាគពិន្ទុ (%)': item.avg_score,
            'លិខិតបញ្ជាក់': item.certified
        };
    }

    async function exportReport(format = 'xlsx') {
        if (exporting) return;
        exporting = true;
        errorMessage = '';
        try {
            const response = await fetch(`/api/admin/regional-report?${buildParams({ export: true })}`, {
                credentials: 'same-origin',
                cache: 'no-store'
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.error || 'មិនអាច Export ទិន្នន័យបានទេ។');

            const dateTag = new Date().toISOString().split('T')[0];
            const scopeTag = province ? `_${province.replace(/\s+/g, '_')}` : '';
            const studentRows = (payload.rows || []).map(formatStudentExportRow);
            const provRows = (payload.by_province || []).map((item, i) => formatGroupExportRow(item, i, false));
            const workRows = (payload.by_workplace || []).map((item, i) => formatGroupExportRow(item, i, true));

            const XLSX = format === 'xlsx' ? await ensureXlsxLoaded() : null;
            if (XLSX && format === 'xlsx') {
                const wb = XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(provRows.length ? provRows : [{ 'ព័ត៌មាន': 'គ្មានទិន្នន័យ' }]), 'តាមខេត្ត');
                XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(workRows.length ? workRows : [{ 'ព័ត៌មាន': 'គ្មានទិន្នន័យ' }]), 'តាមមន្ទីរពេទ្យ');
                XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(studentRows.length ? studentRows : [{ 'ព័ត៌មាន': 'គ្មានទិន្នន័យ' }]), 'បញ្ជីសិស្សលម្អិត');
                XLSX.writeFile(wb, `CCN_Regional_Report${scopeTag}_${dateTag}.xlsx`);
            } else {
                const headers = studentRows.length ? Object.keys(studentRows[0]) : ['No Data'];
                const matrix = studentRows.map(obj => headers.map(h => obj[h]));
                downloadCsvFallback(`CCN_Regional_Report${scopeTag}_${dateTag}.csv`, headers, matrix);
            }
        } catch (error) {
            errorMessage = error.message || 'បរាជ័យក្នុងការ Export ឯកសារ។';
        } finally {
            exporting = false;
        }
    }
</script>

<section class="space-y-5">
    <!-- Header & Export Controls -->
    <div class="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
                <h2 class="flex items-center gap-2 text-xl font-black text-slate-900">
                    <MapPinIcon size={22} class="text-blue-600" />
                    របាយការណ៍លម្អិតតាមរាជធានី/ខេត្ត និងមន្ទីរពេទ្យ
                </h2>
                <p class="mt-1 text-xs text-slate-500">
                    វិភាគចំនួនសមាជិក អ្នកចូលរួមវគ្គសិក្សា ពិន្ទុប្រឡង និងសិទ្ធិទទួលលិខិតបញ្ជាក់ រួចទាញយកជា Excel (.xlsx)។
                </p>
            </div>
            <div class="flex flex-wrap gap-2">
                <button class="btn btn-sm border-slate-200 bg-white text-slate-700 hover:bg-slate-50" on:click={() => loadReport(false)} disabled={loading}>
                    <RefreshCwIcon size={14} class={loading ? 'animate-spin' : ''} /> ផ្ទុកឡើងវិញ
                </button>
                <button class="btn btn-sm bg-emerald-600 text-white hover:bg-emerald-700 border-0" on:click={() => exportReport('xlsx')} disabled={exporting || loading}>
                    {#if exporting}<LoaderCircleIcon size={14} class="animate-spin" />{:else}<FileSpreadsheetIcon size={14} />{/if}
                    Export Excel (.xlsx)
                </button>
                <button class="btn btn-sm border-slate-300 bg-white text-slate-700 hover:bg-slate-100" on:click={() => exportReport('csv')} disabled={exporting || loading}>
                    <DownloadIcon size={14} /> CSV
                </button>
            </div>
        </div>

        <!-- Filters -->
        <div class="mt-4 grid grid-cols-1 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2 lg:grid-cols-5">
            <div>
                <label class="mb-1 block text-[11px] font-bold text-slate-500" for="rep-course">វគ្គសិក្សា</label>
                <select id="rep-course" bind:value={courseId} on:change={() => loadReport(true)} class="select select-bordered select-sm w-full bg-slate-50">
                    <option value="">-- វគ្គសិក្សាទាំងអស់ (សមាជិកសរុប) --</option>
                    {#each courses as c (c.id)}
                        <option value={c.id}>{c.title}</option>
                    {/each}
                </select>
            </div>
            <div>
                <label class="mb-1 block text-[11px] font-bold text-slate-500" for="rep-province">រាជធានី / ខេត្ត</label>
                <select id="rep-province" bind:value={province} on:change={() => loadReport(true)} class="select select-bordered select-sm w-full bg-slate-50">
                    <option value="">-- ទាំងអស់ --</option>
                    {#each provinceOptions as p (p.name)}
                        <option value={p.name}>{p.name} ({p.count})</option>
                    {/each}
                </select>
            </div>
            <div>
                <label class="mb-1 block text-[11px] font-bold text-slate-500" for="rep-workplace">មន្ទីរពេទ្យ / កន្លែងធ្វើការ</label>
                <input
                    id="rep-workplace"
                    list="workplace-suggestions"
                    bind:value={workplace}
                    on:input={scheduleSearch}
                    placeholder="វាយឈ្មោះមន្ទីរពេទ្យ..."
                    class="input input-bordered input-sm w-full bg-slate-50"
                />
                <datalist id="workplace-suggestions">
                    {#each workplaceOptions as w (w.name)}
                        <option value={w.name}>{w.name} ({w.count})</option>
                    {/each}
                </datalist>
            </div>
            <div>
                <label class="mb-1 block text-[11px] font-bold text-slate-500" for="rep-status">ស្ថានភាពសិក្សា</label>
                <select id="rep-status" bind:value={status} on:change={() => loadReport(true)} class="select select-bordered select-sm w-full bg-slate-50">
                    <option value="">-- ទាំងអស់ --</option>
                    <option value="enrolled">បានចុះឈ្មោះវគ្គ</option>
                    <option value="passed">ប្រឡងជាប់ (Post-Test)</option>
                    <option value="failed">ប្រឡងមិនទាន់ជាប់</option>
                    <option value="certified">មានលិខិតបញ្ជាក់/សិទ្ធិទទួល</option>
                    <option value="not_enrolled">មិនទាន់ចូលរួមវគ្គនេះ</option>
                </select>
            </div>
            <div>
                <label class="mb-1 block text-[11px] font-bold text-slate-500" for="rep-search">ស្វែងរកសិស្ស</label>
                <div class="relative">
                    <SearchIcon size={14} class="absolute left-2.5 top-2 text-slate-400" />
                    <input
                        id="rep-search"
                        bind:value={search}
                        on:input={scheduleSearch}
                        placeholder="ឈ្មោះ ឬ ទូរស័ព្ទ..."
                        class="input input-bordered input-sm w-full bg-slate-50 pl-8"
                    />
                </div>
            </div>
        </div>

        {#if courseId || province || workplace || status || search}
            <div class="mt-3 flex items-center justify-between text-xs">
                <span class="text-slate-500">សមាជិកសរុបតាមតំបន់៖ <strong>{totals.members.toLocaleString()}</strong> នាក់ · បង្ហាញក្នុងបញ្ជី៖ <strong>{totalRows.toLocaleString()}</strong> នាក់</span>
                <button class="font-bold text-blue-600 hover:underline" on:click={resetFilters}>សម្អាតតម្រងទាំងអស់</button>
            </div>
        {/if}
    </div>

    {#if errorMessage}
        <div class="rounded-xl border border-red-200 bg-red-50 p-4 text-xs font-bold text-red-700">{errorMessage}</div>
    {/if}

    <!-- KPI Cards -->
    <div class="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div class="flex items-center gap-2 text-xs font-bold text-slate-500"><UsersIcon size={14} class="text-blue-600" /> សមាជិកសរុប</div>
            <div class="mt-1 text-2xl font-black text-slate-900">{totals.members.toLocaleString()}</div>
        </div>
        <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div class="flex items-center gap-2 text-xs font-bold text-slate-500"><Building2Icon size={14} class="text-indigo-600" /> អ្នកចូលរួមវគ្គ</div>
            <div class="mt-1 text-2xl font-black text-indigo-700">
                {totals.participants.toLocaleString()}
                {#if totals.members > 0}
                    <span class="text-xs font-bold text-slate-400">({Math.round((totals.participants / totals.members) * 1000) / 10}%)</span>
                {/if}
            </div>
        </div>
        <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div class="flex items-center gap-2 text-xs font-bold text-slate-500"><CheckCircle2Icon size={14} class="text-emerald-600" /> ប្រឡងជាប់</div>
            <div class="mt-1 text-2xl font-black text-emerald-700">{totals.passed.toLocaleString()} <span class="text-xs font-bold text-slate-400">/ {totals.tested.toLocaleString()}</span></div>
        </div>
        <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div class="text-xs font-bold text-slate-500">អត្រាជាប់ & មធ្យមភាគ</div>
            <div class="mt-1 text-2xl font-black text-blue-700">{totals.pass_rate}% <span class="text-xs font-semibold text-slate-400">({totals.avg_score}%)</span></div>
        </div>
        <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div class="flex items-center gap-2 text-xs font-bold text-slate-500"><AwardIcon size={14} class="text-amber-600" /> លិខិតបញ្ជាក់</div>
            <div class="mt-1 text-2xl font-black text-amber-700">{totals.certified.toLocaleString()}</div>
        </div>
    </div>

    <!-- View Tabs -->
    <div class="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div class="flex flex-wrap gap-1 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
            <button
                class="rounded-xl px-4 py-2 text-xs font-extrabold transition {activeView === 'province' ? 'bg-blue-700 text-white shadow-sm' : 'text-slate-600 hover:bg-white'}"
                on:click={() => activeView = 'province'}
            >
                📍 តាមរាជធានី/ខេត្ត ({byProvince.length})
            </button>
            <button
                class="rounded-xl px-4 py-2 text-xs font-extrabold transition {activeView === 'workplace' ? 'bg-blue-700 text-white shadow-sm' : 'text-slate-600 hover:bg-white'}"
                on:click={() => activeView = 'workplace'}
            >
                🏥 តាមមន្ទីរពេទ្យ / កន្លែងធ្វើការ ({byWorkplace.length})
            </button>
            <button
                class="rounded-xl px-4 py-2 text-xs font-extrabold transition {activeView === 'students' ? 'bg-blue-700 text-white shadow-sm' : 'text-slate-600 hover:bg-white'}"
                on:click={() => activeView = 'students'}
            >
                👤 បញ្ជីសិស្សលម្អិត ({totalRows.toLocaleString()})
            </button>
        </div>

        {#if loading}
            <div class="flex h-56 items-center justify-center"><LoaderCircleIcon size={28} class="animate-spin text-blue-600" /></div>
        {:else if activeView === 'province'}
            <div class="overflow-x-auto">
                <table class="table table-sm w-full">
                    <thead class="bg-slate-50 text-xs text-slate-600">
                        <tr>
                            <th>#</th>
                            <th>រាជធានី / ខេត្ត</th>
                            <th class="text-right">សមាជិកសរុប</th>
                            <th class="text-right">ចូលរួមវគ្គ</th>
                            <th class="text-right">បានប្រឡង</th>
                            <th class="text-right">ប្រឡងជាប់</th>
                            <th class="text-right">អត្រាជាប់</th>
                            <th class="text-right">មធ្យមភាគ</th>
                            <th class="text-right">សញ្ញាបត្រ</th>
                        </tr>
                    </thead>
                    <tbody>
                        {#each byProvince as row, i (row.name)}
                            <tr class="hover cursor-pointer" on:click={() => drillProvince(row.name)} title="ចុចដើម្បីមើលសិស្សក្នុងខេត្តនេះ">
                                <td class="text-xs text-slate-400">{i + 1}</td>
                                <td class="font-bold text-blue-700 hover:underline">{row.name}</td>
                                <td class="text-right font-bold">{row.members.toLocaleString()}</td>
                                <td class="text-right font-semibold text-indigo-700">{row.participants.toLocaleString()} <span class="text-[10px] text-slate-400">({row.participation_rate}%)</span></td>
                                <td class="text-right">{row.tested.toLocaleString()}</td>
                                <td class="text-right font-bold text-emerald-700">{row.passed.toLocaleString()}</td>
                                <td class="text-right">
                                    <span class="badge badge-xs {row.pass_rate >= 70 ? 'badge-success' : row.pass_rate > 0 ? 'badge-warning' : 'badge-ghost'}">{row.pass_rate}%</span>
                                </td>
                                <td class="text-right text-xs">{row.avg_score}%</td>
                                <td class="text-right font-bold text-amber-700">{row.certified.toLocaleString()}</td>
                            </tr>
                        {:else}
                            <tr><td colspan="9" class="py-10 text-center text-xs text-slate-400">គ្មានទិន្នន័យ</td></tr>
                        {/each}
                    </tbody>
                </table>
            </div>
        {:else if activeView === 'workplace'}
            <div class="overflow-x-auto">
                <table class="table table-sm w-full">
                    <thead class="bg-slate-50 text-xs text-slate-600">
                        <tr>
                            <th>#</th>
                            <th>មន្ទីរពេទ្យ / កន្លែងធ្វើការ</th>
                            <th>រាជធានី / ខេត្ត</th>
                            <th class="text-right">សមាជិកសរុប</th>
                            <th class="text-right">ចូលរួមវគ្គ</th>
                            <th class="text-right">ប្រឡងជាប់</th>
                            <th class="text-right">អត្រាជាប់</th>
                            <th class="text-right">សញ្ញាបត្រ</th>
                        </tr>
                    </thead>
                    <tbody>
                        {#each byWorkplace as row, i (`${row.name}-${i}`)}
                            <tr class="hover cursor-pointer" on:click={() => drillWorkplace(row.name)} title="ចុចដើម្បីមើលសិស្សនៅទីតាំងនេះ">
                                <td class="text-xs text-slate-400">{i + 1}</td>
                                <td class="font-bold text-blue-700 hover:underline">{row.name}</td>
                                <td class="text-xs text-slate-500">{row.province}</td>
                                <td class="text-right font-bold">{row.members.toLocaleString()}</td>
                                <td class="text-right font-semibold text-indigo-700">{row.participants.toLocaleString()}</td>
                                <td class="text-right font-bold text-emerald-700">{row.passed.toLocaleString()}</td>
                                <td class="text-right"><span class="badge badge-xs badge-ghost">{row.pass_rate}%</span></td>
                                <td class="text-right font-bold text-amber-700">{row.certified.toLocaleString()}</td>
                            </tr>
                        {:else}
                            <tr><td colspan="8" class="py-10 text-center text-xs text-slate-400">គ្មានទិន្នន័យ</td></tr>
                        {/each}
                    </tbody>
                </table>
            </div>
        {:else}
            <div class="overflow-x-auto">
                <table class="table table-sm w-full">
                    <thead class="bg-slate-50 text-xs text-slate-600">
                        <tr>
                            <th>ឈ្មោះសិស្ស</th>
                            <th>ទូរស័ព្ទ</th>
                            <th>មន្ទីរពេទ្យ / កន្លែងធ្វើការ</th>
                            <th>ខេត្ត</th>
                            <th>វគ្គសិក្សា</th>
                            <th class="text-right">ពិន្ទុ Post</th>
                            <th>លទ្ធផល</th>
                            <th>សញ្ញាបត្រ</th>
                        </tr>
                    </thead>
                    <tbody>
                        {#each rows as item (item.id)}
                            <tr class="hover">
                                <td>
                                    <button class="text-left font-bold text-slate-800 hover:text-blue-700 hover:underline" on:click={() => dispatch('viewUserProfile', item)}>
                                        {item.full_name}
                                    </button>
                                    <div class="text-[10px] text-slate-400">{item.name_latin} · {item.position}</div>
                                </td>
                                <td class="text-xs font-mono">{item.phone_number}</td>
                                <td class="max-w-[200px] truncate text-xs" title={item.workplace}>{item.workplace}</td>
                                <td class="text-xs font-semibold">{item.province}</td>
                                <td class="max-w-[200px] truncate text-xs" title={item.course_summary}>{item.course_summary || '—'}</td>
                                <td class="text-right font-bold text-xs">{item.best_post_score !== null ? `${item.best_post_score}%` : '—'}</td>
                                <td>
                                    {#if item.passed}
                                        <span class="badge badge-xs badge-success text-white">ជាប់</span>
                                    {:else if item.tested}
                                        <span class="badge badge-xs badge-error text-white">ធ្លាក់</span>
                                    {:else if item.is_enrolled}
                                        <span class="badge badge-xs badge-info text-white">បានចុះឈ្មោះ</span>
                                    {:else}
                                        <span class="badge badge-xs badge-ghost">មិនទាន់ប្រឡង</span>
                                    {/if}
                                </td>
                                <td class="text-xs">
                                    {#if item.cert_issued}
                                        <span class="font-bold text-emerald-700">✓ {item.cert_code}</span>
                                    {:else if item.has_certificate}
                                        <span class="text-amber-700 font-semibold">មានសិទ្ធិទទួល</span>
                                    {:else}
                                        <span class="text-slate-400">—</span>
                                    {/if}
                                </td>
                            </tr>
                        {:else}
                            <tr><td colspan="8" class="py-10 text-center text-xs text-slate-400">គ្មានសិស្សត្រូវតាមលក្ខខណ្ឌ</td></tr>
                        {/each}
                    </tbody>
                </table>
            </div>

            {#if totalPages > 1}
                <div class="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs">
                    <span class="text-slate-500">ទំព័រ {page} / {totalPages} ({totalRows.toLocaleString()} នាក់)</span>
                    <div class="flex gap-2">
                        <button class="btn btn-xs" disabled={page <= 1} on:click={() => { page -= 1; loadReport(false); }}>មុន</button>
                        <button class="btn btn-xs" disabled={page >= totalPages} on:click={() => { page += 1; loadReport(false); }}>បន្ទាប់</button>
                    </div>
                </div>
            {/if}
        {/if}
    </div>
</section>
