-- Speed up Course Enrollment Admin Dashboard via indexes and single-pass SQL aggregation/pagination

create extension if not exists pg_trgm with schema public;

create index if not exists course_enrollments_registered_at_desc_idx
    on public.course_enrollments (registered_at desc, id desc);

create index if not exists course_enrollments_pricing_status_idx
    on public.course_enrollments (pricing_type, status, payment_status);

create index if not exists users_phone_trgm_idx
    on public.users using gin (phone_number gin_trgm_ops);

create index if not exists users_full_name_trgm_idx
    on public.users using gin (full_name gin_trgm_ops);

create index if not exists users_name_latin_trgm_idx
    on public.users using gin (name_latin gin_trgm_ops);

drop function if exists public.admin_course_enrollment_dashboard(text, text, uuid, timestamptz, timestamptz, text, integer, integer);

create or replace function public.admin_course_enrollment_dashboard(
    p_status text default 'all',
    p_pricing text default 'all',
    p_course_id uuid default null,
    p_date_from timestamptz default null,
    p_date_to timestamptz default null,
    p_search text default '',
    p_page integer default 1,
    p_page_size integer default 10,
    p_include_summary boolean default true
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_status text := coalesce(nullif(btrim(p_status), ''), 'all');
    v_pricing text := coalesce(nullif(btrim(p_pricing), ''), 'all');
    v_search text := nullif(btrim(p_search), '');
    v_like text := case when v_search is not null then '%' || v_search || '%' else null end;
    v_limit integer := least(100, greatest(1, coalesce(p_page_size, 10)));
    v_total_filtered integer := 0;
    v_total_pages integer := 1;
    v_page integer := 1;
    v_offset integer := 0;
    v_enrollment_stats jsonb;
    v_tab_stats jsonb;
    v_filtered_stats jsonb;
    v_course_options jsonb;
    v_course_report_rows jsonb;
    v_demographic_stats jsonb;
    v_finance_stats jsonb;
    v_course_finance_rows jsonb;
    v_page_rows jsonb;
begin
    -- 1. Global KPI + Tab counts + Course options (skip when paging)
    if p_include_summary then
        select
            jsonb_build_object(
                'total', count(*),
                'pending', count(*) filter (where e.status = 'pending_payment' or e.payment_status = 'pending'),
                'approved', count(*) filter (where e.status = 'approved'),
                'registered', count(*) filter (where e.status = 'registered'),
                'rejected', count(*) filter (where e.status = 'rejected'),
                'paid', count(*) filter (where e.pricing_type = 'paid')
            ),
            jsonb_build_object(
                'all', count(*),
                'pending', count(*) filter (where e.status = 'pending_payment' or e.payment_status = 'pending'),
                'approved', count(*) filter (where e.status = 'approved' or e.payment_status = 'approved'),
                'rejected', count(*) filter (where e.status = 'rejected' or e.payment_status = 'rejected'),
                'free', count(*) filter (where e.pricing_type is distinct from 'paid'),
                'paid', count(*) filter (where e.pricing_type = 'paid')
            )
        into v_enrollment_stats, v_tab_stats
        from public.course_enrollments e;

        select coalesce(jsonb_agg(jsonb_build_object('id', t.course_id, 'title', t.title) order by t.title), '[]'::jsonb)
        into v_course_options
        from (
            select distinct on (e.course_id)
                e.course_id,
                coalesce(nullif(c.title, ''), 'មិនមានចំណងជើង') as title
            from public.course_enrollments e
            left join public.courses c on c.id = e.course_id
        ) t;

        -- 2. Materialize scalar-only filtered subset ONCE and compute all summaries in a single pass
        with filtered as materialized (
            select
                e.course_id,
                e.status,
                e.pricing_type,
                e.price,
                e.original_price,
                e.discount_amount,
                e.final_price,
                coalesce(nullif(e.currency, ''), 'KHR') as currency,
                e.payment_status,
                coalesce(nullif(c.title, ''), 'មិនមានចំណងជើង') as course_title,
                case
                    when u.gender in ('Male', 'ប្រុស') then 'ប្រុស'
                    when u.gender in ('Female', 'ស្រី') then 'ស្រី'
                    else coalesce(nullif(u.gender, ''), 'មិនបញ្ជាក់')
                end as g,
                coalesce(nullif(nullif(u.profile_data->>'position', ''), 'N/A'), 'មិនបញ្ជាក់') as po,
                coalesce(nullif(nullif(u.profile_data->>'workplace', ''), 'N/A'), 'មិនបញ្ជាក់') as wo,
                coalesce(nullif(nullif(u.profile_data->>'province', ''), 'N/A'), 'មិនបញ្ជាក់') as pr,
                coalesce(nullif(nullif(u.profile_data->>'license_status', ''), 'N/A'), 'មិនបញ្ជាក់') as li
            from public.course_enrollments e
            left join public.courses c on c.id = e.course_id
            left join public.users u on u.id = e.user_id
            where
                (
                    v_status = 'all'
                    or (v_status = 'pending_payment' and (e.status = 'pending_payment' or e.payment_status = 'pending'))
                    or e.status = v_status
                    or e.payment_status = v_status
                )
                and (
                    v_pricing = 'all'
                    or (v_pricing = 'free' and e.pricing_type is distinct from 'paid')
                    or e.pricing_type = v_pricing
                )
                and (p_course_id is null or e.course_id = p_course_id)
                and (p_date_from is null or e.registered_at >= p_date_from)
                and (p_date_to is null or e.registered_at <= p_date_to)
                and (
                    v_like is null
                    or coalesce(u.full_name, '') ilike v_like
                    or coalesce(u.name_latin, '') ilike v_like
                    or coalesce(u.phone_number, '') ilike v_like
                    or coalesce(c.title, '') ilike v_like
                    or coalesce(e.status, '') ilike v_like
                    or coalesce(e.payment_status, '') ilike v_like
                    or coalesce(e.payment_note, '') ilike v_like
                    or coalesce(e.payment_reference, '') ilike v_like
                )
        ),
        totals_row as (
            select
                count(*)::integer as total_cnt,
                jsonb_build_object(
                    'total', count(*),
                    'pending', count(*) filter (where status = 'pending_payment' or payment_status = 'pending'),
                    'approved', count(*) filter (where status = 'approved'),
                    'registered', count(*) filter (where status = 'registered'),
                    'rejected', count(*) filter (where status = 'rejected'),
                    'paid', count(*) filter (where pricing_type = 'paid')
                ) as stats_json,
                count(*) filter (where pricing_type = 'paid') as paid_cnt,
                count(*) filter (where pricing_type is distinct from 'paid') as free_cnt
            from filtered
        ),
        course_summary as (
            select
                coalesce(course_id::text, 'unknown') as course_id,
                max(course_title) as title,
                count(*) as total,
                count(*) filter (where status = 'pending_payment' or payment_status = 'pending') as pending,
                count(*) filter (where status = 'approved') as approved,
                count(*) filter (where status = 'registered') as registered,
                count(*) filter (where status = 'rejected') as rejected,
                count(*) filter (where pricing_type = 'paid') as paid,
                count(*) filter (where pricing_type is distinct from 'paid') as free
            from filtered
            group by coalesce(course_id::text, 'unknown')
        ),
        demo_counts as (
            select
                case
                    when grouping(g) = 0 then 'gender'
                    when grouping(po) = 0 then 'position'
                    when grouping(wo) = 0 then 'workplace'
                    when grouping(pr) = 0 then 'province'
                    when grouping(li) = 0 then 'licenseStatus'
                end as dim,
                coalesce(g, po, wo, pr, li) as k,
                count(*) as cnt
            from filtered
            group by grouping sets ((g), (po), (wo), (pr), (li))
        ),
        paid_classified as (
            select
                coalesce(course_id::text, 'unknown') as course_id,
                course_title,
                currency,
                coalesce(final_price, price, 0)::numeric as final_amt,
                coalesce(original_price, price, 0)::numeric as original_amt,
                coalesce(discount_amount, 0)::numeric as discount_amt,
                case
                    when payment_status = 'waived' then 'waived'
                    when payment_status = 'approved' or status = 'approved' or (payment_status = 'not_required' and status = 'registered') then 'approved'
                    when payment_status = 'rejected' or status = 'rejected' then 'rejected'
                    else 'pending'
                end as bucket
            from filtered
            where pricing_type = 'paid'
        ),
        currency_summary as (
            select
                currency,
                count(*) as "paidCount",
                count(*) filter (where bucket = 'approved') as "approvedCount",
                coalesce(sum(final_amt) filter (where bucket = 'approved'), 0) as "approvedAmount",
                count(*) filter (where bucket = 'pending') as "pendingCount",
                coalesce(sum(final_amt) filter (where bucket = 'pending'), 0) as "pendingAmount",
                count(*) filter (where bucket = 'waived') as "waivedCount",
                coalesce(sum(original_amt) filter (where bucket = 'waived'), 0) as "waivedAmount",
                coalesce(sum(discount_amt), 0) as "discountAmount",
                count(*) filter (where bucket = 'rejected') as "rejectedCount",
                coalesce(sum(final_amt) filter (where bucket = 'rejected'), 0) as "rejectedAmount",
                coalesce(sum(final_amt) filter (where bucket in ('approved', 'pending')), 0) as "expectedAmount"
            from paid_classified
            group by currency
        ),
        course_finance_summary as (
            select
                course_id,
                max(course_title) as title,
                currency,
                count(*) as "paidCount",
                count(*) filter (where bucket = 'approved') as "approvedCount",
                coalesce(sum(final_amt) filter (where bucket = 'approved'), 0) as "approvedAmount",
                count(*) filter (where bucket = 'pending') as "pendingCount",
                coalesce(sum(final_amt) filter (where bucket = 'pending'), 0) as "pendingAmount",
                count(*) filter (where bucket = 'waived') as "waivedCount",
                coalesce(sum(original_amt) filter (where bucket = 'waived'), 0) as "waivedAmount",
                coalesce(sum(discount_amt), 0) as "discountAmount",
                count(*) filter (where bucket = 'rejected') as "rejectedCount",
                coalesce(sum(final_amt) filter (where bucket = 'rejected'), 0) as "rejectedAmount",
                coalesce(sum(final_amt) filter (where bucket in ('approved', 'pending')), 0) as "expectedAmount"
            from paid_classified
            group by course_id, currency
        )
        select
            tr.total_cnt,
            tr.stats_json,
            (select coalesce(jsonb_agg(to_jsonb(cs) order by cs.total desc, cs.title asc), '[]'::jsonb) from course_summary cs),
            jsonb_build_object(
                'total', tr.total_cnt,
                'gender', coalesce((select jsonb_object_agg(k, cnt) from demo_counts where dim = 'gender'), '{}'::jsonb),
                'position', coalesce((select jsonb_object_agg(k, cnt) from demo_counts where dim = 'position'), '{}'::jsonb),
                'workplace', coalesce((select jsonb_object_agg(k, cnt) from demo_counts where dim = 'workplace'), '{}'::jsonb),
                'province', coalesce((select jsonb_object_agg(k, cnt) from demo_counts where dim = 'province'), '{}'::jsonb),
                'licenseStatus', coalesce((select jsonb_object_agg(k, cnt) from demo_counts where dim = 'licenseStatus'), '{}'::jsonb)
            ),
            jsonb_build_object(
                'paidCount', tr.paid_cnt,
                'freeCount', tr.free_cnt,
                'currencies', coalesce((select jsonb_agg(to_jsonb(cur) order by cur.currency asc) from currency_summary cur), '[]'::jsonb)
            ),
            (select coalesce(jsonb_agg(to_jsonb(cf) order by cf."expectedAmount" desc, cf.title asc), '[]'::jsonb) from course_finance_summary cf)
        into v_total_filtered, v_filtered_stats, v_course_report_rows, v_demographic_stats, v_finance_stats, v_course_finance_rows
        from totals_row tr;
    else
        select count(*)::integer
        into v_total_filtered
        from public.course_enrollments e
        left join public.courses c on c.id = e.course_id
        left join public.users u on u.id = e.user_id
        where
            (
                v_status = 'all'
                or (v_status = 'pending_payment' and (e.status = 'pending_payment' or e.payment_status = 'pending'))
                or e.status = v_status
                or e.payment_status = v_status
            )
            and (
                v_pricing = 'all'
                or (v_pricing = 'free' and e.pricing_type is distinct from 'paid')
                or e.pricing_type = v_pricing
            )
            and (p_course_id is null or e.course_id = p_course_id)
            and (p_date_from is null or e.registered_at >= p_date_from)
            and (p_date_to is null or e.registered_at <= p_date_to)
            and (
                v_like is null
                or coalesce(u.full_name, '') ilike v_like
                or coalesce(u.name_latin, '') ilike v_like
                or coalesce(u.phone_number, '') ilike v_like
                or coalesce(c.title, '') ilike v_like
                or coalesce(e.status, '') ilike v_like
                or coalesce(e.payment_status, '') ilike v_like
                or coalesce(e.payment_note, '') ilike v_like
                or coalesce(e.payment_reference, '') ilike v_like
            );
    end if;

    v_total_pages := greatest(1, ceil(v_total_filtered::numeric / v_limit)::integer);
    v_page := least(v_total_pages, greatest(1, coalesce(p_page, 1)));
    v_offset := (v_page - 1) * v_limit;

    -- 3. Fetch ONLY the current page rows (uses registered_at desc index when unfiltered)
    select coalesce(jsonb_agg(
        jsonb_build_object(
            'id', p.id,
            'course_id', p.course_id,
            'user_id', p.user_id,
            'status', p.status,
            'pricing_type', p.pricing_type,
            'price', p.price,
            'original_price', p.original_price,
            'discount_amount', p.discount_amount,
            'final_price', p.final_price,
            'currency', p.currency,
            'payment_status', p.payment_status,
            'coupon_code', p.coupon_code,
            'payment_proof_url', p.payment_proof_url,
            'payment_note', p.payment_note,
            'payment_reference', p.payment_reference,
            'payment_submitted_at', p.payment_submitted_at,
            'waiver_reason', p.waiver_reason,
            'registered_at', p.registered_at,
            'approved_at', p.approved_at,
            'approved_by', p.approved_by,
            'course', jsonb_build_object('title', p.course_title),
            'member', jsonb_build_object(
                'full_name', p.member_full_name,
                'name_latin', p.member_name_latin,
                'phone_number', p.member_phone_number,
                'gender', p.member_gender
            ),
            'approver', case
                when p.approved_by is not null then jsonb_build_object(
                    'full_name', p.approver_full_name,
                    'name_latin', p.approver_name_latin
                )
                else null
            end
        )
        order by p.registered_at desc, p.id desc
    ), '[]'::jsonb)
    into v_page_rows
    from (
        select
            e.id,
            e.course_id,
            e.user_id,
            e.status,
            e.pricing_type,
            e.price,
            e.original_price,
            e.discount_amount,
            e.final_price,
            coalesce(nullif(e.currency, ''), 'KHR') as currency,
            e.payment_status,
            e.coupon_code,
            e.payment_proof_url,
            e.payment_note,
            e.payment_reference,
            e.payment_submitted_at,
            e.waiver_reason,
            e.registered_at,
            e.approved_at,
            e.approved_by,
            coalesce(nullif(c.title, ''), 'មិនមានចំណងជើង') as course_title,
            u.full_name as member_full_name,
            u.name_latin as member_name_latin,
            u.phone_number as member_phone_number,
            u.gender as member_gender,
            ap.full_name as approver_full_name,
            ap.name_latin as approver_name_latin
        from public.course_enrollments e
        left join public.courses c on c.id = e.course_id
        left join public.users u on u.id = e.user_id
        left join public.users ap on ap.id = e.approved_by
        where
            (
                v_status = 'all'
                or (v_status = 'pending_payment' and (e.status = 'pending_payment' or e.payment_status = 'pending'))
                or e.status = v_status
                or e.payment_status = v_status
            )
            and (
                v_pricing = 'all'
                or (v_pricing = 'free' and e.pricing_type is distinct from 'paid')
                or e.pricing_type = v_pricing
            )
            and (p_course_id is null or e.course_id = p_course_id)
            and (p_date_from is null or e.registered_at >= p_date_from)
            and (p_date_to is null or e.registered_at <= p_date_to)
            and (
                v_like is null
                or coalesce(u.full_name, '') ilike v_like
                or coalesce(u.name_latin, '') ilike v_like
                or coalesce(u.phone_number, '') ilike v_like
                or coalesce(c.title, '') ilike v_like
                or coalesce(e.status, '') ilike v_like
                or coalesce(e.payment_status, '') ilike v_like
                or coalesce(e.payment_note, '') ilike v_like
                or coalesce(e.payment_reference, '') ilike v_like
            )
        order by e.registered_at desc, e.id desc
        limit v_limit offset v_offset
    ) p;

    return jsonb_build_object(
        'enrollmentStats', v_enrollment_stats,
        'enrollmentTabStats', v_tab_stats,
        'filteredStats', v_filtered_stats,
        'courseOptions', v_course_options,
        'courseReportRows', v_course_report_rows,
        'demographicStats', v_demographic_stats,
        'financeStats', v_finance_stats,
        'courseFinanceRows', v_course_finance_rows,
        'rows', v_page_rows,
        'totalFiltered', v_total_filtered,
        'page', v_page,
        'pageSize', v_limit,
        'totalPages', v_total_pages
    );
end;
$$;

revoke all on function public.admin_course_enrollment_dashboard(text, text, uuid, timestamptz, timestamptz, text, integer, integer, boolean) from public;
grant execute on function public.admin_course_enrollment_dashboard(text, text, uuid, timestamptz, timestamptz, text, integer, integer, boolean) to service_role;
