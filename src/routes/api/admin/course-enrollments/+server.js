import { json as kitJson } from '@sveltejs/kit';
import { getRequestUserId, serviceClient } from '$lib/server/requestAuth';

const ADMIN_ROLES = new Set(['admin', 'owner']);
const ALLOWED_STATUSES = new Set(['all', 'pending_payment', 'registered', 'approved', 'rejected', 'waived', 'cancelled', 'completed']);
const ALLOWED_PRICING = new Set(['all', 'free', 'paid']);

function json(body, init = {}) {
    return kitJson(body, {
        ...init,
        headers: { 'Cache-Control': 'private, no-store', ...(init.headers || {}) }
    });
}

function validUuid(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
}

async function requireAdmin(event, supabase) {
    const userId = await getRequestUserId(event);
    if (!validUuid(userId)) return null;
    const { data, error } = await supabase.from('users').select('id, role').eq('id', userId).maybeSingle();
    return !error && data && ADMIN_ROLES.has(data.role) ? data : null;
}

function parseIsoOrNull(value) {
    const raw = String(value || '').trim();
    if (!raw) return null;
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

const EXPORT_COLUMNS = `
    id, course_id, user_id, status, pricing_type, price, original_price, discount_amount, final_price, currency,
    payment_status, coupon_code, payment_proof_url, payment_note, payment_reference, payment_submitted_at,
    waiver_reason, registered_at, approved_at, approved_by,
    course:courses!course_enrollments_course_id_fkey(title),
    member:users!course_enrollments_user_id_fkey(full_name, name_latin, phone_number, gender, profile_data),
    approver:users!course_enrollments_approved_by_fkey(full_name, name_latin)
`;

function buildFilteredQuery(supabase, { status, pricing, courseId, dateFrom, dateTo }) {
    let query = supabase
        .from('course_enrollments')
        .select(EXPORT_COLUMNS, { count: 'exact' })
        .order('registered_at', { ascending: false })
        .order('id', { ascending: false });

    if (status === 'pending_payment') {
        query = query.or('status.eq.pending_payment,payment_status.eq.pending');
    } else if (status && status !== 'all') {
        query = query.or(`status.eq.${status},payment_status.eq.${status}`);
    }

    if (pricing === 'free') {
        query = query.neq('pricing_type', 'paid');
    } else if (pricing && pricing !== 'all') {
        query = query.eq('pricing_type', pricing);
    }

    if (courseId) query = query.eq('course_id', courseId);
    if (dateFrom) query = query.gte('registered_at', dateFrom);
    if (dateTo) query = query.lte('registered_at', dateTo);
    return query;
}

async function fetchExportRows(supabase, filters) {
    const batchSize = 1000;
    const first = await buildFilteredQuery(supabase, filters).range(0, batchSize - 1);
    if (first.error) throw first.error;

    const total = first.count ?? first.data?.length ?? 0;
    const rows = [...(first.data || [])];

    if (total > rows.length) {
        const offsets = [];
        for (let from = batchSize; from < total; from += batchSize) offsets.push(from);

        for (let i = 0; i < offsets.length; i += 4) {
            const slice = offsets.slice(i, i + 4);
            const results = await Promise.all(
                slice.map(from => buildFilteredQuery(supabase, filters).range(from, from + batchSize - 1))
            );
            for (const res of results) {
                if (res.error) throw res.error;
                if (res.data?.length) rows.push(...res.data);
            }
        }
    }

    const q = filters.search.toLowerCase();
    if (!q) return rows;

    return rows.filter(row => {
        const searchable = [
            row.member?.full_name,
            row.member?.name_latin,
            row.member?.phone_number,
            row.course?.title,
            row.status,
            row.payment_status,
            row.payment_note,
            row.payment_reference
        ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
        return searchable.includes(q);
    });
}

export async function GET(event) {
    try {
        const supabase = serviceClient(event.platform);
        if (!supabase) return json({ error: 'Enrollment service unavailable' }, { status: 503 });

        const admin = await requireAdmin(event, supabase);
        if (!admin) return json({ error: 'Forbidden' }, { status: 403 });

        const params = event.url.searchParams;
        const rawStatus = (params.get('status') || 'all').trim();
        const rawPricing = (params.get('pricing') || 'all').trim();
        const status = ALLOWED_STATUSES.has(rawStatus) ? rawStatus : 'all';
        const pricing = ALLOWED_PRICING.has(rawPricing) ? rawPricing : 'all';
        const rawCourseId = params.get('course_id') || '';
        const courseId = validUuid(rawCourseId) ? rawCourseId : null;
        const dateFrom = parseIsoOrNull(params.get('from'));
        const dateTo = parseIsoOrNull(params.get('to'));
        const search = (params.get('q') || '').trim();
        const page = Math.max(1, Number(params.get('page') || 1) || 1);
        const pageSize = Math.min(100, Math.max(1, Number(params.get('page_size') || 10) || 10));
        const includeSummary = params.get('include_summary') !== '0';
        const isExport = params.get('export') === '1';

        if (isExport) {
            const rows = await fetchExportRows(supabase, { status, pricing, courseId, dateFrom, dateTo, search });
            return json({ rows });
        }

        const { data, error } = await supabase.rpc('admin_course_enrollment_dashboard', {
            p_status: status,
            p_pricing: pricing,
            p_course_id: courseId,
            p_date_from: dateFrom,
            p_date_to: dateTo,
            p_search: search,
            p_page: page,
            p_page_size: pageSize,
            p_include_summary: includeSummary
        });

        if (error) {
            const missingTable = error.code === '42P01' || error.code === 'PGRST205';
            return json({ error: error.message, code: error.code, setupNeeded: missingTable }, { status: missingTable ? 404 : 500 });
        }

        return json(data || {});
    } catch (error) {
        const missingTable = error?.code === '42P01' || error?.code === 'PGRST205';
        return json({ error: error?.message || 'Failed to load enrollments', setupNeeded: missingTable }, { status: 500 });
    }
}
