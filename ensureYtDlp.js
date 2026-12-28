const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

async function ensureYtDlp() {
    const isWin = process.platform === 'win32';
    const binDir = path.join(process.cwd(), 'bin');
    const binPath = path.join(binDir, isWin ? 'yt-dlp.exe' : 'yt-dlp');

    try {
        const st = fs.statSync(binPath);
        if (st.isFile() && st.size > 5 * 1024 * 1024) return binPath;
    } catch {}

    let url = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';
    if (isWin) {
        url = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe';
    } else if (process.arch === 'arm64') {
        url = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux_aarch64';
    }

    const tmpPath = `${binPath}.downloading`;
    try {
        fs.mkdirSync(binDir, { recursive: true });
        const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(60000) });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

        await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmpPath));

        const st = fs.statSync(tmpPath);
        if (st.size < 5 * 1024 * 1024) throw new Error('Incomplete download');

        fs.renameSync(tmpPath, binPath);
        if (!isWin) fs.chmodSync(binPath, 0o755);
        return binPath;
    } catch {
        try { fs.unlinkSync(tmpPath); } catch {}
        return null;
    }
}

module.exports = ensureYtDlp;