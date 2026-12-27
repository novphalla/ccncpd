import { json as kitJson } from '@sveltejs/kit';
import { getRequestUserId, serviceClient } from '$lib/server/requestAuth';

const ADMIN_ROLES = new Set(['admin', 'owner']);
const ENROLLED_STATUSES = new Set(['registered', 'approved', 'completed']);

function json(body, init = {}) {
    return kitJson(body, { ...init, headers: { 'Cache-Control': 'private, no-store', ...(init.headers || {}) } });
}

function validUuid(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function cleanText(value, fallback = 'មិនបញ្ជាក់') {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    return text || fallback;
}

async function requireAdmin(event, supabase) {
    const userId = await getRequestUserId(event);
    if (!validUuid(userId)) return null;
    const { data, error } = await supabase.from('users').select('id, role').eq('id', userId).maybeSingle();
    return !error && data && ADMIN_ROLES.has(data.role) ? data : null;
}

async function fetchAll(makeQuery) {
    const rows = [];
    const batch = 1000;
    for (let from = 0; ; from += batch) {
        const { data, error } = await makeQuery().range(from, from + batch - 1);
        if (error) throw error;
        if (!data?.length) break;
        rows.push(...data);
        if (data.length < batch) break;
    }
    return rows;
}

function scoreValue(row) {
    const pct = Number(row?.percentage);
    if (Number.isFinite(pct) && pct > 0) return Math.round(pct * 10) / 10;
    const score = Number(row?.score);
    return Number.isFinite(score) ? Math.round(score * 10) / 10 : 0;
}

function buildGroupStats() {
    const map = new Map();
    return {
        add(key, row, extra = {}) {
            let bucket = map.get(key);
            if (!bucket) {
                bucket = {
                    name: key,
                    ...extra,
                    members: 0,
                    participants: 0,
                    enrolled: 0,
                    tested: 0,
                    passed: 0,
                    failed: 0,
                    certified: 0,
                    score_sum: 0,
                    score_count: 0
                };
                map.set(key, bucket);
            }
            bucket.members += 1;
            if (row.is_participant) bucket.participants += 1;
            if (row.is_enrolled) bucket.enrolled += 1;
            if (row.tested) bucket.tested += 1;
            if (row.passed) bucket.passed += 1;
            else if (row.tested) bucket.failed += 1;
            if (row.has_certificate) bucket.certified += 1;
            if (row.best_post_score !== null) {
                bucket.score_sum += row.best_post_score;
                bucket.score_count += 1;
            }
        },
        list(limit = 0) {
            const list = [...map.values()]
                .map(({ score_sum, score_count, ...rest }) => ({
                    ...rest,
                    participation_rate: rest.members > 0 ? Math.round((rest.participants / rest.members) * 1000) / 10 : 0,
                    pass_rate: rest.tested > 0 ? Math.round((rest.passed / rest.tested) * 1000) / 10 : 0,
                    avg_score: score_count > 0 ? Math.round((score_sum / score_count) * 10) / 10 : 0
                }))
                .sort((a, b) => b.members - a.members || b.participants - a.participants || a.name.localeCompare(b.name));
            return limit > 0 ? list.slice(0, limit) : list;
        }
    };
}

export async function GET(event) {
    try {
        const supabase = serviceClient(event.platform);
        if (!supabase) return json({ error: 'Report service unavailable' }, { status: 503 });
        const admin = await requireAdmin(event, supabase);
        if (!admin) return json({ error: 'Forbidden' }, { status: 403 });

        const rawCourseId = event.url.searchParams.get('course_id') || '';
        const courseId = validUuid(rawCourseId) ? rawCourseId : '';
        const provinceFilter = (event.url.searchParams.get('province') || '').trim();
        const workplaceFilter = (event.url.searchParams.get('workplace') || '').trim();
        const statusFilter = (event.url.searchParams.get('status') || '').trim();
        const search = (event.url.searchParams.get('q') || '').trim().toLowerCase();
        const isExport = event.url.searchParams.get('export') === '1';
        const page = Math.max(1, Number(event.url.searchParams.get('page') || 1) || 1);
        const pageSize = Math.min(100, Math.max(20, Number(event.url.searchParams.get('page_size') || 50) || 50));

        const [users, courses, enrollments, quizResults, legacyCerts, userCerts] = await Promise.all([
            fetchAll(() =>
                supabase.from('users')
                    .select('id, full_name, name_latin, gender, phone_number, avatar_url, position, workplace, province, profile_data, created_at')
                    .order('created_at', { ascending: false })
            ),
            supabase.from('courses').select('id, title, cpd_points').is('deleted_at', null).order('sort_order', { ascending: true }).then(r => {
                if (r.error) throw r.error;
                return r.data || [];
            }),
            fetchAll(() => {
                let q = supabase.from('course_enrollments').select('user_id, course_id, status, registered_at');
                if (courseId) q = q.eq('course_id', courseId);
                return q;
            }),
            fetchAll(() => {
                let q = supabase.from('student_quiz_results').select('user_id, course_id, score, percentage, passed, type, created_at');
                if (courseId) q = q.eq('course_id', courseId);
                return q;
            }),
            fetchAll(() => {
                let q = supabase.from('certificates').select('user_id, course_id, certificate_number, issued_date');
                if (courseId) q = q.eq('course_id', courseId);
                return q;
            }),
            fetchAll(() => supabase.from('user_certificates').select('user_id, course_title, certificate_code, created_at'))
        ]);

        const courseMap = new Map(courses.map(c => [c.id, c]));
        const selectedCourseTitle = courseId ? (courseMap.get(courseId)?.title || '') : '';

        const enrollByUser = new Map();
        for (const row of enrollments) {
            if (!enrollByUser.has(row.user_id)) enrollByUser.set(row.user_id, []);
            enrollByUser.get(row.user_id).push(row);
        }

        const quizByUser = new Map();
        for (const row of quizResults) {
            if (!quizByUser.has(row.user_id)) quizByUser.set(row.user_id, []);
            quizByUser.get(row.user_id).push(row);
        }

        const certByUser = new Map();
        for (const row of legacyCerts) {
            if (!certByUser.has(row.user_id)) certByUser.set(row.user_id, []);
            certByUser.get(row.user_id).push({ code: row.certificate_number || 'ISSUED', title: courseMap.get(row.course_id)?.title || '' });
        }
        for (const row of userCerts) {
            if (courseId && selectedCourseTitle && row.course_title && row.course_title.trim() !== selectedCourseTitle.trim()) {
                continue;
            }
            if (!certByUser.has(row.user_id)) certByUser.set(row.user_id, []);
            certByUser.get(row.user_id).push({ code: row.certificate_code || 'ISSUED', title: row.course_title || '' });
        }

        const provinceCounts = new Map();
        const workplaceCounts = new Map();

        const allMemberRows = [];
        for (const user of users) {
            const pd = user.profile_data || {};
            const province = cleanText(pd.province || user.province);
            const workplace = cleanText(pd.workplace || user.workplace);
            const position = cleanText(pd.position || user.position);
            const licenseStatus = cleanText(pd.license_status);
            const licenseNumber = String(pd.license_number || '').trim();

            provinceCounts.set(province, (provinceCounts.get(province) || 0) + 1);
            workplaceCounts.set(workplace, (workplaceCounts.get(workplace) || 0) + 1);

            const userEnrollments = enrollByUser.get(user.id) || [];
            const userQuizzes = quizByUser.get(user.id) || [];
            const userCertRows = certByUser.get(user.id) || [];

            const activeEnrollments = userEnrollments.filter(e => ENROLLED_STATUSES.has(e.status));
            const isEnrolled = activeEnrollments.length > 0;
            const isParticipant = userEnrollments.length > 0 || userQuizzes.length > 0 || userCertRows.length > 0;

            const preQuizzes = userQuizzes.filter(q => q.type === 'pre');
            const postQuizzes = userQuizzes.filter(q => q.type !== 'pre');

            let bestPreScore = null;
            for (const q of preQuizzes) {
                const s = scoreValue(q);
                if (bestPreScore === null || s > bestPreScore) bestPreScore = s;
            }

            let bestPostScore = null;
            let passed = false;
            const passedCourseIds = new Set();
            for (const q of postQuizzes) {
                const s = scoreValue(q);
                if (bestPostScore === null || s > bestPostScore) bestPostScore = s;
                if (q.passed) {
                    passed = true;
                    passedCourseIds.add(q.course_id);
                }
            }

            const tested = postQuizzes.length > 0;
            const hasCertRecord = userCertRows.length > 0;
            const hasCertificate = hasCertRecord || passed;
            const certCode = userCertRows[0]?.code || (passed ? 'មានសិទ្ធិទទួល' : '');

            const courseTitles = [...new Set([
                ...activeEnrollments.map(e => courseMap.get(e.course_id)?.title),
                ...[...passedCourseIds].map(cid => courseMap.get(cid)?.title)
            ].filter(Boolean))];

            allMemberRows.push({
                id: user.id,
                full_name: user.full_name || user.name_latin || 'មិនស្គាល់ឈ្មោះ',
                name_latin: user.name_latin || '',
                gender: cleanText(user.gender, ''),
                phone_number: user.phone_number || '',
                avatar_url: user.avatar_url || null,
                profile_data: { province, workplace, position, license_status: licenseStatus, license_number: licenseNumber },
                position,
                workplace,
                province,
                license_status: licenseStatus,
                license_number: licenseNumber,
                is_participant: isParticipant,
                is_enrolled: isEnrolled,
                enrolled_count: activeEnrollments.length,
                enrollment_status: activeEnrollments[0]?.status || (userEnrollments[0]?.status || 'not_enrolled'),
                tested,
                passed,
                passed_count: passedCourseIds.size,
                best_pre_score: bestPreScore,
                best_post_score: bestPostScore,
                has_certificate: hasCertificate,
                cert_issued: hasCertRecord,
                cert_code: certCode,
                course_summary: courseId
                    ? (isParticipant ? selectedCourseTitle : '')
                    : (courseTitles.length > 0 ? courseTitles.slice(0, 3).join(', ') + (courseTitles.length > 3 ? ` (+${courseTitles.length - 3})` : '') : '')
            });
        }

        // First match geographic/search filters for true regional totals & province/workplace aggregates
        const regionFiltered = allMemberRows.filter(row => {
            if (provinceFilter && row.province !== provinceFilter) return false;
            if (workplaceFilter && !row.workplace.toLowerCase().includes(workplaceFilter.toLowerCase())) return false;
            if (search) {
                const hay = `${row.full_name} ${row.name_latin} ${row.phone_number} ${row.workplace} ${row.province} ${row.license_number}`.toLowerCase();
                if (!hay.includes(search)) return false;
            }
            return true;
        });

        // Student detail list applies course-participation + status filter
        const studentFiltered = regionFiltered.filter(row => {
            if (statusFilter === 'not_enrolled') return !row.is_participant;
            if (courseId && !statusFilter && !row.is_participant) return false;
            if (statusFilter === 'enrolled' && !row.is_enrolled) return false;
            if (statusFilter === 'passed' && !row.passed) return false;
            if (statusFilter === 'failed' && (!row.tested || row.passed)) return false;
            if (statusFilter === 'certified' && !row.has_certificate) return false;
            return true;
        });

        // When statusFilter narrows students, use studentFiltered for summary cards if statusFilter is active,
        // otherwise use regionFiltered so `members` is always real registered members in the region!
        const summarySource = statusFilter ? studentFiltered : regionFiltered;
        const provinceAgg = buildGroupStats();
        const workplaceAgg = buildGroupStats();
        let scoreSum = 0;
        let scoreCount = 0;
        const totals = {
            members: summarySource.length,
            participants: 0,
            enrolled: 0,
            tested: 0,
            passed: 0,
            failed: 0,
            certified: 0,
            pass_rate: 0,
            avg_score: 0
        };

        for (const row of summarySource) {
            if (row.is_participant) totals.participants += 1;
            if (row.is_enrolled) totals.enrolled += 1;
            if (row.tested) totals.tested += 1;
            if (row.passed) totals.passed += 1;
            else if (row.tested) totals.failed += 1;
            if (row.has_certificate) totals.certified += 1;
            if (row.best_post_score !== null) {
                scoreSum += row.best_post_score;
                scoreCount += 1;
            }
            provinceAgg.add(row.province, row);
            workplaceAgg.add(row.workplace, row, { province: row.province });
        }
        totals.pass_rate = totals.tested > 0 ? Math.round((totals.passed / totals.tested) * 1000) / 10 : 0;
        totals.avg_score = scoreCount > 0 ? Math.round((scoreSum / scoreCount) * 10) / 10 : 0;

        const provinces = [...provinceCounts.entries()]
            .sort((a, b) => b[1] - a[1])
            .map(([name, count]) => ({ name, count }));
        const workplaces = [...workplaceCounts.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 250)
            .map(([name, count]) => ({ name, count }));

        const start = (page - 1) * pageSize;
        const outputRows = isExport ? studentFiltered.slice(0, 15000) : studentFiltered.slice(start, start + pageSize);

        return json({
            totals,
            by_province: provinceAgg.list(),
            by_workplace: workplaceAgg.list(isExport ? 0 : 250),
            rows: outputRows,
            total_rows: studentFiltered.length,
            page,
            page_size: pageSize,
            provinces,
            workplaces
        });
    } catch (error) {
        console.error('regional-report API error:', error);
        return json({ error: 'Unable to build regional report' }, { status: 500 });
    }
}
