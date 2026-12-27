import { env } from '$env/dynamic/private';
import { PUBLIC_R2_PUBLIC_URL } from '$env/static/public';

const MIME_BY_EXT = new Map([
    ['jpg', 'image/jpeg'],
    ['jpeg', 'image/jpeg'],
    ['png', 'image/png'],
    ['webp', 'image/webp'],
    ['gif', 'image/gif'],
    ['svg', 'image/svg+xml'],
    ['avif', 'image/avif'],
    ['pdf', 'application/pdf'],
    ['mp4', 'video/mp4'],
    ['webm', 'video/webm'],
    ['ogg', 'audio/ogg'],
    ['mov', 'video/quicktime'],
    ['mp3', 'audio/mpeg'],
    ['wav', 'audio/wav'],
    ['m4a', 'audio/mp4'],
    ['aac', 'audio/aac'],
    ['ttf', 'font/ttf'],
    ['woff', 'font/woff'],
    ['woff2', 'font/woff2'],
    ['txt', 'text/plain'],
    ['doc', 'application/msword'],
    ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['xls', 'application/vnd.ms-excel'],
    ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['ppt', 'application/vnd.ms-powerpoint'],
    ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation']
]);

function inferContentType(key) {
    const ext = String(key || '').split('.').pop()?.toLowerCase() || '';
    return MIME_BY_EXT.get(ext) || 'application/octet-stream';
}

function normalizeKey(key) {
    const cleaned = String(key || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) {
        throw new Error('Invalid storage key');
    }
    return cleaned;
}

async function localRootDir() {
    const path = await import('node:path');
    return path.resolve(env.LOCAL_STORAGE_DIR || process.env.LOCAL_STORAGE_DIR || 'docker/volumes/storage');
}

async function resolveSafeLocalPath(key) {
    const path = await import('node:path');
    const cleanKey = normalizeKey(key);
    const root = await localRootDir();
    const target = path.resolve(root, cleanKey);
    if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
        throw new Error('Invalid storage path');
    }
    return { root, target, cleanKey };
}

export function isR2Binding(platform) {
    return Boolean(platform?.env?.BUCKET);
}

export function hasStorage(platform) {
    return isR2Binding(platform) || typeof process !== 'undefined';
}

export function publicFileUrl(platform, key) {
    const cleanKey = normalizeKey(key);
    const r2Base = (PUBLIC_R2_PUBLIC_URL || '').replace(/\/$/, '');
    if (isR2Binding(platform) || (env.USE_R2_PUBLIC_URLS === 'true' && r2Base)) {
        return r2Base ? `${r2Base}/${cleanKey}` : `/materials/${cleanKey}`;
    }
    return `/materials/${cleanKey}`;
}

export async function getObject(platform, key) {
    const cleanKey = normalizeKey(key);
    if (platform?.env?.BUCKET) {
        return platform.env.BUCKET.get(cleanKey);
    }

    const fs = await import('node:fs/promises');
    const crypto = await import('node:crypto');
    const { target } = await resolveSafeLocalPath(cleanKey);

    try {
        const data = await fs.readFile(target);
        let contentType = inferContentType(cleanKey);
        try {
            const meta = JSON.parse(await fs.readFile(`${target}.meta.json`, 'utf8'));
            if (meta?.contentType) contentType = meta.contentType;
        } catch {
            // Optional metadata sidecar
        }
        const etag = `"${crypto.createHash('sha1').update(data).digest('hex')}"`;
        return {
            body: data,
            httpMetadata: { contentType },
            etag,
            writeHttpMetadata(headers) {
                headers.set('Content-Type', contentType);
            }
        };
    } catch (error) {
        if (error?.code === 'ENOENT') return null;
        throw error;
    }
}

export async function putObject(platform, key, fileOrBody, contentType) {
    const cleanKey = normalizeKey(key);
    if (platform?.env?.BUCKET) {
        return platform.env.BUCKET.put(cleanKey, fileOrBody, {
            httpMetadata: { contentType }
        });
    }

    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const { target } = await resolveSafeLocalPath(cleanKey);
    await fs.mkdir(path.dirname(target), { recursive: true });

    const buffer = typeof fileOrBody?.arrayBuffer === 'function'
        ? Buffer.from(await fileOrBody.arrayBuffer())
        : Buffer.from(fileOrBody);
    await fs.writeFile(target, buffer);

    if (contentType) {
        await fs.writeFile(`${target}.meta.json`, JSON.stringify({ contentType }), 'utf8');
    }
}

export async function deleteObject(platform, key) {
    const cleanKey = normalizeKey(key);
    if (platform?.env?.BUCKET) {
        return platform.env.BUCKET.delete(cleanKey);
    }

    const fs = await import('node:fs/promises');
    const { target } = await resolveSafeLocalPath(cleanKey);
    await fs.rm(target, { force: true });
    await fs.rm(`${target}.meta.json`, { force: true });
}

export async function listObjects(platform, { prefix = '', cursor = undefined, limit = 50 } = {}) {
    if (platform?.env?.BUCKET) {
        return platform.env.BUCKET.list({
            limit,
            prefix: prefix || undefined,
            cursor: cursor || undefined
        });
    }

    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const root = await localRootDir();
    const results = [];

    async function walk(dir) {
        let entries;
        try {
            entries = await fs.readdir(dir, { withFileTypes: true });
        } catch (error) {
            if (error?.code === 'ENOENT') return;
            throw error;
        }
        for (const entry of entries) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                await walk(full);
            } else if (entry.isFile() && !entry.name.endsWith('.meta.json') && entry.name !== '.emptyFolderPlaceholder') {
                const rel = path.relative(root, full).replace(/\\/g, '/');
                if (!prefix || rel.startsWith(prefix)) {
                    const stat = await fs.stat(full);
                    results.push({
                        key: rel,
                        size: stat.size,
                        uploaded: stat.mtime.toISOString(),
                        httpMetadata: { contentType: inferContentType(rel) }
                    });
                }
            }
        }
    }

    await walk(root);
    results.sort((a, b) => a.key.localeCompare(b.key));
    const start = cursor ? Number(cursor) || 0 : 0;
    const slice = results.slice(start, start + limit);
    const nextCursor = start + limit < results.length ? String(start + limit) : undefined;
    return {
        objects: slice,
        truncated: Boolean(nextCursor),
        cursor: nextCursor
    };
}
