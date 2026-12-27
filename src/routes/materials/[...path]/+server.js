import { error } from '@sveltejs/kit';
import { PUBLIC_R2_PUBLIC_URL } from '$env/static/public';
import { getObject } from '$lib/server/storage';

export async function GET({ params, platform, setHeaders, url }) {
    const key = params.path;

    const object = await getObject(platform, key);
    if (object) {
        setHeaders({
            'Content-Type': object.httpMetadata?.contentType || 'application/octet-stream',
            'Cache-Control': 'public, max-age=31536000'
        });
        return new Response(object.body);
    }

    // Fallback: proxy to R2 public URL if configured (and not looping back to self)
    const r2Base = (PUBLIC_R2_PUBLIC_URL || '').replace(/\/$/, '');
    if (r2Base && !r2Base.startsWith(url.origin)) {
        const r2Url = `${r2Base}/${key}`;
        const res = await fetch(r2Url);
        if (res.ok) {
            setHeaders({
                'Content-Type': res.headers.get('Content-Type') || 'application/octet-stream',
                'Cache-Control': 'public, max-age=31536000'
            });
            return new Response(res.body);
        }
    }

    throw error(404, 'File not found');
}
