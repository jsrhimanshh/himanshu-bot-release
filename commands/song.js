const http = require('http');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

let axios = null;
try { axios = require('axios'); } catch {}

let yts = null;
try { yts = require('yt-search'); } catch {}

const FOOTER = '> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑';
const MAX_AUDIO_BYTES = 45 * 1024 * 1024;
const MIN_AUDIO_BYTES = 12000;
const MAX_IMG_BYTES = 8 * 1024 * 1024;

const ipv4HttpAgent = new http.Agent({ keepAlive: false, family: 4 });
const ipv4HttpsAgent = new https.Agent({ keepAlive: false, family: 4 });

const HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    'Accept': '*/*'
};

function withTimeout(promise, ms, fallbackValue = null) {
    let timer = null;
    const timeoutPromise = new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallbackValue), ms);
    });
    return Promise.race([
        Promise.resolve().then(() => promise).catch(() => fallbackValue),
        timeoutPromise
    ]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

function firstFulfilled(promises, timeoutMs = 22000) {
    return withTimeout(new Promise((resolve) => {
        const list = Array.isArray(promises) ? promises : [];
        if (!list.length) return resolve(null);

        let settled = false;
        let pending = list.length;

        for (const p of list) {
            Promise.resolve()
                .then(() => p)
                .then((val) => {
                    if (!settled && val) {
                        settled = true;
                        resolve(val);
                        return;
                    }
                    pending -= 1;
                    if (!settled && pending <= 0) resolve(null);
                })
                .catch(() => {
                    pending -= 1;
                    if (!settled && pending <= 0) resolve(null);
                });
        }
    }), timeoutMs, null);
}

function isYouTubeUrl(str = '') {
    return /(?:(?:music\.)?youtube\.com\/(?:watch\?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i.test(str);
}

function extractVideoId(str = '') {
    const m = String(str).match(/(?:(?:music\.)?youtube\.com\/(?:watch\?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i);
    return m ? m[1] : null;
}

function isSpotifyUrl(str = '') {
    return /(?:open\.spotify\.com\/(?:intl-[a-z]{2}\/)?(?:track|album|playlist|episode)\/[A-Za-z0-9]+|spotify:track:[A-Za-z0-9]+)/i.test(str);
}

function normalizeSpotifyUrl(input = '') {
    const uriMatch = String(input).match(/spotify:track:([A-Za-z0-9]+)/i);
    if (uriMatch) return `https://open.spotify.com/track/${uriMatch[1]}`;
    const urlMatch = String(input).match(/https?:\/\/open\.spotify\.com\/[^\s]+/i);
    return urlMatch ? urlMatch[0] : input;
}

function cleanQueryVariants(raw = '') {
    const base = String(raw || '').trim();
    if (!base) return [];

    const set = new Set([base]);

    const noPipe = base.split('|')[0].trim();
    if (noPipe) set.add(noPipe);

    const cleaned = base
        .replace(/\(.*?\)|\[.*?\]|\{.*?\}/g, ' ')
        .replace(/[|–—-]+/g, ' ')
        .replace(/\b(official|video|audio|music|lyrics|lyrical|full|hd|4k|status|song|slowed|reverb|bass|boosted|t-series|ft|feat)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    if (cleaned) set.add(cleaned);

    const shortClean = cleaned.split(' ').slice(0, 4).join(' ').trim();
    if (shortClean) set.add(shortClean);

    return Array.from(set).filter((s) => s.length >= 2);
}

function detectAudioInfo(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < MIN_AUDIO_BYTES || buf.length > MAX_AUDIO_BYTES) {
        return null;
    }

    const headStr = buf.slice(0, 200).toString('utf8').trim().toLowerCase();
    if (
        headStr.startsWith('<!doctype') ||
        headStr.startsWith('<html') ||
        headStr.startsWith('{') ||
        headStr.startsWith('[') ||
        headStr.startsWith('<?xml')
    ) {
        return null;
    }

    if (
        (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) ||
        (buf[0] === 0xFF && (buf[1] & 0xE0) === 0xE0)
    ) {
        return { mimetype: 'audio/mpeg', ext: 'mp3', isWebm: false };
    }

    if (buf.length > 12 && buf.slice(4, 8).toString('ascii') === 'ftyp') {
        return { mimetype: 'audio/mp4', ext: 'm4a', isWebm: false };
    }

    if (buf.slice(0, 4).toString('ascii') === 'OggS') {
        return { mimetype: 'audio/ogg; codecs=opus', ext: 'ogg', isWebm: false };
    }

    if (buf[0] === 0x1A && buf[1] === 0x45 && buf[2] === 0xDF && buf[3] === 0xA3) {
        return { mimetype: 'audio/webm', ext: 'webm', isWebm: true };
    }

    return { mimetype: 'audio/mpeg', ext: 'mp3', isWebm: false };
}

async function convertWebmToMp3IfPossible(inputBuf) {
    const tmpDir = os.tmpdir();
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const inFile = path.join(tmpDir, `song_in_${id}.webm`);
    const outFile = path.join(tmpDir, `song_out_${id}.mp3`);

    try {
        fs.writeFileSync(inFile, inputBuf);
        await execFileAsync('ffmpeg', [
            '-y', '-i', inFile, '-vn',
            '-acodec', 'libmp3lame', '-ab', '128k', '-ar', '44100', '-ac', '2',
            outFile
        ], { timeout: 15000, maxBuffer: 10 * 1024 * 1024 });

        if (fs.existsSync(outFile)) {
            const mp3Buf = fs.readFileSync(outFile);
            const info = detectAudioInfo(mp3Buf);
            if (info && !info.isWebm) return { buffer: mp3Buf, ...info };
        }
    } catch {}
    finally {
        try { if (fs.existsSync(inFile)) fs.unlinkSync(inFile); } catch {}
        try { if (fs.existsSync(outFile)) fs.unlinkSync(outFile); } catch {}
    }

    return null;
}

async function httpGetJson(url, timeoutMs = 8000) {
    return withTimeout((async () => {
        if (axios) {
            const res = await axios.get(url, {
                timeout: timeoutMs,
                httpAgent: ipv4HttpAgent,
                httpsAgent: ipv4HttpsAgent,
                headers: { ...HEADERS, Accept: 'application/json, text/plain, */*' }
            });
            return res.data;
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const res = await fetch(url, { signal: controller.signal, headers: HEADERS });
            return await res.json();
        } finally {
            clearTimeout(timer);
        }
    })(), timeoutMs + 1000, null);
}

async function downloadImageBuffer(url, timeoutMs = 6000) {
    if (!url || !/^https?:\/\//i.test(url)) return null;
    return withTimeout((async () => {
        if (axios) {
            const res = await axios.get(url, {
                responseType: 'arraybuffer',
                timeout: timeoutMs,
                maxContentLength: MAX_IMG_BYTES,
                httpAgent: ipv4HttpAgent,
                httpsAgent: ipv4HttpsAgent,
                headers: HEADERS
            });
            const buf = Buffer.from(res.data);
            return buf.length > 1000 ? buf : null;
        }
        return null;
    })(), timeoutMs + 1000, null);
}

function nativeDownloadBuffer(url, timeoutMs = 15000, redirectCount = 0) {
    return withTimeout(new Promise((resolve) => {
        if (!url || !/^https?:\/\//i.test(url) || redirectCount > 6) return resolve(null);

        const isHttps = /^https:/i.test(url);
        const mod = isHttps ? https : http;
        const agent = isHttps ? ipv4HttpsAgent : ipv4HttpAgent;

        const req = mod.get(url, { agent, timeout: timeoutMs, headers: HEADERS }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                const nextUrl = new URL(res.headers.location, url).toString();
                res.resume();
                return resolve(nativeDownloadBuffer(nextUrl, timeoutMs, redirectCount + 1));
            }

            const cType = String(res.headers['content-type'] || '').toLowerCase();
            if (cType.includes('text/html') || cType.includes('application/json')) {
                res.resume();
                return resolve(null);
            }

            const len = Number(res.headers['content-length'] || 0);
            if (len > MAX_AUDIO_BYTES || res.statusCode < 200 || res.statusCode >= 300) {
                res.resume();
                return resolve(null);
            }

            const chunks = [];
            let total = 0;

            res.on('data', (chunk) => {
                total += chunk.length;
                if (total > MAX_AUDIO_BYTES) {
                    req.destroy();
                    return resolve(null);
                }
                chunks.push(chunk);
            });

            res.on('end', () => {
                const buf = Buffer.concat(chunks);
                const info = detectAudioInfo(buf);
                resolve(info ? { buffer: buf, ...info } : null);
            });

            res.on('error', () => resolve(null));
        });

        req.on('timeout', () => { req.destroy(); resolve(null); });
        req.on('error', () => resolve(null));
    }), timeoutMs + 1000, null);
}

async function downloadAudio(url, timeoutMs = 15000) {
    if (!url || !/^https?:\/\//i.test(url)) return null;

    if (axios) {
        const axRes = await withTimeout((async () => {
            const res = await axios.get(url, {
                responseType: 'arraybuffer',
                timeout: timeoutMs,
                maxContentLength: MAX_AUDIO_BYTES,
                maxBodyLength: MAX_AUDIO_BYTES,
                httpAgent: ipv4HttpAgent,
                httpsAgent: ipv4HttpsAgent,
                headers: HEADERS
            });
            const cType = String(res.headers?.['content-type'] || '').toLowerCase();
            if (cType.includes('text/html') || cType.includes('application/json')) return null;

            const buf = Buffer.from(res.data);
            const info = detectAudioInfo(buf);
            if (!info) return null;
            if (info.isWebm) return await convertWebmToMp3IfPossible(buf);
            return { buffer: buf, ...info };
        })(), timeoutMs + 1000, null);

        if (axRes) return axRes;
    }

    const nat = await nativeDownloadBuffer(url, timeoutMs);
    if (!nat) return null;
    if (nat.isWebm) return await convertWebmToMp3IfPossible(nat.buffer);
    return nat;
}

function extractSaavnAudioUrls(songItem) {
    const urls = [];
    const dlArr = Array.isArray(songItem?.downloadUrl) ? songItem.downloadUrl : [];
    for (let i = dlArr.length - 1; i >= 0; i--) {
        const u = dlArr[i]?.url || dlArr[i]?.link;
        if (typeof u === 'string' && /^https?:\/\//i.test(u)) urls.push(u);
    }
    const extra = songItem?.more_info?.['320kbps'] || songItem?.media_url;
    if (typeof extra === 'string' && /^https?:\/\//i.test(extra)) urls.push(extra);
    return [...new Set(urls)];
}

function formatDurationSec(sec) {
    const n = Number(sec);
    if (!n || Number.isNaN(n)) return 'Unknown';
    return `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}`;
}

async function fetchFromSaavn(query) {
    const variants = cleanQueryVariants(query);
    const bases = [
        'https://saavn.dev/api/search/songs',
        'https://saavn.sumit.co/api/search/songs',
        'https://jiosaavn-api-privatecvc2.vercel.app/search/songs'
    ];

    for (const q of variants) {
        const reqs = bases.map((base) => (async () => {
            const data = await httpGetJson(`${base}?query=${encodeURIComponent(q)}&limit=2`, 7000);
            const results = Array.isArray(data?.data?.results)
                ? data.data.results
                : (Array.isArray(data?.results) ? data.results : []);

            for (const item of results) {
                const audioUrls = extractSaavnAudioUrls(item);
                const imgArr = Array.isArray(item.image) ? item.image : [];
                const bestImg = imgArr[imgArr.length - 1]?.url || imgArr[0]?.url || item.image || null;

                for (const u of audioUrls) {
                    const downloaded = await downloadAudio(u, 14000);
                    if (downloaded) {
                        return {
                            ...downloaded,
                            title: item.name || item.song || q,
                            artist: item.primaryArtists || item.artists?.primary?.[0]?.name || item.singers || 'Unknown',
                            duration: formatDurationSec(item.duration),
                            thumbnail: bestImg
                        };
                    }
                }
            }
            return null;
        })());

        const hit = await firstFulfilled(reqs, 14000);
        if (hit) return hit;
    }

    return null;
}

function deepFindAudioUrl(obj) {
    if (!obj || typeof obj !== 'object') return null;
    const keys = ['download_url', 'downloadUrl', 'audio', 'audioUrl', 'mp3', 'url', 'link', 'stream_url'];

    if (Array.isArray(obj)) {
        for (const item of obj) {
            const found = deepFindAudioUrl(item);
            if (found) return found;
        }
        return null;
    }

    for (const k of keys) {
        const val = obj[k];
        if (
            typeof val === 'string' &&
            /^https?:\/\//i.test(val) &&
            !/youtube\.com|youtu\.be|spotify\.com|jiosaavn\.com\/song\/|\.(jpg|jpeg|png|webp)(\?|$)/i.test(val)
        ) {
            return val;
        }
    }

    for (const val of Object.values(obj)) {
        if (val && typeof val === 'object') {
            const found = deepFindAudioUrl(val);
            if (found) return found;
        }
    }

    return null;
}

async function fetchFromYtApi(apiUrl, meta) {
    const data = await httpGetJson(apiUrl, 9000);
    const audioUrl = deepFindAudioUrl(data);
    if (!audioUrl) return null;
    const downloaded = await downloadAudio(audioUrl, 15000);
    if (!downloaded) return null;
    return { ...downloaded, ...meta };
}

async function tryYtDlp(watchUrl, meta) {
    if (!watchUrl || !isYouTubeUrl(watchUrl)) return null;

    return withTimeout((async () => {
        const tmpDir = os.tmpdir();
        const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const outTemplate = path.join(tmpDir, `ytdlp_${id}.%(ext)s`);

        try {
            await execFileAsync('yt-dlp', [
                watchUrl,
                '--no-playlist',
                '--no-warnings',
                '--force-ipv4',
                '-f', 'bestaudio[ext=m4a]/bestaudio[ext=mp3]/bestaudio/best',
                '-o', outTemplate
            ], { timeout: 14000, maxBuffer: 10 * 1024 * 1024 });
        } catch {
            return null;
        }

        const prefix = `ytdlp_${id}.`;
        let files = [];
        try {
            files = fs.readdirSync(tmpDir).filter((f) => f.startsWith(prefix));
        } catch {
            return null;
        }

        for (const file of files) {
            const fullPath = path.join(tmpDir, file);
            try {
                const buf = fs.readFileSync(fullPath);
                try { fs.unlinkSync(fullPath); } catch {}
                const info = detectAudioInfo(buf);
                if (!info) continue;
                if (info.isWebm) {
                    const conv = await convertWebmToMp3IfPossible(buf);
                    if (conv) return { ...conv, ...meta };
                    continue;
                }
                return { buffer: buf, ...info, ...meta };
            } catch {
                try { fs.unlinkSync(fullPath); } catch {}
            }
        }
        return null;
    })(), 15000, null);
}

async function resolveQueryToTargets(rawQuery) {
    const trimmed = String(rawQuery || '').trim();
    let meta = {
        title: trimmed,
        artist: 'Unknown',
        duration: 'Unknown',
        thumbnail: null
    };
    let ytUrl = '';

    if (isSpotifyUrl(trimmed)) {
        const cleanUrl = normalizeSpotifyUrl(trimmed);
        const oembed = await httpGetJson(`https://open.spotify.com/oembed?url=${encodeURIComponent(cleanUrl)}`, 6000);
        if (oembed?.title) meta.title = String(oembed.title).trim();
        if (oembed?.thumbnail_url) meta.thumbnail = oembed.thumbnail_url;
    } else if (isYouTubeUrl(trimmed)) {
        const vid = extractVideoId(trimmed);
        ytUrl = vid ? `https://www.youtube.com/watch?v=${vid}` : trimmed;
        if (vid) meta.thumbnail = `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
        if (yts && vid) {
            const info = await withTimeout(yts({ videoId: vid }), 5000, null);
            if (info?.title) {
                meta.title = info.title;
                meta.artist = info.author?.name || 'Unknown';
                meta.duration = info.timestamp || 'Unknown';
                meta.thumbnail = info.thumbnail || meta.thumbnail;
            }
        }
    }

    if (!ytUrl && yts && meta.title) {
        const res = await withTimeout(yts(meta.title), 5000, null);
        const video = res?.videos?.[0];
        if (video?.url) {
            ytUrl = video.url;
            meta.title = video.title || meta.title;
            meta.artist = video.author?.name || meta.artist;
            meta.duration = video.timestamp || meta.duration;
            meta.thumbnail = meta.thumbnail || video.thumbnail || null;
        }
    }

    return { meta, ytUrl };
}

async function fetchSongAudio(rawQuery) {
    const { meta, ytUrl } = await resolveQueryToTargets(rawQuery);
    const tasks = [];

    if (meta.title && !isYouTubeUrl(meta.title)) {
        tasks.push(fetchFromSaavn(meta.title));
    }
    if (rawQuery && rawQuery !== meta.title && !isYouTubeUrl(rawQuery) && !isSpotifyUrl(rawQuery)) {
        tasks.push(fetchFromSaavn(rawQuery));
    }

    if (ytUrl && isYouTubeUrl(ytUrl)) {
        const encoded = encodeURIComponent(ytUrl);
        const endpoints = [
            `https://api.vreden.my.id/api/ytmp3?url=${encoded}`,
            `https://api.siputzx.my.id/api/d/ytmp3?url=${encoded}`,
            `https://api.davidcyriltech.my.id/download/ytmp3?url=${encoded}`,
            `https://api.agatz.xyz/api/ytmp3?url=${encoded}`,
            `https://api.nekorinn.my.id/downloader/ytplay-savetube?q=${encodeURIComponent(meta.title || rawQuery)}`,
            `https://delirius-apiofc.vercel.app/download/ytmp3?url=${encoded}`,
            `https://api.dreaded.site/api/ytdl/audio?url=${encoded}`
        ];

        for (const ep of endpoints) {
            tasks.push(fetchFromYtApi(ep, meta));
        }

        tasks.push(tryYtDlp(ytUrl, meta));
    }

    const result = await firstFulfilled(tasks, 22000);
    if (!result) return null;

    return {
        ...result,
        title: result.title || meta.title || rawQuery,
        artist: result.artist || meta.artist || 'Unknown',
        duration: result.duration && result.duration !== 'Unknown' ? result.duration : (meta.duration || 'Unknown'),
        thumbnail: result.thumbnail || meta.thumbnail || null
    };
}

async function runSong(sock, mek, from, args, extra = {}) {
    const targetJid = from || mek?.key?.remoteJid;
    if (!targetJid) return;

    const p = extra.currentPrefix || '.';
    const sendOpts = mek?.key?.fromMe ? {} : { quoted: mek };
    const query = Array.isArray(args) ? args.join(' ').trim() : String(args || '').trim();

    if (!query) {
        return sock.sendMessage(targetJid, {
            text: `⚠️ Kripya gaane ka naam ya link likhein!\n*Example:* \`${p}song Kesariya\`\n\n${FOOTER}`
        }, sendOpts).catch(() => {});
    }

    await sock.sendMessage(targetJid, { react: { text: '⏳', key: mek.key } }).catch(() => {});

    const audioResult = await fetchSongAudio(query);

    if (!audioResult || !audioResult.buffer) {
        await sock.sendMessage(targetJid, { react: { text: '❌', key: mek.key } }).catch(() => {});
        return sock.sendMessage(targetJid, {
            text: `❌ Song download nahi ho paya, kripya gaane ka naam thoda short likh kar dubara try karein.\n\n${FOOTER}`
        }, sendOpts).catch(() => {});
    }

    // 1. Pehle Poster bhejo (bina link ke)
    const captionText =
        `🎶 *${audioResult.title}*\n` +
        `👤 *Artist:* ${audioResult.artist}\n` +
        `⏱️ *Duration:* ${audioResult.duration}\n\n` +
        `${FOOTER}`;

    try {
        const thumbBuf = audioResult.thumbnail ? await downloadImageBuffer(audioResult.thumbnail, 6000) : null;
        if (thumbBuf) {
            await sock.sendMessage(targetJid, {
                image: thumbBuf,
                caption: captionText
            }, sendOpts);
        } else {
            await sock.sendMessage(targetJid, { text: captionText }, sendOpts);
        }
    } catch {}

    // 2. Uske turant neeche Audio Song bhejo
    const safeFileName = `${String(audioResult.title || query).replace(/[\\/:*?"<>|]/g, '').slice(0, 60)}.${audioResult.ext || 'mp3'}`;

    try {
        await sock.sendMessage(targetJid, {
            audio: audioResult.buffer,
            mimetype: audioResult.mimetype || 'audio/mpeg',
            fileName: safeFileName,
            ptt: false
        }, sendOpts);

        await sock.sendMessage(targetJid, { react: { text: '✅', key: mek.key } }).catch(() => {});
    } catch (err) {
        await sock.sendMessage(targetJid, { react: { text: '❌', key: mek.key } }).catch(() => {});
        await sock.sendMessage(targetJid, {
            text: `❌ Song bhejne mein error aa gaya: ${err?.message || 'Unknown error'}\n\n${FOOTER}`
        }, sendOpts).catch(() => {});
    }
}

module.exports = runSong;
module.exports.execute = async (sock, mek, extra = {}) => {
    const targetJid = extra.from || mek?.key?.remoteJid;
    return runSong(sock, mek, targetJid, extra.args || [], extra);
};