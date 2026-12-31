const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

async function ensureYtDlp() {
    const isWin = process.platform === 'win32';
    const binDir = path.join(__dirname, 'bin');
    const binPath = path.join(binDir, isWin ? 'yt-dlp.exe' : 'yt-dlp');

    global.ytDlpStatus = `starting (${process.platform}/${process.arch})`;

    try {
        const st = fs.statSync(binPath);
        if (st.isFile() && st.size > 5 * 1024 * 1024) {
            if (!isWin) {
                try { fs.chmodSync(binPath, 0o755); } catch {}
            }
            global.ytDlpStatus = `ready (${(st.size / (1024 * 1024)).toFixed(1)} MB)`;
            return binPath;
        }
    } catch {}

    let url = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';
    if (isWin) {
        url = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe';
    } else if (process.arch === 'arm64') {
        url = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux_aarch64';
    }

    const tmpPath = `${binPath}.downloading`;
    try {
        global.ytDlpStatus = 'downloading...';
        fs.mkdirSync(binDir, { recursive: true });
        const res = await fetch(url, {
            redirect: 'follow',
            headers: { 'User-Agent': 'Node-yt-dlp-setup' },
            signal: AbortSignal.timeout(120000)
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

        await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmpPath));

        const st = fs.statSync(tmpPath);
        if (st.size < 5 * 1024 * 1024) throw new Error(`Incomplete (${st.size} bytes)`);

        if (fs.existsSync(binPath)) {
            try { fs.unlinkSync(binPath); } catch {}
        }
        fs.renameSync(tmpPath, binPath);
        if (!isWin) fs.chmodSync(binPath, 0o755);
        global.ytDlpStatus = `downloaded (${(st.size / (1024 * 1024)).toFixed(1)} MB)`;
        return binPath;
    } catch (err) {
        try { fs.unlinkSync(tmpPath); } catch {}
        global.ytDlpStatus = `failed: ${err?.code || err?.message || 'unknown'}`;
        return null;
    }
}

module.exports = ensureYtDlp;