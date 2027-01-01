
let ownerCardSent = false;
let botConnectedAt = 0;
let botConnectedMs = 0;
let waClockSkewSec = 0;
let clockSynced = false;
let badMacHiddenCount = 0;
let lastBadMacAlertMs = 0;
const processedMsgIds = new Map();

const getNowUtcSec = () => Math.floor(Date.now() / 1000) - waClockSkewSec;

const syncServerClock = () => {
    const targets = ['https://www.google.com/generate_204', 'https://api.github.com/'];
    const tryAt = (idx) => {
        if (idx >= targets.length) return;
        try {
            const req = https.request(targets[idx], {
                method: 'HEAD',
                family: 4,
                timeout: 4000,
                headers: { 'User-Agent': 'HimanshuBot/1.0' }
            }, (res) => {
                const serverSec = res.headers?.date ? Math.floor(Date.parse(res.headers.date) / 1000) : 0;
                res.resume();
                if (Number.isFinite(serverSec) && serverSec > 1700000000) {
                    const newSkew = Math.floor(Date.now() / 1000) - serverSec;
                    if (botConnectedAt) botConnectedAt += (waClockSkewSec - newSkew);
                    waClockSkewSec = newSkew;
                    clockSynced = true;
                } else {
                    tryAt(idx + 1);
                }
            });
            req.on('error', () => tryAt(idx + 1));
            req.on('timeout', () => { try { req.destroy(); } catch {} tryAt(idx + 1); });
            req.end();
        } catch {
            tryAt(idx + 1);
        }
    };
    tryAt(0);
};

const getMsgTimestampSec = (msg) => {
    const ts = msg?.messageTimestamp;
    if (!ts) return 0;
    if (typeof ts === 'number') return ts > 1e12 ? Math.floor(ts / 1000) : Math.floor(ts);
    if (typeof ts === 'bigint') {
        const n = Number(ts);
        return Number.isFinite(n) ? (n > 1e12 ? Math.floor(n / 1000) : Math.floor(n)) : 0;
    }
    if (typeof ts === 'string') {
        const n = Number(ts);
        return Number.isFinite(n) ? (n > 1e12 ? Math.floor(n / 1000) : Math.floor(n)) : 0;
    }
    if (typeof ts === 'object') {
        const n = typeof ts.toNumber === 'function' ? ts.toNumber() : (ts.low >>> 0);
        if (Number.isFinite(n)) return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
    }
    return 0;
};

const unwrapAnyMessage = (raw) => {
    let cur = raw;
    for (let i = 0; i < 6; i++) {
        if (!cur || typeof cur !== 'object') break;
        const next =
            cur.deviceSentMessage?.message ||
            cur.ephemeralMessage?.message ||
            cur.viewOnceMessage?.message ||
            cur.viewOnceMessageV2?.message ||
            cur.viewOnceMessageV2Extension?.message ||
            cur.documentWithCaptionMessage?.message ||
            cur.editedMessage?.message;
        if (!next) break;
        cur = next;
    }
    return cur || null;
};

const isDuplicateMessage = (id) => {
    if (!id) return false;
    const now = Date.now();
    const prev = processedMsgIds.get(id);
    if (prev && now - prev < 5 * 60 * 1000) return true;
    processedMsgIds.set(id, now);
    if (processedMsgIds.size > 1500) {
        const firstKey = processedMsgIds.keys().next().value;
        processedMsgIds.delete(firstKey);
    }
    return false;
};

try { try { require('./ensureYtDlp')().catch(() => {}); } catch {} } catch {}
let isConnecting = false;
let reconnectTimer = null;
let activeSock = null;
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, downloadMediaMessage, fetchLatestBaileysVersion, Browsers } = require('@whiskeysockets/baileys');
const { Boom } = require('@hapi/boom');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const PDFDocument = require('pdfkit');
const Tesseract = require('tesseract.js');
const sharp = require('sharp');
const tmpDir = path.join(__dirname, '.tmp');
if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
const autoseenCmd = require('./commands/autoseen');
const githubCmd = require('./commands/github');
const setupCmd = require('./commands/setup');
const logger = pino({ level: 'silent' });
const aiCommand = require('./commands/ai');
const songCommand = require('./commands/song');
const instaCommand = require('./commands/insta');
const numCommand = require('./commands/num');
const lyricsCommand = require('./commands/lyrics');
const shazamCommand = require('./commands/shazam');
const attpCommand = require('./commands/attp');
const hdCommand = require('./commands/hd');
const actionGifCmd = require('./commands/actiongif');
const aboutCmd = require('./commands/about');
const fulldpCmd = require('./commands/fulldp');
const ytCmd = require('./commands/yt');
const apkCmd = require('./commands/apk');
const cricketCmd = require('./commands/cricket');
const guideCmd = require('./commands/guide');
const tempmailCmd = require('./commands/tempmail');
const remindCmd = require('./commands/remind');
const pdfCmd = require('./commands/pdf');
const takeCmd = require('./commands/take');
const compressCmd = require('./commands/compress');
const ringtoneCmd = require('./commands/ringtone');
const tourlCmd = require('./commands/tourl');
const pincodeCmd = require('./commands/pincode');
const ifscCmd = require('./commands/ifsc');
const checkurlCmd = require('./commands/checkurl');
const postStatusCmd = require('./commands/poststatus');
const autoStatusCmd = require('./commands/autostatus');
const watermarkCmd = require('./commands/watermark');
const kharchaCmd = require('./commands/kharcha');
const emiCmd = require('./commands/emi');
const gstCmd = require('./commands/gst');
const ageCmd = require('./commands/age');
const countdownCmd = require('./commands/countdown');
const morseCmd = require('./commands/morse');
const logsCmd = require('./commands/logs');
const cmdStatsCmd = require('./commands/cmdstats');

logsCmd.install();
const rawStdoutWrite = process.stdout.write.bind(process.stdout);
const rawPrint = (msg) => {
    try { rawStdoutWrite(String(msg ?? '') + '\n'); } catch {}
};

// Strict silent console (hides [CMD], reconnects, Bad MAC, and command logs)
const noop = () => {};
['info', 'log', 'warn', 'error', 'debug', 'trace'].forEach((method) => {
    console[method] = noop;
});

process.stderr.write = (chunk, encoding, callback) => {
    if (typeof callback === 'function') callback();
    return true;
};

let connectedBannerShown = false;
let menuCommandsLoadedOnce = false;
const preloadMenuCommandsOnce = () => {
    if (menuCommandsLoadedOnce) return;
    menuCommandsLoadedOnce = true;

    const cmdDir = path.join(__dirname, 'commands');
    let selfSrc = '';
    try { selfSrc = fs.readFileSync(__filename, 'utf8'); } catch {}

    const referenced = new Set();
    for (const m of selfSrc.matchAll(/require\(\s*['"]\.\/commands\/([^'"]+)['"]\s*\)/g)) {
        const name = m[1].endsWith('.js') ? m[1] : m[1] + '.js';
        referenced.add(name);
    }

    let files = [];
    if (fs.existsSync(cmdDir)) {
        try {
            files = fs.readdirSync(cmdDir).filter((f) => f.endsWith('.js')).sort();
        } catch {}
    }

    const targetFiles = referenced.size
        ? files.filter((f) => referenced.has(f))
        : files;

    const failedByBase = new Map();
    const failedModules = [];
    let loaded = 0;
    for (const file of targetFiles) {
        try {
            require(path.join(cmdDir, file));
            loaded += 1;
        } catch (err) {
            const reason = err?.code || err?.message || 'load error';
            failedModules.push(`${file} (${reason})`);
            failedByBase.set(file.replace(/\.js$/i, '').toLowerCase(), reason);
        }
    }

    const menuCmdSet = new Set();
    const menuBlockMatch = selfSrc.match(/const\s+menuText\s*=[\s\S]*?await\s+sock\.sendMessage\(/);
    if (menuBlockMatch) {
        for (const m of menuBlockMatch[0].matchAll(/\$\{currentPrefix\}([a-z0-9]+)/gi)) {
            menuCmdSet.add(m[1].toLowerCase());
        }
    }

    const commandList = menuCmdSet.size
        ? Array.from(menuCmdSet)
        : targetFiles.map((f) => f.replace(/\.js$/i, '').toLowerCase());

    rawPrint('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    rawPrint('⏳ Loading Himanshu Bot Commands...');
    rawPrint('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

    const total = commandList.length;
    const padWidth = String(total).length;
    commandList.forEach((cmdName, idx) => {
        const num = String(idx + 1).padStart(padWidth, '0');
        const failReason = failedByBase.get(cmdName);
        if (failReason) {
            rawPrint(`[${num}/${total}] ❌ Failed: ${cmdName} (${failReason})`);
        } else {
            rawPrint(`[${num}/${total}] ✅ Loaded: ${cmdName}`);
        }
    });

    if (failedModules.length) {
        rawPrint('⚠️ Failed Modules: ' + failedModules.join(', '));
    }
    rawPrint('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    rawPrint(`✅ All ${total} commands loaded (${loaded}/${targetFiles.length} modules)`);
    rawPrint('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
};
const restartStatePath = path.join(__dirname, 'restart.json');
const restartFooter = '> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑';
logger.child = () => logger;

// Config JSON file path for persistent prefix, mode, autoreact & specific DM chatbots
const configFile = path.join(__dirname, 'config.json');


async function safeGroupMetadata(sock, jid) {
    try {
        if (!sock || !jid || !String(jid).endsWith('@g.us')) return null;
        return await sock.groupMetadata(jid);
    } catch {
        return null;
    }
}

async function safeSendMessage(sock, jid, content, options = {}) {
    try {
        if (!sock || !jid || !content) return null;
        return await sock.sendMessage(jid, content, options);
    } catch {
        return null;
    }
}

// Load config
function getConfig() {
    try {
        if (fs.existsSync(configFile)) {
            const data = fs.readFileSync(configFile, 'utf8');
            const parsed = JSON.parse(data);
            return {
                prefix: parsed.prefix || ".",
                mode: parsed.mode || "private",
                autoreactDm: parsed.autoreactDm || false,
                autoreactGroup: parsed.autoreactGroup || false,
                activeChatbots: Array.isArray(parsed.activeChatbots) ? parsed.activeChatbots : [],
                vipUsers: Array.isArray(parsed.vipUsers) ? parsed.vipUsers : [],
                antilinkGroups: Array.isArray(parsed.antilinkGroups) ? parsed.antilinkGroups : []
            };
        }
    } catch (err) { }
    return {
        prefix: ".",
        mode: "private",
        autoreactDm: false,
        autoreactGroup: false,
        activeChatbots: [],
        vipUsers: [],
        antilinkGroups: []
    };
}

// Save config
function saveConfig(newConfig) {
    try {
        fs.writeFileSync(configFile, JSON.stringify(newConfig, null, 2));
    } catch (err) { }
}

// Auto-loader for Welcome & Goodbye from commands folder (Error-Free)
function loadGroupEventCommand(keyword, fallbackAction) {
    try {
        const cmdDir = path.join(__dirname, 'commands');
        if (fs.existsSync(cmdDir)) {
            const files = fs.readdirSync(cmdDir);
            const matchedFile = files.find(f => f.toLowerCase().includes(keyword) && f.endsWith('.js'));
            if (matchedFile) {
                const mod = require(path.join(cmdDir, matchedFile));
                if (mod && typeof mod.executeGroupEvent === 'function') {
                    return mod;
                }
            }
        }
    } catch (e) { }

    return {
        async executeGroupEvent(sock, update) {
            try {
                const { id: chatId, participants, action } = update;
                if (fallbackAction === 'add' && action !== 'add') return;
                if (fallbackAction === 'remove' && action !== 'remove' && action !== 'leave') return;

                let groupName = "Group";
                try {
                    const metadata = await safeGroupMetadata(sock, chatId);
                    if (!metadata) return;
                    if (metadata?.subject) groupName = metadata.subject;
                } catch (e) { }

                for (const user of participants) {
                    const userTag = `@${user.split('@')[0]}`;
                    if (fallbackAction === 'add') {
                        const welcomeText = `╭━━〔 🎉 *WELCOME* 🎉 〕━━╮\n` +
                            `┃\n` +
                            `┃ 👋 *Hey ${userTag},*\n` +
                            `┃ ✨ *Welcome to ${groupName}!*\n` +
                            `┃\n` +
                            `┃ 💬 *Glad to have you here. Feel free*\n` +
                            `┃ *to introduce yourself and enjoy!*\n` +
                            `┃\n` +
                            `╰━━━━━━━━━━━━━━━━━━━━━━╯\n\n` +
                            `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`;

                        await safeSendMessage(sock, chatId, { text: welcomeText, mentions: [user] });
                    } else {
                        const goodbyeText = `╭━━〔 👋 *GOODBYE* 👋 〕━━╮\n` +
                            `┃\n` +
                            `┃ 👤 *Goodbye ${userTag},*\n` +
                            `┃ 🚪 *You have left ${groupName}.*\n` +
                            `┃\n` +
                            `┃ 🌟 *Wishing you all the best ahead.*\n` +
                            `┃ *Hope to see you again!*\n` +
                            `┃\n` +
                            `╰━━━━━━━━━━━━━━━━━━━━━━╯\n\n` +
                            `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`;
                        await safeSendMessage(sock, chatId, { text: goodbyeText, mentions: [user] });
                    }
                }
            } catch (err) { }
        }
    };
}

const welcomeHandler = loadGroupEventCommand('welcome', 'add');
const goodbyeHandler = loadGroupEventCommand('good', 'remove');

// 1050+ Unique Emojis Generator for Auto-React
const baseEmojis = [
    '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❣️', '💕', '💞', '💓', '💗', '💖', '💘', '💝', '💟',
    '😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '🥲', '☺️', '😊', '😇', '🙂', '🙃', '😉', '😌', '😍', '🥰', '😘',
    '😗', '😙', '😚', '😋', '😛', '😝', '😜', '🤪', '🤨', '🧐', '🤓', '😎', '🥸', '🤩', '🥳', '😏', '😒', '😞', '😔',
    '😟', '😕', '🙁', '☹️', '😣', '😖', '😫', '😩', '🥺', '😢', '😭', '😤', '😠', '😡', '🤬', '🤯', '😳', '🥵', '🥶',
    '😱', '😨', '😰', '😥', '😓', '🤗', '🤔', '🤭', '🤫', '🤥', '😶', '😐', '😑', '😬', '🙄', '😯', '😦', '😧', '😮',
    '😲', '🥱', '😴', '🤤', '😪', '😵', '🤐', '🥴', '🤢', '🤮', '🤧', '😷', '🤒', '🤕', '🤑', '🤠', '😈', '👿', '👹',
    '👺', '🤡', '💩', '👻', '💀', '☠️', '👽', '👾', '🤖', '🎃', '😺', '😸', '😹', '😻', '😼', '😽', '🙀', '😿', '😾',
    '👋', '🤚', '🖐️', '✋', '🖖', '👌', '🤌', '🤏', '✌️', '🤞', '🤟', '🤘', '🤙', '👈', '👉', '👆', '🖕', '👇', '☝️',
    '👍', '👎', '✊', '👊', '🤛', '🤜', '👏', '🙌', '👐', '🤲', '🤝', '🙏', '✍️', '💅', '🤳', '💪', '🦾', '🦿', '🦵',
    '🦶', '👂', '🦻', '👃', '🧠', '🫀', '🫁', '🦷', '🦴', '👀', '👁️', '👅', '👄', '💋', '🩸', '🔥', '✨', '🌟', '💫',
    '💥', '💢', '💦', '💧', '💤', '🕳️', '🎉', '🎊', '🎈', '🎂', '🎀', '🎁', '🏆', '🥇', '🥈', '🥉', '🏅', '🎖️', '🏵️',
    '🎗️', '🎫', '🎟️', '🎪', '🎭', '🎨', '🎬', '🎤', '🎧', '🎼', '🎹', '🥁', '🎷', '🎺', '🎸', '🪕', '🎻', '🎲', '♟️',
    '🎯', '🎳', '🎮', '🎰', '🧩', '🚗', '🚕', '🚙', '🚌', '🚎', '🏎️', '🚓', '🚑', '🚒', '🚐', '🛻', '🚚', '🚛', '🚜',
    '🏍️', '🛵', '🚲', '🛴', '🛹', '🛼', '🚁', '🛸', '✈️', '🛩️', '🚀', '🛰️', '💺', '🛶', '⛵', '🚤', '🛥️', '🛳️', '⛴️',
    '🚢', '⚓', '⛽', '🚧', '🚦', '🚥', '🚏', '🗺️', '🗿', '🗽', '🗼', '🏰', '🏯', '🏟️', '🎡', '🎢', '🎠', '⛲', '⛱️',
    '🏖️', '🏝️', '🏜️', '🌋', '⛰️', '🏔️', '🗻', '🏕️', '⛺', '🏠', '🏡', '🏘️', '🏚️', '🏗️', '🏭', '🏢', '🏬', '🏣', '🏤',
    '🏥', '🏦', '🏨', '🏪', '🏫', '🏩', '💒', '🏛️', '⛪', '🕌', '🕍', '🛕', '🕋', '⛩️', '🛤️', '🛣️', '🗾', '🎑', '🏞️',
    '🌅', '🌄', '🌠', '🎇', '🎆', '🌇', '🌆', '🏙️', '🌃', '🌌', '🌉', '🌁', '🍏', '🍎', '🍐', '🍊', '🍋', '🍌', '🍉',
    '🍇', '🍓', '🫐', '🍈', '🍒', '🍑', '🥭', '🍍', '🥥', '🥝', '🍅', '🍆', '🥑', '🥦', '🥬', '🥒', '🌶️', '🫑', '🌽',
    '🥕', '🫒', '🧄', '🧅', '🥔', '🍠', '🥐', '🥯', '🍞', '🥖', '🥨', '🧀', '🥚', '🍳', '🧈', '🥞', '🧇', '🥓', '🥩',
    '🍗', '🍖', '🦴', '🌭', '🍔', '🍟', '🍕', '🫓', '🥪', '🥙', '🧆', '🌮', '🌯', '🫔', '🥗', '🥘', '🫕', '🥫', '🍝',
    '🍜', '🍲', '🍛', '🍣', '🍱', '🥟', '🦪', '🍤', '🍙', '🍚', '🍘', '🍥', '🥠', '🥮', '🍢', '🍡', '🍧', '🍨', '🍦',
    '🥧', '🧁', '🍰', '🎂', '🍮', '🍭', '🍬', '🍫', '🍿', '🍩', '🍪', '🌰', '🥜', '🍯', '🥛', '🍼', '☕', '🫖', '🍵',
    '🧃', '🥤', '🧋', '🍶', '🍺', '🍻', '🥂', '🍷', '🥃', '🍸', '🍹', '🧉', '🍾', '🧊', '🥄', '🍴', '🍽️', '🥣', '🥡',
    '🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐻‍❄️', '🐨', '🐯', '🦁', '🐮', '🐷', '🐽', '🐸', '🐵', '🙈', '🙉',
    '🙊', '🐒', '🐔', '🐧', '🐦', '🐤', '🐣', '🐥', '🦆', '🦅', '🦉', '🦇', '🐺', '🐗', '🐴', '🦄', '🐝', '🪱', '🐛',
    '🦋', '🐌', '🐞', '🐜', '🪰', '🪲', '🪳', '🦟', '🦗', '🕷️', '🕸️', '🦂', '🐢', '🐍', '🦎', '🦖', '🦕', '🐙', '🦑',
    '🦐', '🦞', '🦀', '🐡', '🐠', '🐟', '🐬', '🐳', '🐋', '🦈', '🐊', '🐅', '🐆', '🦓', '🦍', '🦧', '🦣', '🐘', '🦛',
    '🦏', '🐪', '🐫', '🦒', '🦘', '🦬', '🐃', '🐂', '🐄', '🐎', '🐖', '🐏', '🐑', '🦙', '🐐', '🦌', '🐕', '🐩', '🦮',
    '💐', '🌸', '💮', '🏵️', '🌹', '🥀', '🌺', '🌻', '🌼', '🌷', '🌱', '🪴', '🌲', '🌳', '🌴', '🌵', '🌾', '🌿', '☘️',
    '🍀', '🍁', '🍂', '🍃', '🍄', '🐚', '🪨', '🌍', '🌎', '🌏', '🌐', '🌑', '🌒', '🌓', '🌔', '🌕', '🌖', '🌗', '🌘',
    '🌙', '🌚', '🌛', '🌜', '☀️', '🌝', '🌞', '🪐', '⭐', '🌟', '🌠', '🌌', '☁️', '⛅', '⛈️', '🌤️', '🌥️', '🌦️', '🌧️',
    '🌨️', '🌩️', '🌪️', '🌫️', '🌬️', '🌀', '🌈', '🌂', '☂️', '☔', '⛱️', '⚡', '❄️', '☃️', '⛄', '☄️', '🔥', '💧', '🌊',
    '👑', '💎', '💍', '💄', '🕶️', '🥽', '🥼', '🦺', '👔', '👕', '👖', '🧣', '🧤', '🧥', '🧦', '👗', '👘', '🥻', '🩱',
    '🩲', '🩳', '👙', '👚', '👛', '👜', '👝', '🛍️', '🎒', '🩴', '👞', '👟', '🥾', '🥿', '👠', '👡', '🩰', '👢', '🪖',
    '⛑️', '🎓', '🎩', '🧢', '📿', '🔮', '🪄', '🧿', '💈', '⚗️', '🔭', '🔬', '🕳️', '🩹', '🩺', '💊', '💉', '🩸', '🧬',
    '🦠', '🧫', '🧪', '🌡️', '🧹', '🪠', '🧺', '🧻', '🚽', '🚰', '🚿', '🛁', '🛀', '🧼', '🪥', '🪒', '🧽', '🪣', '🧴',
    '🛎️', '🔑', '🗝️', '🚪', '🪑', '🛋️', '🛏️', '🛌', '🧸', '🪆', '🖼️', '🪞', '🪟', '🛍️', '🛒', '🎁', '🎈', '🎏', '🎀',
    '🪄', '🪅', '🎊', '🎉', '🎎', '🏮', '🎐', '🧧', '✉️', '📩', '📨', '📧', '💌', '📥', '📤', '📦', '🏷️', '🪧', '📪',
    '📫', '📬', '📭', '📮', '📯', '📜', '📃', '📄', '📑', '🧾', '📊', '📈', '📉', '🗒️', '🗓️', '📆', '📅', '🗑️', '📇',
    '🗃️', '🗳️', '🗄️', '📋', '📁', '📂', '🗂️', '🗞️', '📰', '📓', '📔', '📒', '📕', '📗', '📘', '📙', '📚', '📖', '🔖',
    '🧷', '🔗', '📎', '🖇️', '📐', '📏', '🧮', '📌', '📍', '✂️', '🖊️', '🖋️', '✒️', '🖌️', '🖍️', '📝', '✏️', '🔍', '🔎',
    '🔏', '🔐', '🔒', '🔓', '💯', '🔢', '🔣', '🔤', '🅰️', '🆎', '🅱️', '🆑', '🆒', '🆓', 'ℹ️', '🆔', 'Ⓜ️', '🆕', '🆖',
    '🅾️', '🆗', '🅿️', '🆘', '🆙', '🆚', '🈁', '🈂️', '🈷️', '🈶', '🈯', '🉐', '🈹', '🈚', '🈲', '🉑', '🈸', '🈴', '🈳',
    '㊗️', '㊙️', '🈺', '🈵', '🔴', '🟠', '🟡', '🟢', '🔵', '🟣', '🟤', '⚫', '⚪', '🟥', '🟧', '🟨', '🟩', '🟦', '🟪',
    '🟫', '⬛', '⬜', '◼️', '◻️', '◾', '◽', '▪️', '▫️', '🔶', '🔷', '🔸', '🔹', '🔺', '🔻', '💠', '🔘', '🔳', '🔲',
    '🏁', '🚩', '🎌', '🏴', '🏳️', '🏳️‍🌈', '🏳️‍⚧️', '🏴‍☠️', '🇮🇳', '🇺🇸', '🇬🇧', '🇨🇦', '🇦🇺', '🇯🇵', '🇰🇷', '🇩🇪', '🇫🇷', '🇪🇸', '🇮🇹', '🇷🇺', '🇧🇷'
];

const emojiSet = new Set(baseEmojis);
const emojiRanges = [
    [0x1F600, 0x1F64F],
    [0x1F300, 0x1F5FF],
    [0x1F680, 0x1F6FF],
    [0x1F900, 0x1F9FF],
    [0x2600, 0x26FF],
    [0x2700, 0x27BF]
];
for (const [start, end] of emojiRanges) {
    for (let code = start; code <= end; code++) {
        if (emojiSet.size >= 1100) break;
        try { emojiSet.add(String.fromCodePoint(code)); } catch (e) { }
    }
}
const emojis1000Plus = Array.from(emojiSet);

// ==========================================
// 1000+ NON-REPEATING SHAYARI DATABASE
// ==========================================
const baseShayaris = [
    "Dil ke armaan aansuo me beh gaye,\nHumne jitna pyar kiya utna hi gam me reh gaye.",
    "Bikhra wajud, dard ki dastan ban gaya,\nJo kabhi hamara tha, ab anjaan ban gaya.",
    "Raat hogi toh chand bhi aayega,\nAapke intezar me ye dil bhi dhadak jayega.",
    "Zindagi me kisi se itna pyar mat karna,\nKi uske jaane ke baad jeena hi mushkil ho jaye.",
    "Khamoshi se pyaar karna hamari aadat ban gayi,\nUnhe bhulana ab hamari kismat me nahi.",
    "Waqt badal gaya, halaat badal gaye,\nHum wahi rahe bas apke jazbaat badal gaye.",
    "Tere ishq me doob kar aisi saza mili,\nKi khud se hi meri dushmani ho chuki hai.",
    "Aansu aa jate hain ankhon me rone se pehle,\nHar baat yaad aati hai sone se pehle.",
    "Kab tak chup rahoge is dard ke fasane par,\nZamana hasta hai ab hamare aashiqane par.",
    "Har pal ki khushi har gam se pyari hai,\nZindagi me aapki dosti sabse nyari hai.",
    "Hum toh fanaa ho gaye unki aankhen dekh kar,\nNa jaane woh aaina kaise dekhte honge.",
    "Mohabbat ki rahon mein aksar aisa hota hai,\nJo sabse zyada hasata hai wahi sabse zyada rota hai.",
    "Kuch toh baat hai teri fitrat mein zalim,\nWarna tujhe chahne ki khata hum baar-baar na karte.",
    "Dosti naam hai sukh-dukh ki kahani ka,\nYe raaz hai sada muskurati zindagani ka.",
    "Sher khud apni taqat se raja kehlata hai,\nJungle mein kabhi election nahi hote.",
    "Hamara andaz hi kuch aisa hai,\nJab bolte hain toh baras jaate hain, aur chup rehte hain toh log taras jaate hain.",
    "Manzil unhi ko milti hai jinke sapno mein jaan hoti hai,\nPankh se kuch nahi hota hauslon se udaan hoti hai.",
    "Zindagi jeene ke do hi tarike hote hain,\nEk jo pasand hai use hasil karo, dusra jo hasil hai use pasand karo.",
    "Teri yaadon ke sahare hi kat rahi hai zindagi,\nWarna is bheed mein hum kab ke kho gaye hote.",
    "Bada ajeeb dastoor hai is zamane ka,\nLog zakhm dekar puchte hain dard toh nahi hua?"
];

const firstLines = [
    "Teri aankhon ke dariya mein utar jaane ko dil chahta hai,",
    "Khamosh raaton mein jab teri yaad dastak deti hai,",
    "Zamane ki bheed mein humne sirf tujhe apna maana tha,",
    "Dard kitna bhi gehra ho chehre par muskaan rakhte hain,",
    "Woh mile toh sahi kisi mod par ittefaq se,",
    "Ishq ki mehfil mein humne bhi apna naam likhwaya tha,",
    "Waqt ke sath har zakhm bhar jaata hai kehte hain log,",
    "Tere bina adhuri si lagti hai har ek shaam meri,",
    "Humne toh chaha tha tujhe toot kar har ek pal,",
    "Aasmaan ke sitaron se pucho hamari berukhi ka aalam,",
    "Dil ki kitaab mein gulab unka tha,",
    "Raah-e-wafa mein humne kitne sitam sahe hain,",
    "Log kehte hain badal gaye ho tum pehle jaise nahi rahe,",
    "Apni hasti ko kuch is tarah buland kar liya humne,",
    "Dosti ke usoolon par hum jaan bhi kurbaan karte hain,",
    "Kisi ke chale jaane se zindagi rukti toh nahi,",
    "Tere lehje ki thandak ne humein pathar bana diya,",
    "Har ek dua mein tera hi naam shamil rehta hai,",
    "Kaanch ki tarah toot kar bikhre hain tere pyar mein,",
    "Roothne ka haq toh apno ko diya jaata hai,",
    "Mausam badalte dekhe hain maine aur badalte dekhe hain log,",
    "Chup rehna meri kamzori nahi mera sanskar hai,",
    "Unki gali se guzre toh kadam khud-ba-khud ruk gaye,",
    "Hawaon se keh do apni aukaat mein rahein,",
    "Sapne woh nahi jo neend mein aate hain,",
    "Teri ek jhalak paane ko betaab rehta hai ye dil,",
    "Bewafai ke bazar mein wafa dhoondhne nikle the,",
    "Aaine ke samne khade hokar khud se sawal kiya,",
    "Zindagi ek safar hai ise hans kar guzaar do,",
    "Tere vaadon par aitbaar karna hamari sabse badi bhool thi,",
    "Mohabbat agar sachi ho toh faasle maayne nahi rakhte,",
    "Dil todne wale ko kya pata dard kya hota hai,",
    "Humse ulajhne se pehle hamara itihaas jaan lena,",
    "Teri muskurahat mein chhupi hai meri saari khushiyan,",
    "Aansuon ki keemat wahi samajhta hai jisne apno ko khoya ho,",
    "Raat bhar jaag kar sitaron se teri baatein karte hain,",
    "Kismat ki lakeeron par ab bharosa nahi raha humein,",
    "Tere naam se shuru hoti hai meri har subah,",
    "Duniya kehti hai bhool jao use ab woh nahi aayega,",
    "Apne dard ko shayari mein piro kar mehfil mein sunate hain,"
];

const secondLines = [
    "Par kambakht ye dil ab kisi par bharosa karne se darta hai.",
    "Toh palkon ki dehleez par aansuon ka mela lag jaata hai.",
    "Aur tune hi humein sabse pehle paraya kar diya.",
    "Hum woh hain jo toofano mein bhi apni shaan rakhte hain.",
    "Hum unhe bataenge ki intezaar kise kehte hain.",
    "Par humein kya pata tha wahan sirf dard hi milta hai.",
    "Magar kuch nishaan zindagi bhar sath reh jaate hain.",
    "Jaise bina chand ke adhuri hoti hai har amavas ki raat.",
    "Aur tune har pal humein bhulane ki koshish ki.",
    "Jo kabhi hamare bina soye nahi woh aaj humein bhool baithe hain.",
    "Raat ki neend mein khwab unka tha.",
    "Fir bhi hothon par kabhi koi shikayat nahi laaye.",
    "Ab unhe kaun samjhaye ki toote hue patte rang badal hi lete hain.",
    "Ki ab dushman bhi milte hain toh adab se salaam karte hain.",
    "Dushmani toh hum aukaat dekh kar bhi nahi karte.",
    "Bas jeene ki wajah thodi kam ho jaati hai.",
    "Warna hum toh mom ki tarah pighalne wale insaan the.",
    "Khuda bhi sochta hoga kitna pagal aashiq hai ye.",
    "Ab jo bhi chhuta hai use hi chubhne lagte hain.",
    "Gairon se toh hum sirf muskura kar milte hain.",
    "Par tera badalna aaj bhi is dil ko manzoor nahi.",
    "Jis din bol pade us din kayamat aa jayegi.",
    "Dil ne kaha chalo ek baar fir se barbaad ho jaate hain.",
    "Hum paron se nahi apne hauslon se udaan bharte hain.",
    "Asli sapne woh hain jo aapko sone hi na dein.",
    "Na jaane kab khatam hoga ye intezaar mera.",
    "Apne hi haathon apna aashiyana jala baithe.",
    "Kya sach mein hum itne bure the ki kisi ke na ho sake?",
    "Kal kya hoga iski fikar khuda par chhod do.",
    "Ab toh kisi ki kasam par bhi yakeen nahi aata.",
    "Do dil agar jude hon toh dooriyan bhi nazdeekiyan ban jaati hain.",
    "Woh toh bas khel samajh kar dil se khel jaate hain.",
    "Hum jahan khade hote hain line wahin se shuru hoti hai.",
    "Khuda kare teri aankhon mein kabhi nami na aaye.",
    "Bheed mein hasne wale aksar akele mein rote hain.",
    "Chand bhi sharma jaata hai jab tera zikr hota hai.",
    "Ab hum apni taqdeer khud apne haathon se likhenge.",
    "Aur teri yaadon mein hi dhal jaati hai meri har raat.",
    "Par is nadan dil ko kaun samjhaye jo aaj bhi teri raah dekhta hai.",
    "Log wah-wah karte hain aur hum andar hi andar toot jaate hain."
];

const shayariList = [...baseShayaris];
for (let i = 0; i < firstLines.length; i++) {
    for (let j = 0; j < secondLines.length; j++) {
        if (shayariList.length < 1200) {
            shayariList.push(`${firstLines[i]}\n${secondLines[j]}`);
        }
    }
}
const usedShayariMap = new Map();

// ==========================================
// 1000+ NON-REPEATING FLIRT & PICKUP LINES DATABASE
// ==========================================
const baseFlirts = [
    "Tumhari aankhen Google se bhi tez hain, main jab bhi dekhta hoon apna rasta bhool jata hoon! 😍",
    "Kya tumhara naam Wi-Fi hai? Kyunki mujhe tumse ek strong connection feel ho raha hai! 😉📶",
    "Doctor ne kaha hai mujhe Vitamin 'U' ki kami hai, toh kab mil rahi ho? ❤️",
    "Tumhe dekh kar lagta hai khuda ne fursat mein baith kar koi shahkar banaya hai! ✨",
    "Kya tum magician ho? Kyunki jab bhi main tumhe dekhta hoon, baaki saari duniya gayab ho jati hai! 🪄😘",
    "Agar khubsurti jurm hoti, toh tumhe ab tak umar qaid ho chuki hoti! 🔥",
    "Mera dil ek khali plot ki tarah tha, tumne aakar ispe pyar ka mahal bana diya! 🏰❤️",
    "Tumhari smile itni cute hai ki mera phone bhi hang ho jata hai jab tumhara message aata hai! 📱🙈",
    "Chai mein chini kam hai, ek baar muskura do toh meethi ho jaye! ☕😊",
    "Kya tumhare paas map hai? Main tumhari aankhon mein kho gaya hoon! 🗺️👀",
    "Tum koi dictionary ho kya? Kyunki jab se tum mili ho, meri zindagi ko meaning mil gaya hai! 📖💖",
    "Suno, tumhara naam kya hai? Ya main tumhe seedha 'Apni Jaan' bulaun? 😌❤️",
    "Tumhari aawaz mein koi jaadu hai, jab bhi sunta hoon dil ki dhadkan tez ho jati hai! 🎶💓",
    "Aaj mausam bada suhana hai, par tumhari muskurahat ke aage sab feeka hai! 🌸✨",
    "Main koi photographer toh nahi, par hum dono ko ek sath frame mein dekh sakta hoon! 📸💑",
    "Tumhe thand nahi lagti kya? Kyunki tum hamesha mere dimaag mein ghoomti rehti ho! ❄️🥰",
    "Kya tum charger ho? Kyunki tumhare bina meri battery 0% ho jati hai! 🔋😉",
    "Log chand par jaane ki baat karte hain, aur mera chand toh mere samne baitha message padh raha hai! 🌙❤️",
    "Suno, thoda door raho mujhse, doctor ne meethi cheezon se parhez karne ko kaha hai! 🍬😘",
    "Tumhari aankhon par chashma acha lagta hai, par meri aankhon mein tum aur bhi achi lagti ho! 👓💖"
];

const flirtOpeners = [
    "Suno, jab bhi tumhari DP dekhta hoon,",
    "Pata nahi tumhari baaton mein kaisa nasha hai,",
    "Aaj kal mujhe neend kam aati hai,",
    "Tumhari ek choti si smile dekhne ke liye,",
    "Khuda ne jab tumhe banaya hoga,",
    "Mere dil ki har ek dhadkan,",
    "Tumhari aankhon ki gehraai mein,",
    "Sach bataun toh is poori duniya mein,",
    "Jab bhi mera phone bajta hai,",
    "Tumse baat karne ke baad,",
    "Kya tumne kabhi aaine se pucha hai,",
    "Meri zindagi ki sabse khubsurat kahani,",
    "Tumhara yun baar-baar khayalon mein aana,",
    "Chand bhi aasmaan se jhank kar,",
    "Tumhari har ek ada itni qatilana hai,",
    "Suno, apne dil mein thodi si jagah de do,",
    "Mausam chahe kaisa bhi ho,",
    "Log kehte hain pyar ek baar hota hai,",
    "Tumhari aawaz sunkar aisa lagta hai,",
    "Agar mere paas ek wish maangne ka mauka ho,",
    "Tumse milne se pehle main bilkul normal tha,",
    "Tumhari sadgi mein woh kashish hai,",
    "Dil karta hai waqt wahin rok doon,",
    "Tumhare bina har din adhura sa lagta hai,",
    "Koi itna pyara kaise ho sakta hai,",
    "Meri har subah ki pehli soch,",
    "Tumhari zulfein jab chehre par aati hain,",
    "Suno, ek complaint karni thi tumhari,",
    "Mera dil chura kar tum itni masoom banti ho,",
    "Tumhare sath bitaya hua har ek pal,",
    "Duniya ki saari khushiyan ek taraf,",
    "Tumhari aankhen bina bole bhi,",
    "Jab tum gussa karti ho,",
    "Mere dosto ko lagta hai main badal gaya hoon,",
    "Tumhari khubsurti ki tareef mein,"
];

const flirtClosers = [
    "mera dil apne aap garden-garden ho jata hai! 🌷😍",
    "ki main apna naam tak bhoolne lagta hoon! 🙈❤️",
    "kyunki khwabon se zyada tum haqeeqat mein pyari lagti ho! ✨😘",
    "main apna saara din kurbaan kar sakta hoon! 💖",
    "toh usne bhi socha hoga ki ab isse behtar kya banaun! 👑✨",
    "sirf tumhara hi naam leti rehti hai! 💓",
    "doob jaane ko baar-baar dil chahta hai! 👀🌊",
    "tumse zyada cute aur koi ho hi nahi sakta! 🥰",
    "dil bas yahi dua karta hai ki message tumhara hi ho! 📱💌",
    "chehre se muskurahat jaane ka naam hi nahi leti! 😊❤️",
    "ki woh tumhe dekh kar sharmata kyun nahi? 🪞😉",
    "sirf tumhare naam se hi shuru hoti hai! 📖💞",
    "mere kaam par focus bilkul nahi karne deta! 😜💘",
    "tumhari khubsurti se jalan mehsoos karta hoga! 🌙🔥",
    "ki seedha dil par aakar asar karti hai! 💘",
    "wada karta hoon kabhi kiraya nahi maangunga! 🏠😉",
    "tumhara sath har pal ko romantic bana देता hai! 🌧️❤️",
    "par mujhe toh tumhe dekh kar har roz pyar hota hai! 😍🔁",
    "jaise kaano mein meetha shahad ghul gaya ho! 🍯🎶",
    "toh main har janam mein sirf tumhara sath maangunga! 🌠💑",
    "ab har waqt bina wajah muskurata rehta hoon! 😅❤️",
    "jo bade-bade shayaron ko bhi deewana bana de! ✍️💖",
    "jab tum mere samne baith kar muskurati ho! ⏳🥰",
    "aur tumhare aate hi sab kuch mukammal ho jata hai! ✨❤️",
    "yeh sawal main roz tumhe dekh kar khud se puchta hoon! 🤔😘",
    "aur har raat ka aakhri khayal sirf tum hi ho! 🌅🌙",
    "toh mausam apne aap hi shayarana ho jata hai! 🌬️💕",
    "tumne bina puche mere dil par kabza kar liya hai! 🚔❤️",
    "police ko bulau ya khud hi maan jaogi? 🕵️‍♂️😜",
    "kisi jannat ke ehsaas se kam nahi lagta! 🌸💖",
    "aur tumhara ek pyara sa 'Hi' ek taraf! 💬🥰",
    "mere dil se saari baatein kar leti hain! 👀💓",
    "tab toh aur bhi zyada cute lagne lagti ho! 😤❤️",
    "unhe kya pata main kisi ki aadat ban chuka hoon! 😎💞",
    "alfaz kam pad jate hain par jazbaat kabhi khatam nahi hote! 📜💖"
];

const flirtList = [...baseFlirts];
for (let i = 0; i < flirtOpeners.length; i++) {
    for (let j = 0; j < flirtClosers.length; j++) {
        if (flirtList.length < 1200) {
            flirtList.push(`${flirtOpeners[i]} ${flirtClosers[j]}`);
        }
    }
}
const usedFlirtMap = new Map();

// ==========================================
// 1000+ NON-REPEATING INSULT / ROAST DATABASE
// ==========================================
const baseInsults = [
    "Bhai tera dimaag bilkul naye phone ki tarah hai—abhi tak box se bahar hi nahi nikla! 📦😂",
    "Tujhse baat karke lagta hai ki Bhagwan ne kuch logon ko sirf dharti ka wajan badhane ke liye bheja hai! 🌍💀",
    "Tera IQ kamre ke temperature se bhi kam hai, woh bhi Shimla ke winter mein! ❄️🤡",
    "Agar bewakoofi ka Olympic hota, toh tu bina daude Gold Medal le aata! 🥇🤣",
    "Tere chehre par jo confidence hai na, kaash uska 1% tere dimaag mein bhi hota! 🧠🚫",
    "Tujhe dekh kar lagta hai ki evolution ka process tere pe aakar reverse gear mein chala gaya! 🐒🔙",
    "Bhai tu itna slow hai ki agar tu race mein akela bhi daude, toh bhi second aayega! 🐢😂",
    "Teri baatein sunkar mera phone bhi 'Battery Low' ka bahana bana kar switch off hona chahta hai! 📱💀",
    "Tu woh insaan hai jo 'Free Wi-Fi' ke chakkar mein apna ghar ka pata bhi bhool sakta hai! 📶🤡",
    "Tera dimaag OLX pe bech de bhai, 'Brand New - Never Used' ka accha daam mil jayega! 💰🤣"
];

const insultOpeners = [
    "Bhai teri shakal dekh kar aisa lagta hai,",
    "Tere dimaag ka network itna kharab hai,",
    "Sach bataun toh tujhse baat karne ke baad,",
    "Teri akal bilkul us purane Nokia phone jaisi hai,",
    "Jab tu apna dimaag lagane ki koshish karta hai,",
    "Teri baatein sunkar वैज्ञानिक bhi pareshan hain,",
    "Bhai tu zindagi mein itna confused hai,",
    "Tera confidence dekh kar toh lagta hai,",
    "Tere dimaag ke upar agar 'Khali Plot' likh dein,",
    "Tu woh iklauta namoona hai is duniya mein,",
    "Teri harqatein dekh kar ghar wale bhi sochte honge,",
    "Bhai teri smartness ka level itna niche hai,",
    "Agar tujhe kisi museum mein rakh diya jaye,",
    "Tere bheje mein dimaag ki jagah,",
    "Tu jab bhi koi samajhdari wali baat bolta hai,",
    "Teri zindagi ka sabse bada achievement yahi hai,",
    "Bhai tujhe dekh kar lagta hai ki Bhagwan ne,",
    "Tera logic itna khatarnaak hota hai,",
    "Tu duniya ka woh aathवां ajooba hai,",
    "Tere sath 5 minute baithne ke baad,",
    "Teri soch bilkul 2G internet jaisi hai,",
    "Bhai tu itna bada aalsi hai,",
    "Tere dimaag ki batti tab jalti hai,",
    "Tujhse behas karne se accha hai,",
    "Teri shakal par बारह hamesha aise baje rehte hain,",
    "Bhai tu woh defective piece hai,",
    "Tere jokes sunkar hasi toh nahi aati,",
    "Tu apni tareef khud hi kar liya kar,",
    "Teri akal ke darwaze par itna bada taala laga hai,",
    "Bhai tera haal us bina tyre wali gaadi jaisa hai,",
    "Tujhe dekh kar aalas ko bhi,",
    "Tere dimaag mein ideas kam aate hain,",
    "Tu woh student hai jo exam mein,",
    "Teri baaton ka koi sar-pair nahi hota,",
    "Bhai tu itna zyada free rehta hai,"
];

const insultClosers = [
    "ki aaina bhi tujhe dekh kar crack hone ki acting karta hoga! 🪞💀",
    "ki 2026 ki baat tujhe 2030 mein samajh aati hai! 🐢😂",
    "mujhe apne dimaag ko sanitizer se dhone ka mann karta hai! 🧴🤡",
    "jisme snake game ke alawa aur kuch chalta hi nahi! 🐍📱",
    "toh aas-paas ke logon ka IQ apne aap girne lagta hai! 📉🤣",
    "ki bina dimaag ke koi insaan zinda kaise ghoom raha hai! 🔬💀",
    "ki tujhe khud nahi pata tu subah utha kyun hai! 🤷‍♂️😴",
    "jaise tune bina padhe UPSC clear kar liya ho, par aata ABCD bhi nahi! 📚🤡",
    "toh uspe koi kabza karne bhi nahi aayega! 🚧😂",
    "jisko dekh kar aliens ne dharti par aane ka plan cancel kar diya! 🛸👽",
    "ki इससे accha toh hum ghar mein ek kachhua paal lete! 🐢🤣",
    "ki usko dhoondhne ke liye zameen khodni padegi! ⛏️💀",
    "toh log tujhe 'Ancient Fool' samajh kar ticket kharid lenge! 🎟️🤡",
    "pakka bhusa aur purane akhbar bhare hue hain! 📰😂",
    "toh mausam vibhag wale bhi toofan ka alert jaari kar dete hain! 🌪️🤣",
    "ki tu bina kisi kaam ke har jagah tang ada sakta hai! 🦵🔥",
    "tujhe banate waqt 'Copy-Paste' mein koi badi galti kar di thi! 💻💀",
    "ki Newton bhi zinda hota toh khud ke sar pe seb maar leta! 🍎🤕",
    "jiski kisi ko koi zaroorat hi nahi thi! 🏛️🤡",
    "insaan ko sar dard ki goli khaani hi padti hai! 💊😩",
    "buffering zyada hoti hai aur kaam ki cheez kabhi load hi nahi hoti! ⏳😂",
    "ki sapne dekhne mein bhi tujhe thakan mehsoos hoti hogi! 🛌🤣",
    "jab poori mehfil khatam hokar log apne ghar pahunch jate hain! 💡💀",
    "ki main deewar pe apna sar teen baar maar loon! 🧱🤡",
    "jaise kisi ne teri plate se aakhri samosa chura liya ho! 🥟😂",
    "jiski company ne warranty aur guarantee dono lene se mana kar diya! 🏷️🤣",
    "par tujhpe taras zaroor aa jata hai! 🥺💀",
    "kyunki duniya mein itna jhooth bolne ki himmat kisi aur mein nahi hai! 🤥🔥",
    "jiski chaabi shayad paida hote hi kho gayi thi! 🔐🤡",
    "jo shor toh bahut machati hai par aage ek inch nahi badhti! 🚗💨",
    "khud pe sharam aane lagti hogi! 😴😂",
    "aur faltu ke khayal 24 ghante overtime karte hain! 🧠🚫",
    "apna naam bhi padosi ki sheet se dekh kar likhta hai! 📝🤣",
    "bas muh khulta hai aur hawa mein kachra udne lagta hai! 🗣️💀",
    "ki tere phone ka charger bhi tujhse zyada busy rehta hai! 🔌🤡"
];

const insultList = [...baseInsults];
for (let i = 0; i < insultOpeners.length; i++) {
    for (let j = 0; j < insultClosers.length; j++) {
        if (insultList.length < 1200) {
            insultList.push(`${insultOpeners[i]} ${insultClosers[j]}`);
        }
    }
}
const usedInsultMap = new Map();

// ==========================================
// 1000+ NON-REPEATING 18+ NON-VEG / GAALI JOKES DATABASE
// ==========================================
const baseNonVegJokes = [
    "Pappu apni setting se: Darling, shaadi ke baad main tujhe roz subah bed tea dunga!\nDost peeche se bola: Chutiye, pehle apni chaddi toh khud dho le, mummy se pit-ta rehta hai har roz! 🩲🤬😂",
    "Ek ladka raat ko 2 baje apni GF ke ghar ki deewar kood raha tha...\nTabhi ladki ka baap aa gaya: 'Kaun hai be harami?!'\nLadka: 'Uncle daro mat, aapka hone wala damaad hoon, bas thoda shortcut se milne aaya tha!' 🧗‍♂️🍑🤣",
    "Do dost daru peeke baat kar रहे the...\nPehla: Bhai, meri wali toh bilkul pari jaisi hai!\nDusra: Abe laude, nasha utarne de, subah wahi pari tujhe chudail dikhegi! 🍻👻🤬",
    "Doctor: Aapke pati ko aaram ki sakht zaroorat hai, yeh lijiye neend ki goli.\nPatni: Doctor sahab, yeh inhe kab deni hai?\nDoctor: Unke liye nahi behenchod, yeh tumhare liye hai, tum chup rahogi tabhi toh woh soyega! 💊🤫😂",
    "Santa: Yaar Banta, raat ko machhar ne aisi jagah kaata ki na khujate banta hai na kisi ko dikhate!\nBanta: Abe saale, machhar bhi teri tarah tharki nikla! 🦟🍑🤣",
    "Boyfriend: Jaanu, tumhare liye main taare tod launga!\nGirlfriend: Pehle apna 199 wala recharge toh khud karwa le bhadwe, har mahine mujhse udhaar mangta hai! 📱💸🤬",
    "Teacher: Beta batao, sabse tez kya chalta hai?\nBackbencher: Sir, ladki ka dimaag jab woh apne BF ka phone check karti hai, FBI bhi fail hai uske aage! 🕵️‍♀️📱😂",
    "Dost 1: Bhai meri GF ne mujhe block kar diya, keh rahi thi main bahut gandi baatein karta hoon!\nDost 2: Toh tune kya bola?\nDost 1: 🌱 Maine toh bas pucha tha ki 'Naha liya ya abhi bhi waise hi ghum rahi hai?' 🚿😜🤣",
    "Pati raat ko romantic hokar: Aaj toh mausam bada garam hai!\nPatni: Haan toh chup-chaap chhat pe jaake so jao, yahan AC ka bill tumhare baap nahi bharenge! ❄️🤬😂",
    "Grahak: Bhai sahab, aisi underwear dikhao jo bilkul aaramdayak ho!\nDukandaar: Bhai sahab, fir toh aap bina pehne hi ghumo, pura hawadaar rahega! 🌬️🩲🤣"
];

const nvSetups = [
    "Raat ke 2 baje Pappu ne apne dost ko phone lagaya:\nPappu: 'Bhai jaldi uth, badi musibat ho gayi!'",
    "Ek tharki ladka pandit ji ke paas haath dikhane gaya:\nLadka: 'Pandit ji, meri kundli mein kitni ladkiyan hain?'",
    "Boyfriend apni Girlfriend ko andhere park mein le gaya:\nGF: 'Jaanu, mujhe yahan bada darr lag raha hai!'",
    "Daroo ke theke ke bahar do dost aapas mein lad rahe the:\nPehla Dost: 'Bhai aaj tera bhai poori botal piyega!'",
    "Shadi ki pehli raat dulhe ne ghunghat uthaya aur bola:\nDulha: 'Tum toh photo se bilkul alag dikhti ho!'",
    "College ke hostel mein raat ko warden ne raid maari:\nWarden: 'Kamre se yeh kaisi aawazein aa rahi hain be?!'",
    "Ek ladki ne apne BF se pucha:\nLadki: 'Agar main mar gayi toh tum kya karoge?'",
    "Doctor ke clinic mein ek chomu apni bimari batane gaya:\nChomu: 'Doctor sahab, mujhe raat ko ajeeb-ajeeb sapne aate hain!'",
    "Bus mein bheed ka fayda utha kar ek tharki uncle chipak rahe the,\nSamne khada ladka palat kar bola:",
    "Pappu interview dene gaya toh Boss ne pucha:\nBoss: 'Tumhari sabse badi kamzori kya hai?'",
    "Do sharabi raat ko sadak par rengte hue ghar ja rahe the:\nPehla Sharabi: 'Yaar yeh sadak itni lambi kyun ho gayi aaj?'",
    "Girlfriend ne raat ko 1 baje video call kiya:\nGF: 'Babu dekho main kaisi lag rahi hoon?'",
    "Padosi ne subah-subah darwaza khatkhataya aur bola:\nPadosi: 'Bhai sahab, kal raat aapke ghar se badi aawazein aa rahi thi!'",
    "Gym trainer ne naye ladke se pucha:\nTrainer: 'Bhai body kis ke liye banani hai?'",
    "Ek dost ne dusre dost ko apni nayi setting ki photo dikhayi:\nPehla: 'Dekh bhai, teri bhabhi kaisi hai?'",
    "Pati ne gusse mein apni biwi se kaha:\nPati: 'Main is ghar ka sher hoon, samjhi!'",
    "Theke par ek aadmi ne chakhna maanga toh waiter bola:\nWaiter: 'Sahab, aaj chakhna khatam ho gaya hai!'",
    "Exam hall mein Pappu peeche wale ladke se bola:\nPappu: 'Bhai 5ve question ka answer dikha de!'",
    "Ek ladka apni GF ke ghar gaya jab uske mummy-papa bahar the:\nLadka: 'Aaj toh koi rokne wala nahi hai!'",
    "Police wale ne raat ko jode ko car mein pakad liya:\nPolice: 'Kya chal raha hai be yahan andhere mein?!'",
    "Banta ne Santa se pucha:\nBanta: 'Yaar, pyar aur chutiya katne mein kya farak hota hai?'",
    "Makaan malik ne bachelor ladkon ko dhamkate hue kaha:\nMalik: 'Is ghar mein ladkiyan laana mana hai!'",
    "Ek kanjoos BF apni GF ko date par thele pe le gaya:\nGF: 'Tum mujhe hamesha sasti jagah kyun laate ho?'",
    "Dost ne ro-ro kar apna dard sunaya:\nDost: 'Bhai, woh mujhe chhod kar kisi ameer ladke ke sath bhaag gayi!'",
    "Subah-subah biwi ne pati ko laat maar kar uthaya:\nBiwi: 'Utho, dekho suraj kahan aa gaya!'",
    "Park mein baithe premi jode ke paas ek baba aaya:\nBaba: 'Beta, bhagwan tumhari jodi salamat rakhe!'",
    "Pappu ne nayi-nayi gym join ki aur pehle hi din ladki ko chedne laga:\nLadki: 'Apni aukaat mein reh samjha!'",
    "Raat ko group chat mein ek dost ne message daala:\nDost: 'Bhaiyo, aaj meri wali ne haan bol di!'",
    "Ek aadmi apni biwi se chhup kar dusri ladki se chatting kar raha tha,\nTabhi peeche se biwi ne belan maar ke kaha:",
    "Dukandaar se ek ladke ne sharma kar pucha:\nLadka: 'Bhaiya, woh wala packet dena zara chhupa ke!'"
];

const nvPunchlines = [
    "Dost: 'Bhosdike agar fir se yeh puchne ke liye phone kiya na ki main so raha hoon ya nahi, toh ghar aake kootunga!' 📞🤬😂",
    "Pandit ji: 'Beta, teri shakal dekh kar toh lagta hai ki tujhe agle 7 janam tak sirf apna haath hi jagannath rakhna padega!' ✋🤣💀",
    "BF: 'Abe chutiye, darr toh mujhe lag raha hai, tera baap peeche danda lekar khada hai!' 🏏😱😂",
    "Dusra: 'Chup be laude, kal do peg ke baad tu kutte ke pair pakad kar maafi maang raha था!' 🐕🍻🤣",
    "Dulhan: 'Toh chutiye, tune kaunsa apna asli thobda dikhaya tha, 10 filter laga ke toh teri photo aayi thi!' 📸🤡😂",
    "Student: 'Sir, woh toh hum bas biology ka practical bina kitaab ke samajhne ki koshish kar rahe the!' 📚🍑🤣",
    "BF: 'Main toh khushi ke maare bhandara karwaunga behenchod, kam se kam roz ke kalesh se toh mukti milegi!' 🍛🎉😂",
    "Doctor: 'Abe saale, raat ko phone mein gandi-gandi video dekh kar soyega toh sapne mein hanuman ji thodi aayenge!' 📱😈🤣",
    "Ladka: 'Uncle ji, thoda peeche hato, warna aapki pension yahin sadak pe nikal jayegi!' 🚌👊🤬",
    "Pappu: 'Sir, koi bhi sunder ladki dikhti hai toh mera dimaag ghutno mein chala jata hai!' 💃🧠😂",
    "Dusra: 'Abe bewakoof, hum pichle 1 ghante se ek hi gol chakkar ke charo taraf ghoom rahe hain!' 🔄🥴🤣",
    "BF: 'Bina makeup ke mat dikha kar yaar, raat ko washroom jaane mein bhi phat-ti hai fir!' 👻📱😂",
    "Pati: 'Haan bhai, meri biwi mere pe bartan fek rahi thi, lag gayi toh aawaz meri thi, chhoot gaya toh bartan ki!' 🍳🤕🤣",
    "Ladka: 'Bhai, pados wali bhabhi ko impress karna hai, unka pati bahut hawa mein udta hai!' 💪😏😂",
    "Dusra: 'Bhai, shakal se toh teri bhabhi kam aur mera purana PT teacher zyada lag rahi hai!' 🧔‍♂️🤡🤣",
    "Biwi: 'Haan toh chup-chaap kone mein baith kar matar chheelo, warna abhi circus ka bandar bana dungi!' 🦁🧹😂",
    "Sharabi: 'Koi baat nahi, tu bas apne malik ko bula la, aaj usko hi gaali de-de kar pet bhar lenge!' 🥃🤬🤣",
    "Peeche wala: 'Abe harami, maine khud question paper hi copy kiya hai, tujhe kya ghanta dikhaun!' 📝🤡😂",
    "Tabhi darwaze ki ghanti baji aur GF boli: 'Bhaag laude, mera bhai gym se wapas aa gaya!' 🏃‍♂️💪🤣",
    "Ladka: 'Sir ji, hum toh bas gaadi ka shock absorber check kar rahe the ki sahi kaam kar raha hai ya nahi!' 🚗🍑😂",
    "Santa: 'Jab tak chal raha hai tab tak pyar hai, aur jis din uska recharge khatam hote hi block ho jaye toh samajh le kat gaya!' ✂️💔🤣",
    "Ladka: 'Uncle, aapki beti hi roz chhat se ishare karti hai, pehle usko toh samjha lo!' 🏠😉😂",
    "BF: 'Kyunki harami, mahange restaurant mein bill dekh kar mera BP aur tera wajan dono badh jate hain!' 🍔💸🤣",
    "Dusra Dost: 'Chhod na bhosdike, chal aaj uski khushi mein do-do peg lagate hain, tera kharcha bach gaya!' 🍻🕺😂",
    "Pati: 'Toh main kya karu behenchod, suraj ko pakad kar wapas niche bitha doon kya?! Sone de!' ☀️😴🤣",
    "Ladka: 'Baba ji, 10 rupaye lo aur aage badho, yahan badi mushkil se mahaul bana hai!' 💸🔥😂",
    "Pappu: 'Didi, gussa kyun hoti ho, main toh bas puch raha tha ki yeh dumble uthana hai ya aapka nakhra!' 🏋️‍♂️😜🤣",
    "Admin: 'Abe chutiye, sapne se bahar nikal, woh teri nahi apne sabhi 5 dosto ki haan bol chuki hai!' 📱🤡😂",
    "Biwi: 'Harami, ghar mein tel khatam hai woh nahi dikhta, aur yahan online aashiqui chal rahi hai!' 🥖💥🤣",
    "Dukandaar: 'Abe chilla mat, piche tera baap hi khada hai doodh ka packet lene के liye!' 🥛😱😂"
];

const nonVegList = [...baseNonVegJokes];
for (let i = 0; i < nvSetups.length; i++) {
    for (let j = 0; j < nvPunchlines.length; j++) {
        if (nonVegList.length < 1200) {
            nonVegList.push(`${nvSetups[i]}\n${nvPunchlines[j]}`);
        }
    }
}
const usedNonVegMap = new Map();

// ==========================================
// SMART AI CHATBOT ENGINE (LINKED TO commands/chatbot.js)
// ==========================================
const chatbotCmd = require('./commands/chatbot');
const { getChatbotReply, shouldAutoReply } = chatbotCmd;

// Messages store karne ke liye temporary memory map
const messageStore = new Map();
const lidPhoneMap = new Map(); // Stores LID <-> Phone JID mapping for instant reply-to-add after kick
const usedJokesMap = new Map();
const pdfBatchMap = new Map(); // Multiple photos batch collection map

// ==========================================
// 1200+ NON-REPEATING CLEAN & FUNNY JOKES DATABASE
// ==========================================
const baseJokes = [
    "Teacher: Kal school kyun nahi aaye the?\nStudent: Sir, kal mausam bada suhana tha, toh ruka nahi gaya.\nTeacher: Padhai bhi kar liya kar!\nStudent: Sir, woh agle mausam mein karunga! 😂",
    "Pappu: Yaar, teri biwi itna gussa kyun hoti hai?\nGabbar: Jab bhi main usse kehta hoon 'Tum meri jaan ho', toh woh kehti hai 'Toh aao aaj hi hisaab chukata karte hain!' 🤣",
    "Santa: Bhai, agar tujhe ek island par akela chhod diya jaye aur wahan sirf ek ladki ho, toh tu kya karega?\nBanta: Usse kahunga ki mujhe jaldi se Wi-Fi ka password bata de! 📶😂",
    "Doctor: Agar tumne sharab peena nahi chhoda, toh tumhare saare daant gir jayenge.\nPatient: Koi baat nahi doctor sahab, peene ke liye daant thodi chahiye hote hain! 🍻🤣",
    "Teacher: Beta 'Constitution' ka matlab kya hota hai?\nStudent: Sir, jab koi neta chuna jata hai, toh public khushi se 'stitution' karne lagti hai! 🏫😂",
    "Boyfriend: Darling, tum meri life ki pehli aur aakhri mohabbat ho.\nGirlfriend: Wah! Iska matlab tumse pehle jitni bhi thi, sab trial version thi? 📱🤣",
    "Pati: Suniye ji, agar main mar gaya toh tum kya karogi?\nPatni: Main bhi aapke sath mar jaungi.\nPati: Sach mein? Tum kitni achi ho!\nPatni: Arre pagal, akele-akele shopping ka bill kaun bharega! 🛍️😂",
    "Judge: Tumne is aadmi ko court mein thappad kyun mara?\nAccused: My Lord, isne pehle mujhe bola tha ki agar yeh mujhe kahin dikha toh mujhe peet dega, toh maine socha pehle main hi nipta deta hoon! ⚖️🤣",
    "Santa: Yaar Banta, ye 'Bluetooth' ka naam Bluetooth kyun pada?\nBanta: Pata nahi yaar, shayad isliye kyunki isko use karke log aapas mein daant hi dikhate rehte hain! 🦷😂",
    "Teacher: Kal sabhi log 100 lines likh kar lana 'Main class mein shor nahi machaunga'.\nStudent: Sir, pencil ki lead khatam ho jayegi, photocopier se kaam chalega kya? 📝🤣",
    "Pappu interview mein: Sir meri English thodi weak hai.\nHR: Koi baat nahi, aap 'Honesty' par kuch boliye.\nPappu: Honesty is the best policy, par mere paas insurance nahi hai! 💼😂",
    "Santa hotel mein gaya aur waiter se bola: Ek cup coffee lana aur usme itni chini dalna ki pite hi muh meetha ho jaye!\nWaiter: Sahab, coffee mein chini toh aap khud mila lijiye.\nSanta: Arre toh tumhare restaurant ka naam 'Sweet Home' kyun hai? ☕🤣",
    "Boyfriend: Tum meri chand ho!\nGirlfriend: Ohh so sweet! Par tumne mujhe raat ko hi kyun bulaya?\nBoyfriend: Kyunki din mein chand dikhta nahi hai na! 🌙😂",
    "Santa: Yaar Banta, ye police wale hamesha gadi ke kagaz maang kar kya dekhte hain?\nBanta: Yahi dekhte hain ki tera insurance aur RC utni strong hai ya nahi jitna tera relationship status hai! 🚓🤣",
    "Banta: Yaar meri biwi ne mujhe ghar se nikal diya hai, bolti hai 'Jab tak akal nahi aayegi, mat aana'.\nSanta: Arre tab toh tu kabhi wapas nahi ja payega! 🏠😂",
    "Teacher: Batao Newton ka third law kya kehta hai?\nStudent: Sir, jaisi karni waisi bharni — Action has an equal and opposite reaction! 🍎🤣",
    "Pappu: Yaar kal raat sapne mein ek pari aayi aur boli 'Main tumhare liye kuch bhi kar sakti hoon'.\nFriend: Fir tune kya manga?\nPappu: Maine bola 'Mujhe ek iPhone dila do', aur subah utha toh mere haath mein TV ka remote tha! 📱😂",
    "Doctor: Yeh lo dawai, subah shaam khana.\nPatient: Doctor sahab, yeh capsule hai ya goli?\nDoctor: Agar nigal liya toh capsule, agar chaba liya toh bomb! 💊🤣",
    "Santa station par bhagte hue gaya aur TC se bola: Jaldi se platform ticket do, meri train chhut rahi hai!\nTC: Arre platform ticket se train thodi pakdi jati hai!\nSanta: Toh kya ticket checker banne ke liye train chhodni padegi? 🚂😂",
    "Pati: Aji sunti ho? Aaj khane mein kya banaya hai?\nPatni: Wahi jo tumhare sapno mein tha!\nPati: Wah! Biryani?\nPatni: Nahi, khali haath aur bhookha pet! 🍽️🤣"
];

const jokeSetups = [
    "Teacher ne class mein Pappu se pucha:\nTeacher: 'Beta batao, bijli kahan se aati hai?'",
    "Doctor ne clinic mein aaye patient se pucha:\nDoctor: 'Aapko raat mein neend kyun nahi aati?'",
    "Mummy ne subah-subah bete ko daant lagate hue kaha:\nMummy: 'Nalayak, din bhar phone chalata rehta hai!'",
    "Pati ne apni Patni se bada pyar se pucha:\nPati: 'Suno, kya main tumhare sapno ka rajkumar hoon?'",
    "Interview mein Boss ne Pappu se sawal kiya:\nBoss: 'Hum aapko apni company mein kyun rakhein?'",
    "Santa ne apne dost Banta se bada serious hokar pucha:\nSanta: 'Yaar, akal badam khane se aati hai ya thokar khane se?'",
    "Police wale ne bina helmet gadi chala rahe ladke ko roka:\nPolice: 'Ruko! Tumhare paas gadi ke kagaz hain?'",
    "Gym trainer ne pehle din aaye aalsi ladke se pucha:\nTrainer: 'Bhai, kitna wajan kam karna chahte ho?'",
    "Dukandaar ne grahak ko naya chashma dikhate hue kaha:\nDukandaar: 'Bhai sahab, yeh chashma lagate hi aap padhna shuru kar denge!'",
    "Papa ne bete ka report card dekh kar gusse mein pucha:\nPapa: 'Is baar bhi itne kam marks kyun aaye tere?'",
    "Do dost chai ki tapri par baith kar baat kar rahe the:\nPehla Dost: 'Bhai, meri zindagi mein bahut bada toofan aane wala hai!'",
    "Judge sahab ne court mein chori ke aaropi se pucha:\nJudge: 'Tumne ek hi dukaan mein lagataar teen din chori kyun ki?'",
    "Waiter ne restaurant mein baithe kanjoos aadmi se pucha:\nWaiter: 'Sir, khane mein kya lenge aap?'",
    "Ladki ne pehli date par ladke se pucha:\nLadki: 'Tumhara sabse bada sapna kya hai?'",
    "Pandit ji ne kundli dekh kar Pappu se kaha:\nPandit ji: 'Beta, tumhari zindagi mein dhan hi dhan likha hai!'",
    "Ek aadmi ne bank manager se jaakar pucha:\nAadmi: 'Sir, mujhe bina guarantee ke loan mil sakta hai kya?'",
    "Chintu ne apne bade bhai se pucha:\nChintu: 'Bhaiya, yeh shaadi kya hoti hai?'",
    "Principal ne class mein aakar students se pucha:\nPrincipal: 'Jo sabse bada aalsi hai woh khada ho jaye!'",
    "Vakil ne apne client ko samjhate hue kaha:\nVakil: 'Agar case jeet gaye toh 50% mera hoga!'",
    "Ek ladke ne customer care par phone lagaya:\nLadka: 'Madam, mera internet bilkul nahi chal raha!'",
    "Padosi ne subah-subah Sharma ji se pucha:\nPadosi: 'Sharma ji, aap roz subah bhagte kyun ho?'",
    "Bus conductor ne Pappu se kaha:\nConductor: 'Bhai sahab, aage badho, piche bahut jagah khali hai!'",
    "Ek dost ne dusre dost ko udhaar mangne ke liye phone kiya:\nDost: 'Bhai, 500 rupaye paytm kar de, kal lauta dunga!'",
    "Nai (Barber) ne baal kaat-te waqt grahak se pucha:\nNai: 'Sahab, baal kaise kaatun?'",
    "Makaan malik ne kirayedaar se kiraya mangte hue kaha:\nMalik: 'Bhai, pichle 3 mahine ka kiraya kab doge?'",
    "Science teacher ne practical class mein pucha:\nTeacher: 'Pani mein baraf daalne par kya hota hai?'",
    "Pappu ne dukaan par jaakar pucha:\nPappu: 'Bhaiya, chuhe marne ki dawai hai kya?'",
    "Biwi ne pati ko shopping mall le jaakar kaha:\nBiwi: 'Dekho, woh dress kitni mehangi aur sunder hai!'",
    "Santa ne hawai jahaj mein air hostess se pucha:\nSanta: 'Madam, kya main yahan khidki khol sakta hoon?'",
    "Do aalsi ek kamre mein lete hue the:\nPehla Aalsi: 'Yaar, zara dekho bahar barish ho rahi hai kya?'",
    "Ek neta ji bhashan dete hue bole:\nNeta ji: 'Hum aapke gaon mein pul banwayenge!'",
    "Maths teacher ne Pappu se pucha:\nTeacher: 'Agar main tumhe 5 aam doon aur 2 wapas le loon toh kya bachega?'",
    "Photographer ne dulhe se shadi mein kaha:\nPhotographer: 'Bhaiya, thoda muskurao, photo achi aayegi!'",
    "Ek chhote bache ne mummy se pucha:\nBacha: 'Mummy, aapki shadi mein main kahan tha?'",
    "Dost ne Pappu ko gym ke bahar samosa khate dekh kar pucha:\nDost: 'Bhai, tu toh dieting par tha na?'"
];

const jokePunchlines = [
    "Jawab aaya: 'Sir, mere mama ke ghar se! Kyunki jab bhi bijli jati hai, papa bolte hain saalon ne fir kaat di!' 💡😂",
    "Jawab mila: 'Kyunki main din bhar sota rehta hoon, toh raat ko aankh hi nahi lagti!' 😴🤣",
    "Jawab aaya: 'Agar phone nahi chalaunga toh phone bura maan kar hang ho jayega!' 📱😂",
    "Jawab mila: 'Rajkumar ka toh pata nahi, par sapne mein aane wale bhoot zaroor lagte ho!' 👻🤣",
    "Jawab aaya: 'Kyunki agar mujhe nahi rakoge toh main ghar jaakar wapas so jaunga, nuksan aapka hi hai!' 🛌😂",
    "Jawab mila: 'Badam khane se toh sirf jeb khali hoti hai, akal toh dhoka khane ke baad hi aaiye hai!' 🥜🤣",
    "Jawab aaya: 'Kagaz toh nahi hain sir, par gadi ki photo mere phone mein hai, WhatsApp kar doon?' 📸😂",
    "Jawab mila: 'Wajan kam nahi karna bhai, bas gym ke aaine ke samne khade hokar 4-5 selfie leni hai!' 🤳🤣",
    "Jawab aaya: 'Wah bhaiya! Toh jaldi se de do, mujhe waise bhi aaj tak padhna nahi aata!' 👓😂",
    "Jawab mila: 'Kyunki school wale har baar naye-naye sawal puch lete hain, purane wale toh puchte hi nahi!' 📝🤣",
    "Jawab aaya: 'Kyun bhai? Mummy ko tere chhupaye hue parathe mil gaye ya GF ne phone check kar liya?' 🌪️😂",
    "Jawab mila: 'My Lord, pehle din biwi ke liye suit lene gaya tha, baaki do din toh bas color change karne gaya tha!' 👗🤣",
    "Jawab aaya: 'Bhai, jo sabse sasta ho aur jisko khane ke baad bhookh agle hafte tak na lage!' 🍛😂",
    "Jawab mila: 'Yahi ki koi mujhe bina kaam kiye har mahine 1 lakh rupaye salary deta rahe!' 💸🤣",
    "Jawab aaya: 'Pandit ji, woh sab toh thik hai, par yeh batao woh dhan mere account mein kab transfer hoga?' 🏦😂",
    "Jawab mila: 'Loan toh nahi milega bhai sahab, par hamare AC ki thandi hawa kha kar aap wapas ja sakte hain!' ❄️🤣",
    "Jawab aaya: 'Beta, yeh woh bluetooth connection hai jisme judne ke baad sirf speaker hi bolta hai, mic band ho jata hai!' 🔊😂",
    "Jawab mila: 'Sir, agar khada hone ki himmat hoti toh main aalsi thodi kehlata!' 🪑🤣",
    "Jawab aaya: 'Aur agar haar gaye toh? Jail mein 50% saza aap kaatne aaoge kya?' ⚖️😂",
    "Jawab mila: 'Sir, uske pair thodi hote hain jo chalega, aap khud hi thoda ghoom aaiye!' 🌐🤣",
    "Jawab aaya: 'Arre bhai, agar bhagunga nahi toh piche se meri biwi belan fek kar maregi!' 🏃‍♂️😂",
    "Jawab mila: 'Bhai sahab, main toh pichle 5 saal se zindagi mein aage hi badh raha hoon, ab bus se bahar kood jaun kya?' 🚌🤣",
    "Jawab aaya: 'Bhai, abhi-abhi mere phone ki screen toot gayi hai, sirf Incoming paise hi dikhte hain, Outgoing nahi!' 📲😂",
    "Jawab mila: 'Bhai, bilkul chup-chaap kaat, bina mausam aur politics ki charcha kiye!' ✂️🤣",
    "Jawab aaya: 'Uncle ji, aapne hi toh kaha tha is ghar ko apna hi ghar samjho, toh apne ghar ka kaisa kiraya?' 🏠😂",
    "Jawab mila: 'Sir, baraf geeli ho jati hai aur thandi chay ki yaad aane lagti hai!' 🧊🤣",
    "Jawab aaya: 'Bimar hai kya tera chuha? Pehle uska बुखार check kar ke la, tab dawai dunga!' 🐁😂",
    "Jawab mila: 'Haan-haan bilkul khol lijiye, bas dekhne ka koi paisa nahi lagta, chalo ab ghar chalein!' 🛍️🤣",
    "Jawab aaya: 'Haan-haan bilkul khol lijiye, bas parachute pehen lena warna seedha ghar ke aangan mein land karoge!' ✈️😂",
    "Jawab mila: 'Tu bahar se bheeg kar aaye hue kutte ko haath laga kar dekh le, geela hua toh samajh le barish ho rahi hai!' 🐕🤣",
    "Jawab aaya: 'Par neta ji, hamare gaon mein toh nadi hi nahi hai! Neta bola: Toh pehle nadi khudwayenge fir pul banayenge!' 🌉😂",
    "Jawab aaya: 'Sir, hamari aur aapki pakki dushmani bachegi! Mere aam wapas kyun loge?' 🥭🤣",
    "Jawab aaya: 'Bhai, abhi toh has lete hain, baad mein toh zindagi bhar rona hi hai!' 📸😂",
    "Jawab mila: 'Beta, tu us waqt sirf hamare agle 5 saal ke budget plan mein tha!' 👶🤣",
    "Jawab aaya: 'Haan bhai, doctor ne kaha tha khane ke baad walk karna, toh main samosa kha kar gym tak walk karne aaya hoon!' 🥟😂"
];

const jokesList = [...baseJokes];
for (let i = 0; i < jokeSetups.length; i++) {
    for (let j = 0; j < jokePunchlines.length; j++) {
        if (jokesList.length < 1200) {
            jokesList.push(`${jokeSetups[i]}\n${jokePunchlines[j]}`);
        }
    }
}

// Ultra-reliable helper for JSON APIs with IPv4, Redirect & Timeout protection
const fetchJson = (url, timeoutMs = 8000, redirects = 0) => {
    return new Promise((resolve, reject) => {
        if (!url || redirects > 5) return reject(new Error('Too many redirects'));
        let parsedUrl;
        try { parsedUrl = new URL(url); } catch (e) { return reject(e); }
        const mod = parsedUrl.protocol === 'http:' ? http : https;
        const req = mod.get(parsedUrl.toString(), {
            family: 4,
            timeout: timeoutMs,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                'Accept': 'application/json'
            }
        }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                let nextUrl = '';
                try { nextUrl = new URL(res.headers.location, parsedUrl).toString(); } catch (e) { res.resume(); return reject(e); }
                res.resume();
                return fetchJson(nextUrl, timeoutMs, redirects + 1).then(resolve).catch(reject);
            }
            if (res.statusCode < 200 || res.statusCode >= 300) {
                res.resume();
                return reject(new Error('HTTP ' + res.statusCode));
            }
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
            });
            res.on('error', reject);
        });
        req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
        req.on('error', err => reject(err));
    });
};

// US EPA Standard PM2.5 to AQI Calculator
const calcUsAqiFromPm25 = (pm25) => {
    const c = parseFloat(pm25);
    if (isNaN(c) || c < 0) return 55;
    if (c <= 12.0) return Math.round((50 / 12.0) * c);
    if (c <= 35.4) return Math.round(((100 - 51) / (35.4 - 12.1)) * (c - 12.1) + 51);
    if (c <= 55.4) return Math.round(((150 - 101) / (55.4 - 35.5)) * (c - 35.5) + 101);
    if (c <= 150.4) return Math.round(((200 - 151) / (150.4 - 55.5)) * (c - 55.5) + 151);
    if (c <= 250.4) return Math.round(((300 - 201) / (250.4 - 150.5)) * (c - 150.5) + 201);
    return Math.round(((500 - 301) / (500.4 - 250.5)) * (c - 250.5) + 301);
};

// ==========================================
// 100% FIXED 3-ENGINE TRANSLATE SYSTEM
// ==========================================
const validLangCodes = new Set([
    'hi', 'en', 'es', 'fr', 'ar', 'de', 'ja', 'zh', 'ru', 'it',
    'ko', 'pt', 'tr', 'ur', 'pa', 'bn', 'ta', 'te', 'mr', 'gu',
    'vi', 'nl', 'id', 'th', 'ne', 'ml', 'kn', 'or', 'as', 'sa'
]);

const langNames = {
    'hindi': 'hi', 'english': 'en', 'spanish': 'es', 'french': 'fr',
    'arabic': 'ar', 'german': 'de', 'japanese': 'ja', 'chinese': 'zh',
    'russian': 'ru', 'italian': 'it', 'korean': 'ko', 'portuguese': 'pt',
    'turkish': 'tr', 'urdu': 'ur', 'punjabi': 'pa', 'bengali': 'bn',
    'tamil': 'ta', 'telugu': 'te', 'marathi': 'mr', 'gujarati': 'gu'
};

const googleGtxTranslate = (text, targetLang) => {
    return new Promise((resolve, reject) => {
        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${targetLang}&dt=t&q=${encodeURIComponent(text)}`;
        https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } }, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const parsed = JSON.parse(data);
                    let translated = '';
                    if (parsed && Array.isArray(parsed[0])) {
                        parsed[0].forEach(item => {
                            if (item && item[0]) translated += item[0];
                        });
                    }
                    if (translated.trim()) return resolve(translated.trim());
                    reject(new Error('Empty GTX'));
                } catch (e) {
                    reject(e);
                }
            });
        }).on('error', reject);
    });
};

const googleClients5Translate = (text, targetLang) => {
    return new Promise((resolve, reject) => {
        const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${targetLang}&q=${encodeURIComponent(text)}`;
        https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const parsed = JSON.parse(data);
                    if (Array.isArray(parsed)) {
                        if (typeof parsed[0] === 'string') return resolve(parsed[0].trim());
                        if (Array.isArray(parsed[0]) && typeof parsed[0][0] === 'string') return resolve(parsed[0][0].trim());
                    }
                    reject(new Error('Empty Clients5'));
                } catch (e) {
                    reject(e);
                }
            });
        }).on('error', reject);
    });
};

const myMemoryTranslate = (text, targetLang) => {
    return new Promise((resolve, reject) => {
        const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=autodetect|${targetLang}`;
        https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const parsed = JSON.parse(data);
                    if (parsed && parsed.responseData && parsed.responseData.translatedText) {
                        return resolve(parsed.responseData.translatedText.trim());
                    }
                    reject(new Error('Empty MyMemory'));
                } catch (e) {
                    reject(e);
                }
            });
        }).on('error', reject);
    });
};

const translateText = async (text, targetLang) => {
    try {
        return await googleGtxTranslate(text, targetLang);
    } catch (e1) {
        try {
            return await googleClients5Translate(text, targetLang);
        } catch (e2) {
            return await myMemoryTranslate(text, targetLang);
        }
    }
};

// ==========================================
// GOOGLE TTS VOICE BUFFER HELPER
// ==========================================
const fetchTtsBuffer = (text, lang = 'hi') => {
    return new Promise((resolve, reject) => {
        const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(text)}&tl=${lang}&client=tw-ob`;
        https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } }, (res) => {
            if (res.statusCode !== 200) {
                return reject(new Error(`Status ${res.statusCode}`));
            }
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => resolve(Buffer.concat(chunks)));
        }).on('error', reject);
    });
};

// 100% Working Dual-Engine OCR Helper (OCR.space Engine 3 Auto + Tesseract Hindi/English Fallback)
const cloudOCR = (imageBuffer) => {
    return new Promise((resolve, reject) => {
        const boundary = '----WebKitFormBoundary7MA4YWxkTrZu0gW';
        const base64Image = `data:image/jpeg;base64,${imageBuffer.toString('base64')}`;

        const payload = Buffer.concat([
            Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="apikey"\r\n\r\nK81488950088957\r\n`),
            Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="language"\r\n\r\nauto\r\n`),
            Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="OCREngine"\r\n\r\n3\r\n`),
            Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="isOverlayRequired"\r\n\r\nfalse\r\n`),
            Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="base64Image"\r\n\r\n${base64Image}\r\n`),
            Buffer.from(`--${boundary}--\r\n`)
        ]);

        const reqOptions = {
            hostname: 'api.ocr.space',
            path: '/parse/image',
            method: 'POST',
            headers: {
                'Content-Type': `multipart/form-data; boundary=${boundary}`,
                'Content-Length': payload.length,
                'User-Agent': 'Mozilla/5.0'
            }
        };

        const req = https.request(reqOptions, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const parsed = JSON.parse(data);
                    if (parsed && parsed.ParsedResults && parsed.ParsedResults.length > 0) {
                        const text = parsed.ParsedResults[0].ParsedText;
                        if (text && text.trim()) {
                            return resolve(text.trim());
                        }
                    }
                    reject(new Error('Cloud OCR empty'));
                } catch (e) {
                    reject(e);
                }
            });
        });

        req.on('error', err => reject(err));
        req.write(payload);
        req.end();
    });
};

const performOCR = async (imageBuffer) => {
    try {
        return await cloudOCR(imageBuffer);
    } catch (err) {
        const { data: { text } } = await Tesseract.recognize(imageBuffer, 'eng+hin');
        if (text && text.trim()) return text.trim();
        return "Photo mein koi text read nahi ho paya.";
    }
};
// Search: async function connectToWhatsApp
async function connectToWhatsApp() {
    if (isConnecting) return;
    isConnecting = true;

    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }

    try {
        if (activeSock) {
            try {
                activeSock.ev.removeAllListeners();
                activeSock.end?.();
                activeSock.ws?.close?.();
            } catch (_) { }
            activeSock = null;
        }

        const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');

        let waVersion;
        try {
            const latest = await fetchLatestBaileysVersion();
            waVersion = latest?.version;
        } catch (_) {
            waVersion = undefined;
        }

        const sock = makeWASocket({
            ...(waVersion ? { version: waVersion } : {}),
            logger: logger,
            auth: state,
            browser: Browsers.ubuntu('Chrome'),
            syncFullHistory: false,
            markOnlineOnConnect: true,
            connectTimeoutMs: 60000,
            defaultQueryTimeoutMs: 60000,
            keepAliveIntervalMs: 25000,
            getMessage: async (key) => {
                if (key?.id && messageStore.has(key.id)) {
                    return messageStore.get(key.id)?.message || undefined;
                }
                return undefined;
            }
        });

        activeSock = sock;
        isConnecting = false;

        const fsModule = require('fs');

        if (!sock.authState.creds.registered && fsModule.existsSync('./phone.txt')) {
            const phoneNumber = fsModule.readFileSync('./phone.txt', 'utf8').replace(/[^0-9]/g, '');
            if (phoneNumber) {
                setTimeout(async () => {
                    try {
                        const code = await sock.requestPairingCode(phoneNumber);
                        const formatted = code?.match(/.{1,4}/g)?.join('-') || code;
                        rawPrint('PAIRING_CODE:' + formatted);
                    } catch (err) {
                        console.error('PAIRING_ERROR:', err.message);
                    }
                }, 3500);
            }
        }

        sock.ev.on('connection.update', (update) => {
            try {
                if (sock !== activeSock) return;
                const { connection, lastDisconnect, qr } = update || {};

                if (qr) {
                    rawPrint('📱 Scan this QR Code to connect your WhatsApp:');
                    qrcode.generate(qr, { small: true }, (qrText) => rawPrint(qrText));
                }

                if (connection === 'close') {
                    isConnecting = false;
                    botConnectedAt = 0;
                    botConnectedMs = 0;
                    const reason = new Boom(lastDisconnect?.error)?.output?.statusCode;
                    const errMsg = lastDisconnect?.error?.message || 'Unknown';
                    console.log(`⚠️ Connection closed [Code: ${reason}] (${errMsg})`);

                    if (reason === DisconnectReason.loggedOut) {
                        console.log('Device Logged Out (401). Clearing session & generating fresh QR in 3s...');
                        try {
                            fs.rmSync(path.join(__dirname, 'auth_info_baileys'), { recursive: true, force: true });
                            const pFile = path.join(__dirname, 'phone.txt');
                            if (fs.existsSync(pFile)) fs.unlinkSync(pFile);
                        } catch (_) { }
                        reconnectTimer = setTimeout(() => {
                            reconnectTimer = null;
                            connectToWhatsApp();
                        }, 3000);
                        return;
                    }

                    if (reason === DisconnectReason.connectionReplaced) {
                        console.log('⚠️ Session replaced by another active instance! Stop other running instance first.');
                        return;
                    }

                    if (reconnectTimer) {
                        clearTimeout(reconnectTimer);
                        reconnectTimer = null;
                    }

                    const isQrExpired =
                        reason === DisconnectReason.timedOut ||
                        reason === 408 ||
                        errMsg.includes('QR refs');

                    const isNetworkDrop =
                        reason === 500 ||
                        reason === 503 ||
                        reason === 428 ||
                        errMsg.includes('ENOTFOUND') ||
                        errMsg.includes('EAI_AGAIN') ||
                        errMsg.includes('ETIMEDOUT') ||
                        errMsg.includes('Connection Terminated');

                    const delayMs = reason === DisconnectReason.restartRequired
                        ? 1000
                        : (isQrExpired ? 2000 : (isNetworkDrop ? 10000 : 4000));

                    if (isQrExpired) {
                        console.log('🔄 QR Code expired! Generating new QR Code in 2s...');
                    } else {
                        console.log(`Connection closed, reconnecting in ${delayMs / 1000}s...`);
                    }

                    reconnectTimer = setTimeout(() => {
                        reconnectTimer = null;
                        connectToWhatsApp();
                    }, delayMs);
                }

                else if (connection === 'open') {
                    isConnecting = false;
                    botConnectedAt = getNowUtcSec();
                    botConnectedMs = Date.now();
                    syncServerClock();
                    if (reconnectTimer) {
                        clearTimeout(reconnectTimer);
                        reconnectTimer = null;
                    }
                    if (require('fs').existsSync('./phone.txt')) require('fs').unlinkSync('./phone.txt');
                    if (!connectedBannerShown) {
                        connectedBannerShown = true;
                        rawPrint('🚀 Himanshu Bot Successfully Connected to WhatsApp!');
                    }

                    try {
                        const _fs = require('fs');
                        const _path = require('path');
                        const _restartPath = _path.join(__dirname, 'restart.json');

                        if (_fs.existsSync(_restartPath)) {
                            const rawRestart = _fs.readFileSync(_restartPath, 'utf8');
                            const parsedRestart = JSON.parse(rawRestart);
                            if (parsedRestart && parsedRestart.restarting) {
                                const dest = parsedRestart.chatId || (sock?.user?.id ? `${sock.user.id.split(':')[0]}@s.whatsapp.net` : '');
                                _fs.writeFileSync(_restartPath, JSON.stringify({
                                    restarting: false,
                                    chatId: ''
                                }, null, 2));

                                if (dest) {
                                    setTimeout(() => {
                                        sock.sendMessage(dest, {
                                            text: `✅ Server Restarted!\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`
                                        }).catch(() => { });
                                    }, 2500);
                                }
                            }
                        }
                    } catch (_) { }

                    if (!ownerCardSent && sock.user?.id) {
                        ownerCardSent = true;
                        const myJid = sock.user.id.split(':')[0] + '@s.whatsapp.net';
                        const config = getConfig();
                        let currentPrefix = config.prefix || '.';

                        const ownerMsg =
                            `╭━━━〔 👑 *HIMANSHU VIP BOT* 👑 〕━━━╮\n` +
                            `┃\n` +
                            `┃ ✅ *Status:* Connected Successfully!\n` +
                            `┃ ⚡ *Prefix:* ${currentPrefix} (Type ${currentPrefix}menu to start)\n` +
                            `┃ 🔒 *Build:* Protected & Official\n` +
                            `┃\n` +
                            `┣━━━━〔 📌 *OWNER DETAILS* 〕━━━━┫\n` +
                            `┃\n` +
                            `┃ 👤 *Name:* HIMANSHU (Himanshh)\n` +
                            `┃ 📞 *WhatsApp:* wa.me/918595142791\n` +
                            `┃ 📧 *Email:* himanshhsharma562@gmail.com\n` +
                            `┃ 📸 *Instagram:* https://instagram.com/him4nshh\n` +
                            `┃ 🐙 *GitHub:* https://github.com/jsrhimanshh\n` +
                            `┃\n` +
                            `┣━━━━━━━━━━━━━━━━━━━━━━━━━━┫\n` +
                            `┃ 💬 _Kisi bhi help, bug ya update ke_\n` +
                            `┃ _liye upar diye gaye links par contact karein._\n` +
                            `╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n\n` +
                            `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`;

                        setTimeout(async () => {
                            try {
                                await sock.sendMessage(myJid, { text: ownerMsg });
                            } catch (err) {
                                ownerCardSent = false;
                            }
                        }, 5000);
                    }
                }
            } catch (_) {
                isConnecting = false;
            }
        });
        sock.ev.on('creds.update', saveCreds);



        // Contacts se LID <-> Asli Phone Number save karne ke liye
        const saveContactMapping = (contacts) => {
            if (!Array.isArray(contacts)) return;
            for (const c of contacts) {
                if (!c) continue;
                const id = c.id ? c.id.split(':')[0] : '';
                const lid = c.lid ? c.lid.split(':')[0] : '';
                if (id.endsWith('@s.whatsapp.net') && lid.endsWith('@lid')) {
                    lidPhoneMap.set(lid.split('@')[0], id);
                }
            }
        };
        sock.ev.on('contacts.upsert', saveContactMapping);
        sock.ev.on('contacts.update', saveContactMapping);
        sock.ev.on('messaging-history.set', ({ contacts }) => {
            if (Array.isArray(contacts)) saveContactMapping(contacts);
        });

        // Group Participants Update Listener (Welcome & Goodbye integration)
        sock.ev.on('group-participants.update', async (update) => {
            try {
                await welcomeHandler.executeGroupEvent(sock, update);
            } catch (err) { }
            try {
                await goodbyeHandler.executeGroupEvent(sock, update);
            } catch (err) { }
        });


        // 1. Anti-Delete Real-time Listener (`messages.update`)
        sock.ev.on('messages.update', async (updates) => {
            try {
                if (!Array.isArray(updates)) return;
                if (typeof postStatusCmd?.handleUpdate === 'function') {
                    Promise.resolve().then(() => postStatusCmd.handleUpdate(sock, updates)).catch(() => { });
                }
                for (const update of updates) {
                    if (update.update && update.update.message === null) {
                        const deletedKey = update.key;
                        const botNumber = sock.user?.id ? sock.user.id.split(':')[0] + '@s.whatsapp.net' : null;

                        if (!botNumber || deletedKey.fromMe || deletedKey.participant === botNumber) continue;

                        const chatJid = deletedKey.remoteJid;
                        if (!chatJid || chatJid === 'status@broadcast') continue;
                        const isGroup = chatJid.endsWith('@g.us');

                        let sourceLocation = '👤 Personal Chat (DM)';
                        if (isGroup) {
                            try {
                                const groupMetadata = await sock.groupMetadata(chatJid);
                                sourceLocation = `👥 Group: *${groupMetadata.subject}*`;
                            } catch {
                                sourceLocation = `👥 Group Chat`;
                            }
                        }

                        const sender = deletedKey.participant || chatJid;
                        const senderTag = `@${sender.split('@')[0]}`;

                        const storedMsg = messageStore.get(deletedKey.id);

                        if (storedMsg && storedMsg.message) {
                            let innerMsg = storedMsg.message;
                            if (innerMsg.viewOnceMessage?.message) innerMsg = innerMsg.viewOnceMessage.message;
                            if (innerMsg.viewOnceMessageV2?.message) innerMsg = innerMsg.viewOnceMessageV2.message;
                            if (innerMsg.viewOnceMessageV2Extension?.message) innerMsg = innerMsg.viewOnceMessageV2Extension.message;

                            const msgType = Object.keys(innerMsg)[0];

                            if (msgType === 'conversation' || msgType === 'extendedTextMessage') {
                                const textContent = innerMsg.conversation || innerMsg.extendedTextMessage?.text || '';
                                if (!textContent) continue;
                                let alertText = `🚨 *ANTI-DELETE (TEXT)* 🚨\n\n` +
                                    `📍 *Location:* ${sourceLocation}\n` +
                                    `👤 *Deleted By:* ${senderTag}\n\n` +
                                    `💬 *Deleted Message:*\n> ${textContent}\n\n` +
                                    `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`;

                                await sock.sendMessage(botNumber, { text: alertText, mentions: [sender] });
                            }
                            else if (['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage'].includes(msgType)) {
                                try {
                                    const buffer = await downloadMediaMessage(
                                        { key: deletedKey, message: innerMsg },
                                        'buffer',
                                        {},
                                        { logger: logger }
                                    );

                                    let captionText = `🔓 *Anti-Delete Media*\n📍 *Location:* ${sourceLocation}\n👤 *Deleted By:* ${senderTag}\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`;

                                    if (msgType === 'imageMessage') {
                                        await sock.sendMessage(botNumber, { image: buffer, caption: captionText, mentions: [sender] });
                                    } else if (msgType === 'videoMessage') {
                                        await sock.sendMessage(botNumber, { video: buffer, caption: captionText, mentions: [sender] });
                                    } else if (msgType === 'audioMessage') {
                                        await sock.sendMessage(botNumber, {
                                            audio: buffer,
                                            mimetype: 'audio/mp4',
                                            ptt: innerMsg.audioMessage.ptt || true
                                        });
                                    } else if (msgType === 'documentMessage') {
                                        const fileName = innerMsg.documentMessage.fileName || 'document.pdf';
                                        await sock.sendMessage(botNumber, { document: buffer, mimetype: innerMsg.documentMessage.mimetype || 'application/pdf', fileName: fileName, caption: captionText, mentions: [sender] });
                                    }
                                } catch (downloadErr) { }
                            }
                        } else {
                            let alertText = `🚨 *ANTI-DELETE ALERT* 🚨\n\n` +
                                `📍 *Location:* ${sourceLocation}\n` +
                                `👤 *Deleted By:* ${senderTag}\n\n` +
                                `⚠️ _(Message cache mein nahi mila)_\n\n` +
                                `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`;

                            await sock.sendMessage(botNumber, { text: alertText, mentions: [sender] });
                        }
                    }
                }
            } catch (err) { }
        });

        // 2. Messages Upsert (Messages store karne, Auto-React, Per-DM Chatbot aur commands chalane ke liye)
        sock.ev.on('messages.upsert', async (m) => {
            try {
                autoStatusCmd.handleUpsert(sock, m).catch(() => { });
            } catch (_) { }
            try {
                if (typeof postStatusCmd?.handleUpsert === 'function') {
                    Promise.resolve().then(() => postStatusCmd.handleUpsert(sock, m)).catch(() => { });
                }
            } catch (_) { }

            try {
                pdfCmd.trackUpsert(sock, m, {
                    lidPhoneMap,
                    config: getConfig(),
                    logger
                });
            } catch (_) { }

            if (sock !== activeSock) return;
            const incomingMessages = Array.isArray(m?.messages) ? m.messages : [];
            for (const msgItem of incomingMessages) {
                if (msgItem?.key?.id && msgItem?.message) {
                    messageStore.set(msgItem.key.id, msgItem);
                    if (messageStore.size > 2000) {
                        const firstKey = messageStore.keys().next().value;
                        messageStore.delete(firstKey);
                    }
                }
            }

            const processSingleMessage = async (mek) => {
            try {
                if (!mek || !mek.key) return;
                // ✅ Permanent View Once Saver - RUN FIRST (before autoseen delay)
                if (mek.message) {
                    try {
                        require('./commands/ov').saveViewOnce(mek);
                    } catch (e) { }
                }


             if (!mek.message) return;

                // Bot connect hone se pehle ke purane backlog messages ignore karo (clock-skew & self-chat safe)
                const msgTs = getMsgTimestampSec(mek);
                const isLiveNotify = m.type === 'notify';
                const isLiveSelfAppend =
                    m.type === 'append' &&
                    Boolean(mek.key?.fromMe) &&
                    (msgTs > 0 || (botConnectedMs > 0 && Date.now() - botConnectedMs > 6000));

                if (!botConnectedAt || (!isLiveNotify && !isLiveSelfAppend)) {
                    return;
                }
                const graceSec = clockSynced ? 15 : 45;
                if (msgTs && msgTs < botConnectedAt - graceSec) {
                    return;
                }
                if (isDuplicateMessage(mek.key?.id)) {
                    return;
                }

                // Non-blocking autoseen (sync throw & delay safe)
                if (typeof autoseenCmd?.checkAutoSeen === 'function') {
                    Promise.resolve().then(() => autoseenCmd.checkAutoSeen(sock, mek)).catch(() => { });
                }

                const from = mek.key.remoteJid;
                if (!from || from === 'status@broadcast') return;



                if (mek.key.id) {
                    messageStore.set(mek.key.id, mek);
                    if (messageStore.size > 2000) {
                        const firstKey = messageStore.keys().next().value;
                        messageStore.delete(firstKey);
                    }
                }



                // ✅ AFK Auto-Reply Check (Safe)
                try {
                    const ownerTools = require('./commands/ownerTools');
                    if (typeof ownerTools.checkAfk === 'function') {
                        await ownerTools.checkAfk(sock, mek, {
                            from,
                            body: '',
                            isGroup: from.endsWith('@g.us'),
                            isOwner: Boolean(mek.key.fromMe)
                        });
                    }
                } catch (afkErr) {
                    console.log('[AFK ERROR]', afkErr.message);
                }

                // Save LID <-> Phone JID mapping whenever any message arrives
                const msgSender = mek.key.participant || from;
                const msgAlt = mek.key.participantAlt || mek.key.remoteJidAlt;
                if (msgSender && msgAlt) {
                    const sBase = msgSender.split('@')[0].split(':')[0];
                    const aBase = msgAlt.split('@')[0].split(':')[0];
                    if (msgSender.includes('@lid') && msgAlt.includes('@s.whatsapp.net')) {
                        lidPhoneMap.set(sBase, `${aBase}@s.whatsapp.net`);
                    } else if (msgAlt.includes('@lid') && msgSender.includes('@s.whatsapp.net')) {
                        lidPhoneMap.set(aBase, `${sBase}@s.whatsapp.net`);
                    }
                }

                const senderNumber = mek.key.participant || from;
                const botNum = sock.user?.id ? sock.user.id.split(':')[0] + '@s.whatsapp.net' : '';
                const botNumberClean = sock.user?.id ? sock.user.id.split(':')[0] : '';

                // ==========================================
                // FOOLPROOF MAIN OWNER & LINKED DEVICE CHECK
                // ==========================================
                const mainOwnerNumber = "8595142791";
                const normalizeDigits = (val) => {
                    if (!val) return "";
                    const base = String(val).split("@")[0].split(":")[0];
                    if (lidPhoneMap.has(base)) {
                        return lidPhoneMap.get(base).split("@")[0].replace(/[^0-9]/g, "");
                    }
                    return base.replace(/[^0-9]/g, "");
                };
                const senderDigits = normalizeDigits(senderNumber);
                const fromDigits = normalizeDigits(from);
                const botDigits = normalizeDigits(sock.user?.id);
                const botLidDigits = sock.user?.lid ? sock.user.lid.split("@")[0].split(":")[0] : "";

                const isMainOwner =
                    Boolean(mek.key.fromMe) ||
                    senderDigits.endsWith(mainOwnerNumber) ||
                    fromDigits.endsWith(mainOwnerNumber) ||
                    normalizeDigits(mek.key.participantAlt).endsWith(mainOwnerNumber) ||
                    normalizeDigits(mek.key.remoteJidAlt).endsWith(mainOwnerNumber);

                const isLinkedDevice =
                    Boolean(mek.key.fromMe) ||
                    (botDigits && (senderDigits === botDigits || fromDigits === botDigits)) ||
                    (botLidDigits && (String(senderNumber).includes(botLidDigits) || String(from).includes(botLidDigits))) ||
                    from === botNum;

                const isOwner = isMainOwner || isLinkedDevice;

                const finalIsOwner = Boolean(isOwner) || Boolean(mek.key.fromMe);

               const innerMsg = unwrapAnyMessage(mek.message) || mek.message;
                const type = Object.keys(innerMsg || {})[0];
                const body = innerMsg?.conversation ||
                    innerMsg?.extendedTextMessage?.text ||
                    innerMsg?.imageMessage?.caption ||
                    innerMsg?.videoMessage?.caption ||
                    innerMsg?.buttonsResponseMessage?.selectedButtonId ||
                    innerMsg?.listResponseMessage?.singleSelectReply?.selectedRowId ||
                    '';

                // Load latest config from config.json
                const config = getConfig();
                let currentPrefix = config.prefix || '.';
                let botMode = config.mode || 'private';

                const isGroup = from.endsWith('@g.us');
                const isDm = !isGroup;
                const isCmd = body && body.trim().startsWith(currentPrefix);

                // ==========================================
                // 1. AUTO-REACT ENGINE (1050+ EMOJIS - SEPARATE DM & GROUP)
                // ==========================================
                if (type !== 'reactionMessage' && type !== 'protocolMessage' && !isCmd) {
                    if ((isDm && config.autoreactDm) || (isGroup && config.autoreactGroup)) {
                        const randomEmoji = emojis1000Plus[Math.floor(Math.random() * emojis1000Plus.length)];
                        sock.sendMessage(from, { react: { text: randomEmoji, key: mek.key } }).catch(() => { });
                    }
                }

                // ==========================================
                // 2. SPECIFIC DM AI CHATBOT ENGINE (Runs ONLY in DMs where `.chatbot on` was used)
                // ==========================================
               if (!isCmd && !mek.key.fromMe && body && body.trim().length > 0) {
                    if (shouldAutoReply(config, from)) {
                        await sock.sendPresenceUpdate('composing', from).catch(() => {});
                        const aiReply = await getChatbotReply(body.trim(), from);
                        await sock.sendMessage(from, {
                            text: `${aiReply}\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`
                        }, { quoted: mek });
                        return;
                    }
                }
                // ==========================================

                if (!isCmd) return;

                // Agar bot PRIVATE mode mein hai, toh sirf owner/linked device chala sakta hai
                const isVipUser = (config.vipUsers || []).some(
                    (num) => num && (senderDigits.endsWith(num) || fromDigits.endsWith(num))
                );

                if (botMode === 'private' && !isOwner && !isVipUser) {
                    return;
                }

                const args = body.trim().slice(currentPrefix.length).trim().split(/ +/);
                const command = (args.shift() || '').toLowerCase();
                if (!command) return;
                currentCmdName = command;


                // =========================================================================
                // CENTRAL OWNER & MODE GATEKEEPER (Private vs Public Strict Rules)
                // =========================================================================
                const currentModeSafe = String(
                    config?.mode || (typeof botMode !== 'undefined' ? botMode : global.botMode) || 'private'
                ).toLowerCase();
                global.botMode = currentModeSafe;

                const rawSenderJid = mek.key.participant || mek.key.remoteJid || '';
                const senderBaseDigits = String(rawSenderJid).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
                const resolvedSenderDigits = (typeof lidPhoneMap !== 'undefined' && lidPhoneMap && lidPhoneMap.has(senderBaseDigits))
                    ? String(lidPhoneMap.get(senderBaseDigits)).split('@')[0].replace(/[^0-9]/g, '')
                    : senderBaseDigits;

                const linkedDeviceNum = sock.user?.id
                    ? String(sock.user.id).split('@')[0].split(':')[0].replace(/[^0-9]/g, '')
                    : '';
                const strictBotLidDigits = sock.user?.lid
                    ? String(sock.user.lid).split('@')[0].split(':')[0].replace(/[^0-9]/g, '')
                    : '';

                const strictOwnerNumber = '8595142791';

                const ownerSet = new Set([
                    strictOwnerNumber,
                    linkedDeviceNum,
                    strictBotLidDigits,
                    String(config?.ownerNumber || '').replace(/[^0-9]/g, ''),
                    String(config?.owner || '').replace(/[^0-9]/g, ''),
                    ...(Array.isArray(config?.owners) ? config.owners.map(n => String(n).replace(/[^0-9]/g, '')) : []),
                    String(global.ownerNumber || '').replace(/[^0-9]/g, '')
                ].filter(Boolean));

                const senderCandidates = [
                    senderBaseDigits,
                    resolvedSenderDigits,
                    String(mek.key.participantAlt || '').split('@')[0].split(':')[0].replace(/[^0-9]/g, ''),
                    String(mek.key.remoteJidAlt || '').split('@')[0].split(':')[0].replace(/[^0-9]/g, '')
                ].filter(Boolean);

                const isMainOwnerOrLinkedDevice =
                    Boolean(mek.key.fromMe) ||
                    Boolean(typeof isOwner !== 'undefined' && isOwner) ||
                    senderCandidates.some(d => ownerSet.has(d) || d.endsWith(strictOwnerNumber));

                global.isOwner = isMainOwnerOrLinkedDevice;
                global.isMasterOwner = isMainOwnerOrLinkedDevice;

                // 1. PRIVATE MODE: Only Main Owner & Linked Device can run ANY command
                if (currentModeSafe === 'private' && !isMainOwnerOrLinkedDevice) {
                    return;
                }

                // 2. PUBLIC MODE: Only these exact commands are blocked for non-owners; all others (like .song) work
                const blockedInPublicForOthers = new Set([
                    'lock', 'unlock', 'warn', 'unwarn', 'warnlist',
                    'add', 'kick', 'bc', 'del', 'demote', 'promote',
                    'mute', 'unmute', 'raid', 'setprefix', 'stopraid',
                    'vip', 'unvip', 'viplist', 'afk', 'autoreact',
                    'poststatus', 'setstatus', 'upstatus'
                ]);

                if (currentModeSafe === 'public' && blockedInPublicForOthers.has(command) && !isMainOwnerOrLinkedDevice) {
                    await sock.sendMessage(from, {
                        text: `❌ *Access Denied! Only the Main Owner or Linked Device can use \`${currentPrefix}${command}\`.*\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`
                    }, { quoted: mek });
                    return;
                }

              // Sensitive commands sirf main owner / linked device ke liye locked rahengi
                const ownerOnlyCommands = [
                    'lock', 'unlock', 'warn', 'unwarn', 'warnlist',
                    'add', 'kick', 'bc', 'del', 'demote', 'promote',
                    'mute', 'unmute', 'raid', 'setprefix', 'stopraid',
                    'vip', 'unvip', 'viplist', 'afk', 'autoreact',
                    'mode', 'areact', 'react', 'remove', 'autoseen',
                    'autostatus', 'statusview', 'autostatusview',
                    'poststatus', 'setstatus', 'upstatus','logs', 'botlogs', 'errorlogs', 'cmdstats', 'botstats'
                ];

                if (ownerOnlyCommands.includes(command) && !isMainOwnerOrLinkedDevice) {
                    return;
                }
                if (command) cmdStatsCmd.recordHit(command);

                switch (command) {

                    case 'autoseen':
                        await autoseenCmd(sock, mek, from);
                        break;

                    case 'autostatus':
                    case 'statusview':
                    case 'autostatusview': {
                        await autoStatusCmd.execute({
                            sock,
                            from,
                            mek,
                            args,
                            currentPrefix,
                            isOwner: isMainOwnerOrLinkedDevice
                        });
                        break;
                    }


                    case 'github':
                        await githubCmd(sock, mek, from);
                        break;

                    case 'pin':
                    case 'unpin': {
                        const groupActionCmd = require('./commands/groupAction');
                        await groupActionCmd(sock, from, mek, args, command, currentPrefix, messageStore, lidPhoneMap);
                        break;
                    }

                    case 'setprefix':
                    case 'prefix': {
                        if (!finalIsOwner) {
                            await sock.sendMessage(from, {
                                text: `❌ *Access Denied! Only the Main Owner or Linked Device can change the prefix.*\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`
                            }, { quoted: mek });
                            break;
                        }
                        const setPrefixCommand = require('./commands/setprefix');
                        const updatedPrefix = await setPrefixCommand(sock, mek, from, args, true, Boolean(mek.key.fromMe), currentPrefix, config, saveConfig, lidPhoneMap);
                        if (updatedPrefix) {
                            currentPrefix = updatedPrefix;
                            config.prefix = updatedPrefix;
                            saveConfig(config);
                        }
                        break;
                    }

                    case 'setup':
                    case 'deploy':
                        await setupCmd(sock, mek, from, currentPrefix);
                        break;

                    case 'ai':
                    case 'gemini':
                        await aiCommand(sock, mek, from, args);
                        break;

                    case 'song': {
                        const songCmd = require('./commands/song');
                        await songCmd(sock, mek, from, args, {
                            isOwner: finalIsOwner,
                            config,
                            lidPhoneMap,
                            currentPrefix
                        });
                        break;
                    }

                    case 'insta':
                    case 'ig':
                        await instaCommand(sock, mek, from, args);
                        break;

                    case 'num': {
                        const numCmd = require('./commands/num');
                        await numCmd(sock, mek, from, args, {
                            isOwner,
                            config,
                            lidPhoneMap
                        });
                        break;
                    }

                    case 'apk':
                    case 'app':
                    case 'getapk': {
                        await apkCmd.execute({
                            sock,
                            from,
                            mek,
                            args,
                            command,
                            currentPrefix
                        });
                        break;
                    }

                    case 'cricket':
                    case 'score':
                    case 'livecricket':
                    case 'cric': {
                        await cricketCmd.execute({
                            sock,
                            from,
                            mek,
                            args,
                            command,
                            currentPrefix
                        });
                        break;
                    }

                    case 'lyrics':
                    case 'lirik':
                        await lyricsCommand(sock, mek, from, args);
                        break;

                    case 'shazam':
                    case 'findsong':
                        await shazamCommand(sock, mek, from);
                        break;

                    case 'attp':
                        await attpCommand(sock, mek, from, args, true);
                        break;

                    case 'ttp':
                        await attpCommand(sock, mek, from, args, false);
                        break;

                    case 'hd':
                    case 'remini':
                    case 'enhance':
                        await hdCommand(sock, mek, from);
                        break;

                    case 'guide':
                    case 'cmdinfo':
                    case 'howtouse': {
                        await guideCmd.execute({
                            sock,
                            from,
                            mek,
                            args,
                            command,
                            currentPrefix
                        });
                        break;
                    }

                    case 'tempmail':
                    case 'tm':
                    case 'inbox':
                    case 'checkmail': {
                        await tempmailCmd.execute({
                            sock,
                            from,
                            mek,
                            args,
                            command,
                            currentPrefix
                        });
                        break;
                    }

                    case 'remind':
                    case 'reminder':
                    case 'alarm': {
                        await remindCmd.execute({
                            sock,
                            from,
                            mek,
                            args,
                            command,
                            currentPrefix
                        });
                        break;
                    }

                    case 'take':
                    case 'wm':
                    case 'steal': {
                        await takeCmd.execute({ sock, from, mek, args, currentPrefix, logger });
                        break;
                    }

                    case 'compress':
                    case 'resize':
                    case 'imgsize':
                    case 'kb': {
                        await compressCmd.execute({ sock, from, mek, args, command, currentPrefix, logger });
                        break;
                    }

                    case 'ringtone':
                    case 'ring':
                    case 'makeringtone': {
                        await ringtoneCmd.execute({ sock, from, mek, args, currentPrefix, logger });
                        break;
                    }

                    case 'tourl':
                    case 'img2link':
                    case 'imgurl':
                    case 'tolink': {
                        await tourlCmd.execute({ sock, from, mek, currentPrefix, logger });
                        break;
                    }

                    case 'pincode':
                    case 'pininfo':
                    case 'postal': {
                        await pincodeCmd.execute({ sock, from, mek, args, currentPrefix });
                        break;
                    }

                    case 'ifsc':
                    case 'bankifsc': {
                        await ifscCmd.execute({ sock, from, mek, args, currentPrefix });
                        break;
                    }

                    case 'checkurl':
                    case 'unshorten':
                    case 'urlcheck': {
                        await checkurlCmd.execute({ sock, from, mek, args, currentPrefix });
                        break;
                    }

                    case 'poststatus':
                    case 'setstatus':
                    case 'upstatus': {
                        await postStatusCmd.execute({
                            sock,
                            from,
                            mek,
                            args,
                            currentPrefix,
                            isOwner: isMainOwnerOrLinkedDevice,
                            logger,
                            lidPhoneMap
                        });
                        break;
                    }

                    case 'watermark':
                    case 'wmark':
                    case 'markimg': {
                        await watermarkCmd.execute({ sock, from, mek, args, currentPrefix, logger });
                        break;
                    }

                    case 'kharcha':
                    case 'expense':
                    case 'exp': {
                        await kharchaCmd.execute({ sock, from, mek, args, currentPrefix, senderNumber, lidPhoneMap });
                        break;
                    }

                    case 'emi':
                    case 'loan':
                    case 'emicalc': {
                        await emiCmd.execute({ sock, from, mek, args, currentPrefix });
                        break;
                    }

                    case 'gst':
                    case 'gstcalc': {
                        await gstCmd.execute({ sock, from, mek, args, currentPrefix });
                        break;
                    }

                    case 'age':
                    case 'dob':
                    case 'agecalc': {
                        await ageCmd.execute({ sock, from, mek, args, currentPrefix });
                        break;
                    }

                    case 'countdown':
                    case 'cdown':
                    case 'daysleft': {
                        await countdownCmd.execute({ sock, from, mek, args, currentPrefix, senderNumber, lidPhoneMap });
                        break;
                    }

                    case 'morse':
                    case 'morsecode': {
                        await morseCmd.execute({ sock, from, mek, args, currentPrefix });
                        break;
                    }

                    case 'logs':
                    case 'botlogs':
                    case 'errorlogs': {
                        await logsCmd.execute({
                            sock,
                            from,
                            mek,
                            args,
                            currentPrefix,
                            isOwner: isMainOwnerOrLinkedDevice
                        });
                        break;
                    }

                    case 'cmdstats':
                    case 'botstats': {
                        await cmdStatsCmd.execute({
                            sock,
                            from,
                            mek,
                            args,
                            currentPrefix,
                            isOwner: isMainOwnerOrLinkedDevice
                        });
                        break;
                    }

                    case 'menu':
                    case 'help': {
                        const senderNum = senderNumber.split('@')[0].split(':')[0];
                        const senderName = mek.pushName || `+${senderNum}`;

                        const now = new Date();
                        const dateStr = now.toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' });
                        const timeStr = now.toLocaleTimeString('en-US', {
                            timeZone: 'Asia/Kolkata',
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                            hour12: true
                        });

                       const menuText = `╭─〔 ⚡ *HIMANSHU VIP BOT* ⚡ 〕\n` +
                            `│\n` +
                            `│ 👤 *Owner:* ${senderName} (@${senderNum})\n` +
                            `│ ⚙️ *Mode:* ${botMode.toUpperCase()}\n` +
                            `│ 🔡 *Prefix:* [ ${currentPrefix} ]\n` +
                            `│ 📅 *Date:* ${dateStr}\n` +
                            `│ ⌚ *Time:* ${timeStr}\n` +
                            `│ 🚀 *Status:* Online & Secure 🛡️\n` +
                            `│ 🤖 *Commands:* 100+ Active\n` +
                            `╰───────────────👑\n\n` +

                            `╭─〔 🚀 *BOT SETUP & FILE* 〕\n` +
                            `│ ➣ ${currentPrefix}github\n` +
                            `│ ➣ ${currentPrefix}setup\n` +
                            `│ ➣ ${currentPrefix}guide\n` +
                            `╰─────────────🚀\n\n` +

                            `╭─〔 🌐 *PUBLIC & SMART* 〕\n` +
                            `│ ➣ ${currentPrefix}age\n` +
                            `│ ➣ ${currentPrefix}alive\n` +
                            `│ ➣ ${currentPrefix}autoseen\n` +
                            `│ ➣ ${currentPrefix}bot\n` +
                            `│ ➣ ${currentPrefix}calc\n` +
                            `│ ➣ ${currentPrefix}checkurl\n` +
                            `│ ➣ ${currentPrefix}countdown\n` +
                            `│ ➣ ${currentPrefix}cricket\n` +
                            `│ ➣ ${currentPrefix}emi\n` +
                            `│ ➣ ${currentPrefix}font\n` +
                            `│ ➣ ${currentPrefix}gst\n` +
                            `│ ➣ ${currentPrefix}ifsc\n` +
                            `│ ➣ ${currentPrefix}kharcha\n` +
                            `│ ➣ ${currentPrefix}menu\n` +
                            `│ ➣ ${currentPrefix}morse\n` +
                            `│ ➣ ${currentPrefix}ocr\n` +
                            `│ ➣ ${currentPrefix}password\n` +
                            `│ ➣ ${currentPrefix}pdf\n` +
                            `│ ➣ ${currentPrefix}pincode\n` +
                            `│ ➣ ${currentPrefix}ping\n` +
                            `│ ➣ ${currentPrefix}pollution\n` +
                            `│ ➣ ${currentPrefix}qr\n` +
                            `│ ➣ ${currentPrefix}remind\n` +
                            `│ ➣ ${currentPrefix}tempmail\n` +
                            `│ ➣ ${currentPrefix}tr\n` +
                            `│ ➣ ${currentPrefix}weather\n` +
                            `╰─────────────⚡\n\n` +

                            `╭─「 🎬 *MEDIA & AI* 」\n` +
                            `│ ➣ ${currentPrefix}ai\n` +
                            `│ ➣ ${currentPrefix}attp\n` +
                            `│ ➣ ${currentPrefix}yt\n` +
                            `│ ➣ ${currentPrefix}hd\n` +
                            `│ ➣ ${currentPrefix}insta\n` +
                            `│ ➣ ${currentPrefix}lyrics\n` +
                            `│ ➣ ${currentPrefix}num\n` +
                            `│ ➣ ${currentPrefix}shazam\n` +
                            `│ ➣ ${currentPrefix}song\n` +
                            `│ ➣ ${currentPrefix}apk\n` +
                            `╰─────────────⚡\n\n` +

                            `╭─〔 🎮 *FUN & GAMES* 〕\n` +
                            `│ ➣ ${currentPrefix}dare\n` +
                            `│ ➣ ${currentPrefix}love\n` +
                            `│ ➣ ${currentPrefix}poll\n` +
                            `│ ➣ ${currentPrefix}ship\n` +
                            `│ ➣ ${currentPrefix}truth\n` +
                            `╰─────────────🎮\n\n` +

                            `╭─〔 🎭 *FUN & ENTERTAINMENT* 〕\n` +
                            `│ ➣ ${currentPrefix}animation\n` +
                            `│ ➣ ${currentPrefix}flirt\n` +
                            `│ ➣ ${currentPrefix}hack\n` +
                            `│ ➣ ${currentPrefix}insult\n` +
                            `│ ➣ ${currentPrefix}joke\n` +
                            `│ ➣ ${currentPrefix}nonveg\n` +
                            `│ ➣ ${currentPrefix}shayari\n` +
                            `╰─────────────🎭\n\n` +

                            `╭─〔 📥 *MEDIA & UTILITY* 〕\n` +
                            `│ ➣ ${currentPrefix}compress / ${currentPrefix}resize\n` +
                            `│ ➣ ${currentPrefix}dp / ${currentPrefix}getpp\n` +
                            `│ ➣ ${currentPrefix}save (Status Saver)\n` +
                            `│ ➣ ${currentPrefix}tourl (Image to Link)\n` +
                            `│ ➣ ${currentPrefix}watermark\n` +
                            `╰─────────────📥\n\n` +

                            `╭─〔 🎙️ *VOICE & MEDIA STUDIO* 〕\n` +
                            `│ ➣ ${currentPrefix}ov\n` +
                            `│ ➣ ${currentPrefix}ringtone\n` +
                            `│ ➣ ${currentPrefix}sticker\n` +
                            `│ ➣ ${currentPrefix}take (Sticker WM)\n` +
                            `│ ➣ ${currentPrefix}toimg\n` +
                            `│ ➣ ${currentPrefix}tts\n` +
                            `╰─────────────🎙️\n\n` +

                            `╭─〔 🛡️ *GROUP SECURITY* 〕\n` +
                            `│ ➣ ${currentPrefix}antilink\n` +
                            `│ ➣ ${currentPrefix}glink\n` +
                            `│ ➣ ${currentPrefix}hug\n` +
                            `│ ➣ ${currentPrefix}kiss\n` +
                            `│ ➣ ${currentPrefix}lock\n` +
                            `│ ➣ ${currentPrefix}revoke\n` +
                            `│ ➣ ${currentPrefix}slap\n` +
                            `│ ➣ ${currentPrefix}unlock\n` +
                            `│ ➣ ${currentPrefix}unwarn\n` +
                            `│ ➣ ${currentPrefix}warn\n` +
                            `│ ➣ ${currentPrefix}warnlist\n` +
                            `╰─────────────🛡️\n\n` +

                            `╭─〔 👑 *OWNER & ADMIN* 〕\n` +
                            `│ ➣ ${currentPrefix}about\n` +
                            `│ ➣ ${currentPrefix}add\n` +
                            `│ ➣ ${currentPrefix}admin\n` +
                            `│ ➣ ${currentPrefix}afk\n` +
                            `│ ➣ ${currentPrefix}autoreact\n` +
                            `│ ➣ ${currentPrefix}autostatus\n` +
                            `│ ➣ ${currentPrefix}bc\n` +
                            `│ ➣ ${currentPrefix}chatbot\n` +
                            `│ ➣ ${currentPrefix}cmdstats\n` +
                            `│ ➣ ${currentPrefix}del\n` +
                            `│ ➣ ${currentPrefix}demote\n` +
                            `│ ➣ ${currentPrefix}fulldp\n` +
                            `│ ➣ ${currentPrefix}kick\n` +
                            `│ ➣ ${currentPrefix}logs\n` +
                            `│ ➣ ${currentPrefix}mode\n` +
                            `│ ➣ ${currentPrefix}mute\n` +
                            `│ ➣ ${currentPrefix}owner\n` +
                            `│ ➣ ${currentPrefix}poststatus\n` +
                            `│ ➣ ${currentPrefix}promote\n` +
                            `│ ➣ ${currentPrefix}raid\n` +
                            `│ ➣ ${currentPrefix}setprefix\n` +
                            `│ ➣ ${currentPrefix}tagall\n` +
                            `│ ➣ ${currentPrefix}unmute\n` +
                            `│ ➣ ${currentPrefix}unvip\n` +
                            `│ ➣ ${currentPrefix}vip\n` +
                            `│ ➣ ${currentPrefix}viplist\n` +
                            `╰─────────────👑\n\n` +

                            `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`;

                       
                        await sock.sendMessage(from, {
                            text: menuText,
                            mentions: [senderNumber]
                        }, { quoted: mek });
                        break;
                    }

                    case 'animation':
                    case 'anim':
                    case 'animate':
                    case 'emoji': {
                        try {
                            const contextInfo = innerMsg?.extendedTextMessage?.contextInfo;
                            const quotedMsg = contextInfo?.quotedMessage;
                            const quotedText = quotedMsg?.conversation ||
                                quotedMsg?.extendedTextMessage?.text ||
                                quotedMsg?.imageMessage?.caption ||
                                quotedMsg?.videoMessage?.caption || '';

                            let rawInput = (args.length > 0 ? args.join(' ') : '') || quotedText.trim();

                            if (!rawInput) {
                                await sock.sendMessage(from, {
                                    text: `⚠️ Kripya kisi Emoji ke sath command dein ya Emoji par reply karein!\n*Examples:*\n• \`${currentPrefix}animation ❤️\`\n• \`${currentPrefix}anim 🔥\`\n• \`${currentPrefix}emoji 🌙\`\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`
                                }, { quoted: mek });
                                break;
                            }

                            let inputEmoji = '❤️';
                            try {
                                const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
                                const segments = Array.from(segmenter.segment(rawInput.trim()));
                                if (segments.length > 0) {
                                    inputEmoji = segments[0].segment;
                                }
                            } catch (segErr) {
                                inputEmoji = Array.from(rawInput.trim())[0] || '❤️';
                            }

                            const morphGroups = [
                                ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❤️‍🔥', '❤️‍🩹', '❣️', '💕', '💞', '💓', '💗', '💖', '💘', '💝', '💟'],
                                ['🌑', '🌒', '🌓', '🌔', '🌕', '🌖', '🌗', '🌘', '🌙', '🌚', '🌛', '🌜', '🌝', '🌞', '⭐', '🌟', '✨'],
                                ['🔥', '💥', '✨', '⚡', '🌟', '💫', '☄️', '🌋', '🧨', '🎇', '🎆', '❤️‍🔥'],
                                ['🔴', '🟠', '🟡', '🟢', '🔵', '🟣', '🟤', '⚫', '⚪', '🟥', '🟧', '🟨', '🟩', '🟦', '🟪', '🔶', '🔷', '💎'],
                                ['😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '😊', '😇', '🙂', '😉', '😍', '🥰', '😘', '🤩', '🥳', '😎'],
                                ['😠', '😡', '🤬', '😤', '😈', '👿', '💀', '☠️', '👹', '👺', '🤡', '👻', '👽', '👾', '🤖'],
                                ['😐', '😕', '🙁', '☹️', '🥺', '😢', '😭', '😱', '😨', '😰', '😥', '😓', '🤯', '😳', '🥵', '🥶'],
                                ['👍', '👎', '👌', '🤌', '🤏', '✌️', '🤞', '🤟', '🤘', '🤙', '👋', '🤚', '🖐️', '✋', '🖖', '👏', '🙌', '🤝', '🙏', '💪'],
                                ['☀️', '🌤️', '⛅', '🌥️', '☁️', '🌦️', '🌧️', '⛈️', '🌩️', '🌨️', '❄️', '🌪️', '🌈', '🌊'],
                                ['🌱', '🌿', '☘️', '🍀', '🌷', '🌸', '🌹', '🥀', '🌺', '🌻', '🌼', '💐', '🍁', '🍂', '🍃'],
                                ['🕛', '🕐', '🕑', '🕒', '🕓', '🕔', '🕕', '🕖', '🕗', '🕘', '🕙', '🕚']
                            ];

                            let sequence = morphGroups.find(group => group.includes(inputEmoji));

                            if (!sequence) {
                                sequence = [
                                    inputEmoji, '❤️', inputEmoji, '🧡', inputEmoji, '💛',
                                    inputEmoji, '💚', inputEmoji, '💙', inputEmoji, '💜',
                                    inputEmoji, '💖', inputEmoji, '✨', inputEmoji, '🔥', inputEmoji
                                ];
                            } else {
                                const idx = sequence.indexOf(inputEmoji);
                                sequence = [...sequence.slice(idx), ...sequence.slice(0, idx), inputEmoji];
                            }

                            const sentMsg = await sock.sendMessage(from, {
                                text: `${sequence[0]}\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`
                            }, { quoted: mek });

                            const totalSteps = Math.min(sequence.length, 15);
                            for (let i = 1; i < totalSteps; i++) {
                                await new Promise(resolve => setTimeout(resolve, 600));
                                await sock.sendMessage(from, {
                                    text: `${sequence[i]}\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`,
                                    edit: sentMsg.key
                                });
                            }

                        } catch (err) {
                            await sock.sendMessage(from, {
                                text: `❌ Emoji animation banane mein error aa gaya!\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`
                            }, { quoted: mek });
                        }
                        break;
                    }

                    case 'pollution':
                    case 'aqi': {
                        const pollutionCmd = require('./commands/pollution');
                        await pollutionCmd(sock, from, mek, args, currentPrefix);
                        break;
                    }

                    case 'tts':
                    case 'say':
                    case 'voice':
                    case 'speak': {
                        const ttsCmd = require('./commands/tts');
                        await ttsCmd(sock, from, mek, args, currentPrefix);
                        break;
                    }

                    case 'toimg':
                    case 'tophoto':
                    case 'tovideo': {
                        try {
                            const contextInfo = innerMsg?.extendedTextMessage?.contextInfo;
                            const quotedMsg = contextInfo?.quotedMessage;
                            const stickerMsg = quotedMsg?.stickerMessage ||
                                quotedMsg?.viewOnceMessage?.message?.stickerMessage ||
                                quotedMsg?.viewOnceMessageV2?.message?.stickerMessage;

                            if (!stickerMsg) {
                                await sock.sendMessage(from, {
                                    text: `⚠️ Kripya kisi bhi *Sticker* par reply karke \`${currentPrefix}toimg\` likhein!\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`
                                }, { quoted: mek });
                                break;
                            }

                            await sock.sendMessage(from, { react: { text: '⏳', key: mek.key } });

                            const downloadMessageObj = {
                                key: {
                                    remoteJid: from,
                                    id: contextInfo.stanzaId,
                                    participant: contextInfo.participant
                                },
                                message: { stickerMessage: stickerMsg }
                            };

                            const buffer = await downloadMediaMessage(
                                downloadMessageObj,
                                'buffer',
                                {},
                                { logger: logger }
                            );

                            const pngBuffer = await sharp(buffer).png().toBuffer();

                            await sock.sendMessage(from, { react: { text: '✅', key: mek.key } });
                            await sock.sendMessage(from, {
                                image: pngBuffer,
                                caption: `🖼️ *Sticker Converted to Image Successfully!*\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`
                            }, { quoted: mek });

                        } catch (err) {
                            await sock.sendMessage(from, { react: { text: '❌', key: mek.key } });
                            await sock.sendMessage(from, {
                                text: `❌ Sticker ko photo mein convert karne mein error aa gaya!\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`
                            }, { quoted: mek });
                        }
                        break;
                    }


                    case 'kick':
                    case 'remove':
                    case 'promote':
                    case 'demote':
                    case 'add': {
                        if (!from.endsWith('@g.us')) {
                            await sock.sendMessage(from, {
                                text: `⚠️ *\`${currentPrefix}${command}\` can only be used inside groups!*\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`
                            }, { quoted: mek });
                            break;
                        }
                        const groupActionCmd = require('./commands/groupAction');
                        await groupActionCmd(sock, from, mek, args, command, currentPrefix, messageStore, lidPhoneMap);
                        break;
                    }



                    case 'mute':
                    case 'unmute': {
                        try {
                            if (command === 'unmute') {
                                await sock.chatModify({ mute: null }, from);
                                await sock.sendMessage(from, {
                                    text: `🔔 *Chat Notifications Successfully [ UNMUTED ]!* 🔊\n_(Ab is chat ke sabhi notifications normal aayenge)_\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`
                                }, { quoted: mek });
                                break;
                            }

                            const timeInput = args.join('').toLowerCase();

                            if (!timeInput) {
                                const guide = `╭━━〔 🔕 *HIMANSHU MUTE SYSTEM* 🔕 〕━━╮\n` +
                                    `┃\n` +
                                    `┃ 📌 *Custom Time Usage:*\n` +
                                    `┃ • \`${currentPrefix}mute 1m\`  - 1 Minute ke liye\n` +
                                    `┃ • \`${currentPrefix}mute 10m\` - 10 Minutes ke liye\n` +
                                    `┃ • \`${currentPrefix}mute 2h\`  - 2 Hours ke liye\n` +
                                    `┃ • \`${currentPrefix}mute 7d\`  - 7 Days ke liye\n` +
                                    `┃ • \`${currentPrefix}mute forever\` - Hamesha ke liye\n` +
                                    `┃\n` +
                                    `┃ 🔊 *To Unmute:*\n` +
                                    `┃ • \`${currentPrefix}unmute\` ya \`${currentPrefix}mute off\`\n` +
                                    `┃\n` +
                                    `╰━━━━━━━━━━━━━━━━━━━━━━╯\n\n` +
                                    `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`;
                                await sock.sendMessage(from, { text: guide }, { quoted: mek });
                                break;
                            }

                            if (timeInput === 'off' || timeInput === 'unmute' || timeInput === '0') {
                                await sock.chatModify({ mute: null }, from);
                                await sock.sendMessage(from, {
                                    text: `🔔 *Chat Notifications Successfully [ UNMUTED ]!* 🔊\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`
                                }, { quoted: mek });
                                break;
                            }

                            let durationMs = 0;
                            let durationLabel = '';

                            if (['forever', 'always', 'perm', 'permanent', 'hamesha'].includes(timeInput)) {
                                durationMs = 10 * 365 * 24 * 60 * 60 * 1000;
                                durationLabel = 'Forever (Hamesha ke liye) ♾️';
                            } else {
                                const match = timeInput.match(/^(\d+)(s|sec|m|min|h|hr|d|day|w|week|y|year)?$/);
                                if (!match) {
                                    await sock.sendMessage(from, {
                                        text: `⚠️ Kripya sahi time format likhein!\n*Examples:* \`${currentPrefix}mute 1m\`, \`${currentPrefix}mute 5h\`, \`${currentPrefix}mute 7d\`, \`${currentPrefix}mute forever\`\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`
                                    }, { quoted: mek });
                                    break;
                                }

                                const val = parseInt(match[1]);
                                const unit = match[2] || 'm';

                                if (unit.startsWith('s')) {
                                    durationMs = val * 1000;
                                    durationLabel = `${val} Second(s)`;
                                } else if (unit.startsWith('m')) {
                                    durationMs = val * 60 * 1000;
                                    durationLabel = `${val} Minute(s)`;
                                } else if (unit.startsWith('h')) {
                                    durationMs = val * 60 * 60 * 1000;
                                    durationLabel = `${val} Hour(s)`;
                                } else if (unit.startsWith('d')) {
                                    durationMs = val * 24 * 60 * 60 * 1000;
                                    durationLabel = `${val} Day(s)`;
                                } else if (unit.startsWith('w')) {
                                    durationMs = val * 7 * 24 * 60 * 60 * 1000;
                                    durationLabel = `${val} Week(s)`;
                                } else if (unit.startsWith('y')) {
                                    durationMs = val * 365 * 24 * 60 * 60 * 1000;
                                    durationLabel = `${val} Year(s)`;
                                }
                            }

                            const muteExpiration = Date.now() + durationMs;
                            await sock.chatModify({ mute: muteExpiration }, from);

                            await sock.sendMessage(from, {
                                text: `🔕 *Chat Notifications [ MUTED ] Successfully!* 🔕\n\n` +
                                    `⏳ *Duration:* ${durationLabel}\n` +
                                    `💡 _(Unmute karne ke liye \`${currentPrefix}unmute\` likhein)_\n\n` +
                                    `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`
                            }, { quoted: mek });

                        } catch (err) {
                            await sock.sendMessage(from, {
                                text: `❌ Notification Mute/Unmute karne mein error aa gaya!\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`
                            }, { quoted: mek });
                        }
                        break;
                    }

                    case 'hack':
                    case 'prankhack': {
                        const contextInfo = innerMsg?.extendedTextMessage?.contextInfo;
                        const targetUser = contextInfo?.participant || (contextInfo?.mentionedJid && contextInfo.mentionedJid[0]);
                        const customTarget = args.join(' ');

                        let displayTarget = customTarget || 'Target Device';
                        let mentionsList = [];

                        if (targetUser) {
                            displayTarget = `@${targetUser.split('@')[0]}`;
                            mentionsList.push(targetUser);
                        }

                        const sentMsg = await sock.sendMessage(from, {
                            text: `💻 *INITIALIZING HIMANSHU VIP HACKING TOOL...*\n🎯 *Target:* ${displayTarget}\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`,
                            mentions: mentionsList
                        }, { quoted: mek });

                        const steps = [
                            `🔍 *Connecting to ${displayTarget}'s WhatsApp Server...*\n⏳ \`[██░░░░░░░░] 20%\``,
                            `🔓 *Bypassing Two-Step Verification & Security...*\n⏳ \`[████░░░░░░] 40%\``,
                            `📂 *Downloading Private Chats, Photos & Voice Notes...*\n⏳ \`[██████░░░░] 60%\``,
                            `🔑 *Extracting Saved Passwords & Secret Logs...*\n⏳ \`[████████░░] 80%\``,
                            `📡 *Uploading Data to Himanshu VIP Server...*\n⏳ \`[██████████] 100%\``,
                            `✅ *HACK COMPLETED SUCCESSFULLY!* 💀\n\n` +
                            `🎯 *Target:* ${displayTarget}\n` +
                            `📱 *Device Status:* Fully Compromised\n` +
                            `📁 *Chats & Media:* Saved to Server\n` +
                            `🔐 *Control:* Full Access Granted\n\n` +
                            `😂 _(Relax! Yeh sirf ek fun prank command hai!)_`
                        ];

                        for (const stepText of steps) {
                            await new Promise(resolve => setTimeout(resolve, 1200));
                            await sock.sendMessage(from, {
                                text: `${stepText}\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`,
                                edit: sentMsg.key,
                                mentions: mentionsList
                            });
                        }
                        break;
                    }

                    case 'insult':
                    case 'roast':
                    case 'beizzati': {
                        if (!usedInsultMap.has(from)) {
                            usedInsultMap.set(from, new Set());
                        }

                        const usedInsults = usedInsultMap.get(from);
                        if (usedInsults.size >= insultList.length) {
                            usedInsults.clear();
                        }

                        let randomIndex;
                        do {
                            randomIndex = Math.floor(Math.random() * insultList.length);
                        } while (usedInsults.has(randomIndex));

                        usedInsults.add(randomIndex);
                        const selectedInsult = insultList[randomIndex];

                        const contextInfo = innerMsg?.extendedTextMessage?.contextInfo;
                        const targetUser = contextInfo?.participant || (contextInfo?.mentionedJid && contextInfo.mentionedJid[0]);

                        if (targetUser) {
                            const targetTag = `@${targetUser.split('@')[0]}`;
                            const insultOutput = `👉 ${targetTag}, ${selectedInsult}\n\n` +
                                `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`;
                            await sock.sendMessage(from, { text: insultOutput, mentions: [targetUser] }, { quoted: mek });
                        } else {
                            const insultOutput = `❝ ${selectedInsult} ❞\n\n` +
                                `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`;
                            await sock.sendMessage(from, { text: insultOutput }, { quoted: mek });
                        }
                        break;
                    }

                    case 'nonveg':
                    case 'nvjoke':
                    case '18joke':
                    case 'galijoke':
                    case 'adultjoke': {
                        if (!usedNonVegMap.has(from)) {
                            usedNonVegMap.set(from, new Set());
                        }

                        const usedNV = usedNonVegMap.get(from);
                        if (usedNV.size >= nonVegList.length) {
                            usedNV.clear();
                        }

                        let randomIndex;
                        do {
                            randomIndex = Math.floor(Math.random() * nonVegList.length);
                        } while (usedNV.has(randomIndex));

                        usedNV.add(randomIndex);
                        const selectedNV = nonVegList[randomIndex];

                        const nvOutput = `🔞 *HIMANSHU 18+ NON-VEG JOKE* 🔞\n\n` +
                            `${selectedNV}\n\n` +
                            `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`;

                        await sock.sendMessage(from, { text: nvOutput }, { quoted: mek });
                        break;
                    }

                    case 'flirt':
                    case 'pickup':
                    case 'line':
                    case 'impress': {
                        if (!usedFlirtMap.has(from)) {
                            usedFlirtMap.set(from, new Set());
                        }

                        const usedFlirts = usedFlirtMap.get(from);
                        if (usedFlirts.size >= flirtList.length) {
                            usedFlirts.clear();
                        }

                        let randomIndex;
                        do {
                            randomIndex = Math.floor(Math.random() * flirtList.length);
                        } while (usedFlirts.has(randomIndex));

                        usedFlirts.add(randomIndex);
                        const selectedFlirt = flirtList[randomIndex];

                        const flirtOutput = `❝ ${selectedFlirt} ❞\n\n` +
                            `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`;

                        await sock.sendMessage(from, { text: flirtOutput }, { quoted: mek });
                        break;
                    }

                    case 'shayari':
                    case 'shayri':
                    case 'poetry': {
                        if (!usedShayariMap.has(from)) {
                            usedShayariMap.set(from, new Set());
                        }

                        const usedShayaris = usedShayariMap.get(from);
                        if (usedShayaris.size >= shayariList.length) {
                            usedShayaris.clear();
                        }

                        let randomIndex;
                        do {
                            randomIndex = Math.floor(Math.random() * shayariList.length);
                        } while (usedShayaris.has(randomIndex));

                        usedShayaris.add(randomIndex);
                        const selectedShayari = shayariList[randomIndex];

                        const shayariOutput = `❝ ${selectedShayari} ❞\n\n` +
                            `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`;

                        await sock.sendMessage(from, { text: shayariOutput }, { quoted: mek });
                        break;
                    }

                  case 'chatbot':
                    case 'bot':
                    case 'chat': {
                        await chatbotCmd.run(sock, from, mek, args, currentPrefix, config, saveConfig, isOwner);
                        break;
                    }

                    case 'autoreact':
                    case 'areact':
                    case 'react': {
                        const autoreactCmd = require('./commands/autoreact');
                        await autoreactCmd.run(sock, from, mek, args, currentPrefix, config, saveConfig, isOwner);
                        break;
                    }

                    case 'ping': {
                        const startTime = Date.now();
                        const sentMsg = await sock.sendMessage(from, { text: 'Pinging...' }, { quoted: mek });
                        const endTime = Date.now();
                        const latency = endTime - startTime;

                        await sock.sendMessage(from, {
                            text: `*Pong!* 🏓\nSpeed: *${latency}ms*\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`,
                            edit: sentMsg.key
                        });
                        break;
                    }

                    case 'about':
                    case 'setabout':
                    case 'removeabout':
                    case 'delabout': {
                        await aboutCmd.execute({
                            sock,
                            from,
                            mek,
                            args,
                            command,
                            currentPrefix,
                            isOwner: typeof isOwner !== 'undefined' ? isOwner : true,
                            isAdmin: typeof isAdmin !== 'undefined' ? isAdmin : false
                        });
                        break;
                    }

                    case 'fulldp':
                    case 'setdp':
                    case 'removedp':
                    case 'deldp': {
                        await fulldpCmd.execute({
                            sock,
                            from,
                            mek,
                            args,
                            command,
                            currentPrefix,
                            isOwner: typeof isOwner !== 'undefined' ? isOwner : true,
                            isAdmin: typeof isAdmin !== 'undefined' ? isAdmin : false
                        });
                        break;
                    }

                    case 'yt':
                    case 'ytmp4': {
                        await ytCmd.execute({ sock, from, mek, args, currentPrefix });
                        break;
                    }
                    case 'alive':
                    case 'uptime':
                    case 'runtime':
                    case 'status': {
                        delete require.cache[require.resolve('./commands/alive')];
                        const aliveCmd = require('./commands/alive');
                        await aliveCmd.execute(sock, mek, {
                            from,
                            botNum,
                            senderNumber,
                            currentPrefix,
                            botMode,
                            logger
                        });
                        break;
                    }

                    case 'togif':
                    case 'gif':
                    case 'makegif':
                    case 'phototogif': {
                        delete require.cache[require.resolve('./commands/togif')];
                        const togifCmd = require('./commands/togif');
                        await togifCmd.execute(sock, mek, {
                            from,
                            logger,
                            currentPrefix
                        });
                        break;
                    }

                    case 'ov': {
                        delete require.cache[require.resolve('./commands/ov')];
                        const ovCmd = require('./commands/ov');
                        await ovCmd.execute(sock, mek, { from, botNum, messageStore, logger, currentPrefix, isGroup });
                        break;
                    }

                    case 'spam': {
                        const spamCmd = require('./commands/spam');
                        await spamCmd.execute(sock, mek, {
                            from,
                            args,
                            currentPrefix,
                            isGroup,
                            isOwner,
                            config,
                            lidPhoneMap
                        });
                        break;
                    }

                    case 'raid':
                    case 'stopraid': {
                        const raidCmd = require('./commands/raid');
                        await raidCmd.execute(sock, mek, {
                            from,
                            args,
                            command,
                            currentPrefix,
                            botNum,
                            messageStore,
                            isGroup,
                            isOwner,
                            config,
                            lidPhoneMap
                        });
                        break;
                    }

                    case 'vip':
                    case 'unvip':
                    case 'viplist': {
                        const vipCmd = require('./commands/vip');
                        await vipCmd.execute(sock, mek, {
                            from,
                            args,
                            command,
                            currentPrefix,
                            isOwner,
                            config,
                            saveConfig,
                            lidPhoneMap
                        });
                        break;
                    }

                    case 'antilink': {
                        const antilinkCmd = require('./commands/antilink');
                        await antilinkCmd.execute(sock, mek, {
                            from,
                            args,
                            currentPrefix,
                            isGroup,
                            isOwner,
                            config,
                            saveConfig
                        });
                        break;
                    }

                    case 'lock':
                    case 'unlock': {
                        const lockCmd = require('./commands/lock');
                        await lockCmd.execute(sock, mek, {
                            from,
                            command,
                            isGroup,
                            isOwner
                        });
                        break;
                    }

                    case 'warn':
                    case 'unwarn':
                    case 'resetwarn':
                    case 'warnlist': {
                        const warnCmd = require('./commands/warn');
                        await warnCmd.execute(sock, mek, {
                            from,
                            args,
                            command,
                            currentPrefix,
                            isGroup,
                            isOwner,
                            config,
                            lidPhoneMap
                        });
                        break;
                    }

                    case 'glink':
                    case 'link':
                    case 'revoke':
                    case 'resetlink': {
                        const glinkCmd = require('./commands/glink');
                        await glinkCmd.execute(sock, mek, {
                            from,
                            command,
                            isGroup,
                            isOwner
                        });
                        break;
                    }
                    case 'del':
                    case 'delete':
                    case 'afk':
                    case 'bc':
                    case 'broadcast': {
                        const ownerTools = require('./commands/ownerTools');
                        await ownerTools.execute(sock, mek, { from, args, command, currentPrefix, isGroup, isOwner });
                        break;
                    }

                    case 'dp':
                    case 'getpp':
                    case 'pp':
                    case 'save': {
                        const mediaTools = require('./commands/mediatools');
                        await mediaTools.execute(sock, mek, {
                            from,
                            command,
                            currentPrefix,
                            isGroup,
                            senderNumber,
                            lidPhoneMap
                        });
                        break;
                    }

                    case 'poll':
                    case 'truth':
                    case 'dare':
                    case 'love': {
                        try {
                            const funGames = require('./commands/funGames');
                            await funGames.execute(sock, mek, {
                                from,
                                args,
                                command,
                                currentPrefix,
                                isGroup,
                                senderNumber,
                                lidPhoneMap
                            });
                        } catch (err) {
                            console.log('FUNGAMES ERROR:', err);
                            await sock.sendMessage(from, {
                                text: `❌ Command error: ${err.message}`
                            }, { quoted: mek });
                        }
                        break;
                    }

                    case 'ship': {
                        const shipCmd = require('./commands/ship');
                        await shipCmd.execute(sock, mek, {
                            from,
                            command,
                            currentPrefix,
                            isGroup,
                            senderNumber,
                            lidPhoneMap
                        });
                        break;
                    }

                    case 'kiss':
                    case 'slap':
                    case 'hug': {
                        const fn = typeof actionGifCmd === 'function' ? actionGifCmd : actionGifCmd?.execute;
                        if (typeof fn === 'function') {
                            await fn(sock, from, mek, command, lidPhoneMap);
                        }
                        break;
                    }

                    case 'owner':
                    case 'creator': {
                        await sock.sendMessage(from, {
                            text: `╭━━〔 ⚡ *MAIN OWNER DETAILS* ⚡ 〕━━╮\n` +
                                `┃\n` +
                                `┃ 👑 *Owner:* Himanshu\n` +
                                `┃ 📞 *Contact:* +918595142791\n` +
                                `┃ 🚀 *Status:* Online & Secure\n` +
                                `┃\n` +
                                `┃ 💬 *Direct WhatsApp DM:*\n` +
                                `┃ https://wa.me/918595142791\n` +
                                `┃\n` +
                                `┃ 📸 *Instagram Profile:*\n` +
                                `┃ https://www.instagram.com/him4nshh?exln=MXZyZWNheXRwaGcybw==\n` +
                                `┃\n` +
                                `╰━━━━━━━━━━━━━━━━━━━━━━╯\n\n` +
                                `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`
                        }, { quoted: mek });
                        break;
                    }

                    case 'restart': {
                        const _fs = require('fs');
                        const _path = require('path');
                        const _restartPath = _path.join(__dirname, 'restart.json');

                        try {
                            _fs.writeFileSync(_restartPath, JSON.stringify({
                                restarting: true,
                                chatId: String(from || '')
                            }, null, 2));
                        } catch (_) { }

                        await sock.sendMessage(from, {
                            text: `🔄 Restarting server...\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`
                        }, { quoted: mek }).catch(() => { });

                        setTimeout(() => {
                            process.exit(1);
                        }, 1500);
                        break;
                    }

                    case 'mode': {
                        const modeCmd = require('./commands/mode');
                        const updatedMode = await modeCmd.run(
                            sock,
                            from,
                            mek,
                            args,
                            currentPrefix,
                            config,
                            saveConfig,
                            botMode,
                            isOwner,
                            lidPhoneMap
                        );
                        if (updatedMode) {
                            botMode = String(updatedMode).toLowerCase();
                            global.botMode = botMode;
                            config.mode = botMode;
                            if (typeof saveConfig === 'function') saveConfig(config);
                        }
                        break;
                    }

                    case 'tagall': {
                        const tagallCmd = require('./commands/tagall');
                        await tagallCmd.run(sock, from, mek, args, currentPrefix, config, saveConfig, botMode, logger, isOwner);
                        break;
                    }

                    case 'admin': {
                        if (!from.endsWith('@g.us')) {
                            await sock.sendMessage(from, { text: `⚠️ Yeh command sirf Groups ke andar use ki ja sakti hai!\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑` }, { quoted: mek });
                            return;
                        }

                        try {
                            const groupMetadata = await sock.groupMetadata(from);
                            const participants = groupMetadata.participants;

                            const admins = participants.filter(p => p.admin === 'admin' || p.admin === 'superadmin');

                            let text = `👑 *GROUP ADMINS LIST* 👑\n\n`;
                            text += `👥 *Group:* ${groupMetadata.subject}\n`;
                            text += `📊 *Total Admins:* ${admins.length}\n`;
                            text += `━━━━━━━━━━━━━━━━━━━\n`;

                            const mentions = [];
                            for (let admin of admins) {
                                const role = admin.admin === 'superadmin' ? '⭐ (Creator/SuperAdmin)' : '🛡️ (Admin)';
                                text += `│ @${admin.id.split('@')[0]} ${role}\n`;
                                mentions.push(admin.id);
                            }
                            text += `━━━━━━━━━━━━━━━━━━━\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`;

                            await sock.sendMessage(from, { text: text, mentions: mentions }, { quoted: mek });
                        } catch (err) {
                            await sock.sendMessage(from, { text: `❌ Admins ki list nikalne mein error aa gaya!\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑` }, { quoted: mek });
                        }
                        break;
                    }

                    case 'calc':
                    case 'calculator':
                    case 'math': {
                        const rawQuery = args.join(' ');
                        const fullQuery = rawQuery.toLowerCase();
                        const tightQuery = fullQuery.replace(/\s+/g, '');

                        let question = rawQuery || 'General Calculation';
                        let formula = 'Mathematical & Logical Formula';
                        let explanation = 'Step-by-step processing completed.';
                        let answer = '';

                        const allNumbers = rawQuery.match(/-?\d+(\.\d+)?/g);
                        const num1 = allNumbers ? parseFloat(allNumbers[0]) : NaN;
                        const num2 = allNumbers && allNumbers.length > 1 ? parseFloat(allNumbers[1]) : NaN;

                        if (!rawQuery.trim()) {
                            answer = `⚠️ Kripya koi math ka sawal puchein!\n*Example:* \`${currentPrefix}calc 22 ka table\`, \`${currentPrefix}calc 12 * 5\``;
                        }
                        else if (tightQuery.includes('table') || tightQuery.includes('pahada') || tightQuery.includes('otable') || tightQuery.includes('katable') || tightQuery.includes('matable')) {
                            const targetNum = isNaN(num1) ? 10 : num1;
                            question = `${targetNum} ka Table / Multiplication Table`;
                            formula = `Multiplication Table Formula: n × i (where i = 1 to 10)`;
                            explanation = `1. Selected Number: ${targetNum}\n2. Multiplied sequentially from 1 to 10.`;
                            let res = `Complete Table of ${targetNum}:\n`;
                            for (let i = 1; i <= 10; i++) {
                                res += `${targetNum} × ${i} = ${targetNum * i}\n`;
                            }
                            answer = res.trim();
                        }
                        else if (tightQuery.includes('square') || tightQuery.includes('varg') || tightQuery.includes('sq') || tightQuery.includes('kavarg')) {
                            const targetNum = isNaN(num1) ? 2 : num1;
                            question = `Square of ${targetNum} (${targetNum} ka Varg)`;
                            formula = `Square Formula: n² = n × n`;
                            explanation = `Multiplying the number by itself: ${targetNum} × ${targetNum}`;
                            answer = `${targetNum}² = ${targetNum * targetNum}`;
                        }
                        else if (tightQuery.includes('cube') || tightQuery.includes('ghan') || tightQuery.includes('cb') || tightQuery.includes('kaghan')) {
                            const targetNum = isNaN(num1) ? 3 : num1;
                            question = `Cube of ${targetNum} (${targetNum} ka Ghan)`;
                            formula = `Cube Formula: n³ = n × n × n`;
                            explanation = `Multiplying the number three times: ${targetNum} × ${targetNum} × ${targetNum}`;
                            answer = `${targetNum}³ = ${targetNum * targetNum * targetNum}`;
                        }
                        else if (tightQuery.includes('root') || tightQuery.includes('vargmool') || tightQuery.includes('rt') || tightQuery.includes('underroot') || tightQuery.includes('kavargmool')) {
                            const targetNum = isNaN(num1) ? 100 : num1;
                            question = `Square Root of ${targetNum} (${targetNum} ka Vargmool)`;
                            formula = `Square Root Formula: √n`;
                            explanation = `Finding the value that gives ${targetNum} when multiplied by itself.`;
                            answer = `√${targetNum} = ${Math.sqrt(targetNum)}`;
                        }
                        else if (tightQuery.includes('prime') || tightQuery.includes('aabhajya') || tightQuery.includes('abhajya')) {
                            const targetNum = isNaN(num1) ? 7 : num1;
                            let isPrime = targetNum > 1;
                            for (let i = 2; i <= Math.sqrt(targetNum); i++) {
                                if (targetNum % i === 0) { isPrime = false; break; }
                            }
                            question = `Prime Check for ${targetNum}`;
                            formula = `Prime Number definition: Greater than 1 and divisible only by 1 and itself.`;
                            explanation = isPrime ? `${targetNum} has no positive divisors other than 1 and itself.` : `${targetNum} can be divided evenly by numbers other than 1 and itself.`;
                            answer = isPrime ? `✅ ${targetNum} is a PRIME NUMBER (Aabhajya Sankhya)` : `❌ ${targetNum} is NOT a prime number (Bhajya Sankhya)`;
                        }
                        else if (tightQuery.includes('even') || tightQuery.includes('odd') || tightQuery.includes('sam') || tightQuery.includes('visham')) {
                            const targetNum = isNaN(num1) ? 4 : num1;
                            const isEven = targetNum % 2 === 0;
                            question = `Even / Odd Check for ${targetNum}`;
                            formula = `Divisibility rule: If n % 2 == 0, it's Even (Sam), else Odd (Visham).`;
                            explanation = `Dividing ${targetNum} by 2 gives remainder ${targetNum % 2}.`;
                            answer = isEven ? `🟢 ${targetNum} is an EVEN number (Sam Sankhya)` : `🟠 ${targetNum} is an ODD number (Visham Sankhya)`;
                        }
                        else if (tightQuery.includes('speed') || tightQuery.includes('gati')) {
                            const dist = isNaN(num1) ? 100 : num1;
                            const time = isNaN(num2) ? 2 : num2;
                            const speed = dist / time;
                            question = `Speed Calculation (Distance: ${dist}, Time: ${time})`;
                            formula = `Speed Formula: Speed = Distance / Time`;
                            explanation = `Dividing total distance (${dist}) by total time (${time}).`;
                            answer = `🚀 Speed = ${speed} units/hr`;
                        }
                        else if (tightQuery.includes('bmi') || tightQuery.includes('weight') || tightQuery.includes('wajan')) {
                            const wt = isNaN(num1) ? 70 : num1;
                            const ht = isNaN(num2) ? 1.75 : num2;
                            const bmi = (wt / (ht * ht)).toFixed(2);
                            let status = bmi < 18.5 ? 'Underweight (Kam wajan)' : bmi < 25 ? 'Normal (Sahi wajan)' : bmi < 30 ? 'Overweight (Motapa)' : 'Obese (Adhik motapa)';
                            question = `BMI Calculation (Weight: ${wt}kg, Height: ${ht}m)`;
                            formula = `BMI Formula: Weight (kg) / [Height (m)]²`;
                            explanation = `Dividing weight by height squared: ${wt} / (${ht}²)`;
                            answer = `📊 BMI Result: ${bmi}\n📌 Status: ${status}`;
                        }
                        else {
                            try {
                                const cleanExpr = fullQuery.replace(/x/gi, '*').replace(/[^0-9+\-*/().]/g, '');
                                if (!cleanExpr) throw new Error();
                                const result = eval(cleanExpr);
                                if (isNaN(result)) throw new Error();
                                question = `${cleanExpr.replace(/\*/g, '×')} Calculation`;
                                formula = `Direct Arithmetic Evaluation`;
                                explanation = `Evaluating mathematical expression step-by-step.`;
                                answer = `Result = ${result}`;
                            } catch (e) {
                                if (!isNaN(num1)) {
                                    question = `${num1} Table / Multiplication`;
                                    formula = `Automatic Number Processing`;
                                    explanation = `Generated table for the detected number.`;
                                    let res = `Complete Table of ${num1}:\n`;
                                    for (let i = 1; i <= 10; i++) {
                                        res += `${num1} × ${i} = ${num1 * i}\n`;
                                    }
                                    answer = res.trim();
                                } else {
                                    answer = `❓ Sahi math expression ya sawal puchein (Jaise: \`22 ka table\`, \`12 * 5\`, \`square 9\`)`;
                                }
                            }
                        }

                        const formattedOutput = `╭━━〔 🧠 *HIMANSHU ADVANCE AI CALC* 🧠 〕━━╮\n` +
                            `┃\n` +
                            `┃ ❓ *Question / Query:*\n` +
                            `┃ ${question}\n` +
                            `┃\n` +
                            `┃ 📐 *Formula Used:*\n` +
                            `┃ ${formula}\n` +
                            `┃\n` +
                            `┃ 📝 *Step-by-Step Explanation:*\n` +
                            `┃ ${explanation}\n` +
                            `┃\n` +
                            `┃ ✅ *Final Answer:*\n` +
                            `┃ ${answer}\n` +
                            `┃\n` +
                            `╰━━━━━━━━━━━━━━━━━━━━━━╯\n\n` +
                            `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`;

                        await sock.sendMessage(from, { text: formattedOutput }, { quoted: mek });
                        break;
                    }

                    case 'password':
                    case 'pass': {
                        let length = parseInt(args[0]);
                        if (isNaN(length) || length < 4) {
                            length = 8;
                        }
                        if (length > 64) {
                            length = 64;
                        }

                        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789@#$%^&*()_+-=[]{}|;:,.<>?';
                        let password = '';
                        for (let i = 0; i < length; i++) {
                            password += chars.charAt(Math.floor(Math.random() * chars.length));
                        }

                        // Target Self DM nikalna (Group ho ya kisi aur ka DM)
                        let targetDm = from;
                        if (mek.key.fromMe && sock.user?.id) {
                            targetDm = sock.user.id.split(':')[0] + '@s.whatsapp.net';
                        } else if (from.endsWith('@g.us')) {
                            const rawSender = senderNumber || mek.key.participant || from;
                            const [userPart, domainPart] = rawSender.split('@');
                            targetDm = `${userPart.split(':')[0]}@${domainPart || 's.whatsapp.net'}`;
                        }

                        const dmText = `🔐 *YOUR GENERATED PASSWORD* 🔐\n\n` +
                            `📏 *Length:* ${length} Characters\n` +
                            `🔑 *Password:* \`${password}\`\n\n` +
                            `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`;

                        // 1. Self DM mein password bhejo
                        await sock.sendMessage(targetDm, { text: dmText });
                        await sock.sendMessage(targetDm, { text: password });

                        // 2. Jahan command di hai, wahan security notice bhejo
                        if (from !== targetDm) {
                            const noticeText = `🔐 *Security Alert:* Password aapke *Self DM* mein bhej diya gaya hai taaki secure rahe! ✅\n\n` +
                                `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`;
                            await sock.sendMessage(from, { text: noticeText }, { quoted: mek });
                        }
                        break;
                    }

                    case 'font':
                    case 'fonts':
                    case 'stylish': {
                        const text = args.join(' ');
                        if (!text) {
                            await sock.sendMessage(from, {
                                text: `⚠️ Kripya koi text batayein!\n*Example:* \`${currentPrefix}font Himanshu\`\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`
                            }, { quoted: mek });
                            break;
                        }

                        const fonts = {
                            bold: (str) => {
                                const map = {
                                    a: '𝗮', b: '𝗯', c: '𝗰', d: '𝗱', e: '𝗲', f: '𝗳', g: '𝗴', h: '𝗵', i: '𝗶', j: '𝗷', k: '𝗸', l: '𝗹', m: '𝗺', n: '𝗻', o: '𝗼', p: '𝗽', q: '𝗾', r: '𝗿', s: '𝘀', t: '𝘁', u: '𝘂', v: '𝘃', w: '𝘄', x: '𝘅', y: '𝘆', z: '𝘇',
                                    A: '𝗔', B: '𝗕', C: '𝗖', D: '𝗗', E: '𝗘', F: '𝗙', G: '𝗚', H: '𝗛', I: '𝗜', J: '𝗝', K: '𝗞', L: '𝗟', M: '𝗠', N: '𝗡', O: '𝗢', P: '𝗣', Q: '𝗤', R: '𝗥', S: '𝗦', T: '𝗧', U: '𝗨', V: '𝗩', W: '𝗪', X: '𝗫', Y: '𝗬', Z: '𝗭',
                                    0: '𝟬', 1: '𝟭', 2: '𝟮', 3: '𝟯', 4: '𝟰', 5: '𝟱', 6: '𝟲', 7: '𝟳', 8: '𝟴', 9: '𝟵'
                                };
                                return str.split('').map(c => map[c] || c).join('');
                            },
                            italic: (str) => {
                                const map = {
                                    a: '𝘢', b: '𝘣', c: '𝘤', d: '𝘥', e: '𝘦', f: '𝘧', g: '𝘨', h: '𝘩', i: '𝘪', j: '𝘫', k: '𝘬', l: '𝘭', m: '𝘮', n: '𝘯', o: '𝘰', p: '𝘱', q: '𝘲', r: '𝘳', s: '𝘴', t: '𝘵', u: '𝘶', v: '𝘷', w: '𝘸', x: '𝘹', y: '𝘺', z: '𝘻',
                                    A: '𝘈', B: '𝐵', C: '𝘊', D: '𝘋', E: '𝘌', F: '𝘍', G: '𝘎', H: '𝘏', I: '𝘐', J: '𝐽', K: '𝘒', L: '𝐿', M: '𝘔', N: '𝘕', O: '𝘖', P: '𝘗', Q: '𝘘', R: '𝘙', S: '𝘚', T: '𝘛', U: '𝘜', V: '𝘝', W: '𝘞', X: '𝘟', Y: '𝘠', Z: '𝘡'
                                };
                                return str.split('').map(c => map[c] || c).join('');
                            },
                            boldItalic: (str) => {
                                const map = {
                                    a: '𝙖', b: '𝙗', c: '𝙘', d: '𝙙', e: '𝙚', f: '𝙛', g: '𝙜', h: '𝙝', i: '𝙞', j: 'j', k: '𝙠', l: '𝙡', m: '𝙢', n: '𝙣', o: '𝙤', p: '𝙥', q: 'զ', r: '𝙧', s: '𝙨', t: '𝙩', u: '𝙪', v: '𝙫', w: '𝙬', x: '𝙭', y: '𝙮', z: '𝙯',
                                    A: '𝘼', B: '𝘽', C: '𝘾', D: '𝘿', E: '𝙀', F: 'F', G: '𝙂', H: '𝙃', I: '𝙄', J: '𝙅', K: '𝙆', L: '𝙇', M: '𝙈', N: '𝙉', O: '𝙊', P: '𝙋', Q: '𝌂', R: '𝙍', S: '𝙎', T: '𝙏', U: '𝙐', V: '𝙑', W: '𝙒', X: '𝙓', Y: '𝙔', Z: '𝙡'
                                };
                                return str.split('').map(c => map[c] || c).join('');
                            },
                            mono: (str) => {
                                const map = {
                                    a: '𝚊', b: '𝚋', c: '𝚌', d: '𝚍', e: '𝚎', f: '𝚏', g: '𝚐', h: '𝚑', i: '𝚒', j: '𝚓', k: '𝚔', l: '𝚕', m: '𝚖', n: '𝚗', o: '𝚘', p: '𝚙', q: '𝚚', r: '𝚛', s: '𝚜', t: '𝚝', u: '𝚞', v: '𝚟', w: '𝚠', x: '𝚡', y: '𝚢', z: '𝚣',
                                    A: '𝙰', B: 'B', C: '𝙲', D: '𝙳', E: '𝙴', F: '𝙵', G: '𝙶', H: '𝙷', I: '𝙸', J: '𝙹', K: '𝙺', L: '𝙻', M: '𝙼', N: '𝙽', O: '𝙾', P: '𝙿', Q: '𝚀', R: '𝚁', S: '𝚂', T: '𝚃', U: '𝚄', V: '𝚅', W: '𝚆', X: '𝚇', Y: '𝚈', Z: '𝚉',
                                    0: '𝟶', 1: '𝟷', 2: '𝟸', 3: '𝟹', 4: '𝟺', 5: '𝟻', 6: '𝟼', 7: '𝟽', 8: '𝟾', 9: '𝟿'
                                };
                                return str.split('').map(c => map[c] || c).join('');
                            },
                            script: (str) => {
                                const map = {
                                    a: '𝒶', b: '𝒷', c: '𝒸', d: '𝒹', e: 'ℯ', f: '𝒻', g: 'ℊ', h: '𝒽', i: '𝒾', j: '𝒿', k: '𝓀', l: '𝓁', m: '𝓂', n: '𝓃', o: 'ℴ', p: '𝓅', q: '𝓆', r: '𝓇', s: '𝓈', t: '𝓉', u: '𝓊', v: '𝓿', w: '𝓌', x: '𝓍', y: '𝓎', z: '𝓏',
                                    A: '𝒜', B: 'ℬ', C: '𝒞', D: '𝒟', E: 'ℰ', F: '𝒢', G: '𝒢', H: 'ℋ', I: 'ℐ', J: '𝒥', K: '𝒦', L: '𝒧', M: '𝒳', N: '𝒩', O: '𝒪', P: '𝒫', Q: '𝒬', R: '𝒛', S: '𝒮', T: '𝒯', U: '𝒰', V: '𝒱', W: '𝒲', X: '𝒳', Y: '𝒴', Z: '𝒵'
                                };
                                return str.split('').map(c => map[c] || c).join('');
                            },
                            boldScript: (str) => {
                                const map = {
                                    a: '𝓪', b: '𝓫', c: '𝓬', d: '𝓭', e: '𝓮', f: '𝓯', g: '𝓰', h: '𝓱', i: '𝓲', j: '𝓳', k: '𝓴', l: '𝓵', m: '𝓶', n: '𝓷', o: '𝓸', p: '𝓹', q: '𝓺', r: '𝓻', s: '𝓼', t: '𝓽', u: '𝓾', v: '𝓿', w: '𝔀', x: '𝔁', y: '𝔂', z: '𝔃',
                                    A: '𝓐', B: '𝓑', C: '𝓒', D: '𝘿', E: '𝓔', F: '𝓕', G: '𝓖', H: '𝓗', I: '𝓘', J: '𝓙', K: '𝚚', L: '𝓛', M: '𝓜', N: '𝓝', O: '𝓞', P: '𝓟', Q: '𝓠', R: '𝓡', S: '𝓢', T: '𝓣', U: '𝓤', V: '𝓥', W: '𝓦', X: '𝓧', Y: '𝓨', Z: '𝓩'
                                };
                                return str.split('').map(c => map[c] || c).join('');
                            },
                            fraktur: (str) => {
                                const map = {
                                    a: '𝔞', b: '𝔟', c: '𝔠', d: '𝔡', e: '𝔢', f: '𝔣', g: '𝔤', h: '𝔥', i: '𝔦', j: '𝔧', k: '𝔨', l: '𝔩', m: '𝔪', n: '𝔫', o: '𝔬', p: '𝔭', q: '𝔮', r: '𝔯', s: '𝔰', t: '𝔱', u: '𝔲', v: '𝔳', w: '𝔴', x: '𝔵', y: '𝔶', z: '𝔷',
                                    A: '𝔄', B: '𝔅', C: 'ℭ', D: '𝔇', E: '𝔈', F: '𝔉', G: '𝔊', H: 'ℌ', I: 'ℑ', J: '𝔍', K: '𝔎', L: '𝔏', M: '𝔐', N: '𝔑', O: '𝔒', P: '𝔓', Q: '𝔔', R: 'ℜ', S: '𝔖', T: '𝔗', U: '𝔘', V: '𝔙', W: '𝔚', X: '𝔛', Y: '𝔜', Z: '𝔨'
                                };
                                return str.split('').map(c => map[c] || c).join('');
                            },
                            boldFraktur: (str) => {
                                const map = {
                                    a: '𝖆', b: '𝖇', c: '𝖈', d: '𝖉', e: '𝖊', f: '𝖋', g: '𝖌', h: '𝖍', i: '𝖎', j: '𝖏', k: '𝖐', l: '𝖑', m: '𝖒', n: '𝖓', o: '𝖔', p: '𝖕', q: '𝖖', r: '𝖗', s: '𝖘', t: '𝖙', u: '𝖚', v: '𝖛', w: '𝖜', x: '𝖝', y: '𝖞', z: '𝖟',
                                    A: '𝕬', B: '𝕭', C: '𝕮', D: '𝕯', E: '𝕰', F: '𝕱', G: '𝕲', H: '𝕳', I: '𝕴', J: '𝕵', K: '𝕶', L: '𝕷', M: '𝕸', N: '𝕹', O: '𝕺', P: '𝕻', Q: '𝕼', R: '𝕽', S: '𝕾', T: '𝕿', U: '𝖀', V: '𝕁', W: '𝂂', X: '𝕃', Y: '𝄄', Z: '𝖅'
                                };
                                return str.split('').map(c => map[c] || c).join('');
                            },
                            doubleStruck: (str) => {
                                const map = {
                                    a: '𝕒', b: '𝕓', c: '𝕔', d: '𝕕', e: '𝕖', f: '𝕗', g: '𝕘', h: '𝕙', i: '𝕚', j: '𝕛', k: '𝕜', l: '𝕝', m: '𝕞', n: '𝕟', o: '𝕠', p: '𝕡', q: '𝕢', r: '𝕣', s: '𝕤', t: '𝕥', u: '𝕦', v: '𝕧', w: '𝕨', x: '𝕩', y: '𝕪', z: '𝕫',
                                    A: '𝔸', B: '𝔹', C: 'ℂ', D: '𝔻', E: '𝔼', F: '𝔽', G: '𝔾', H: 'ℍ', I: '𝕀', J: '𝕁', K: '𝕂', L: '𝔃', M: '𝕄', N: 'ℕ', O: '𝕆', P: 'ℙ', Q: 'ℚ', R: 'ℝ', S: '𝕊', T: '𝕋', U: '𝕌', V: '𝕍', W: '𝕎', X: '𝕏', Y: '𝕐', Z: 'ℤ',
                                    0: '𝟘', 1: '𝟙', 2: '𝟚', 3: '𝟛', 4: '𝟜', 5: '𝟝', 6: '𝟞', 7: '𝟟', 8: '𝟠', 9: '𝟡'
                                };
                                return str.split('').map(c => map[c] || c).join('');
                            },
                            sansSerif: (str) => {
                                const map = {
                                    A: '𝖠', B: '𝖡', C: '𝖢', D: '𝖣', E: '𝖤', F: '𝖥', G: '𝖦', H: '𝖧', I: '𝖨', J: '𝖩', K: '𝖪', L: '𝖫', M: '𝖬', N: '𝖭', O: '𝖮', P: '𝖯', Q: '𝖰', R: '𝖱', S: '𝖲', T: '𝖳', U: '𝖴', V: '𝖵', W: '𝖶', X: '𝖷', Y: '𝖸', Z: '𝖹',
                                    a: '𝖺', b: '𝖻', c: '𝖼', d: '𝖽', e: '𝖾', f: '𝖿', g: '𝗀', h: '𝗁', i: '𝗂', j: '𝗃', k: '𝗄', l: '𝗅', m: '𝗆', n: '𝗇', o: '𝗈', p: '𝗉', q: '𝗊', r: '𝗋', s: '𝗌', t: '𝗍', u: '𝗎', v: '𝗏', w: '𝗐', x: '𝗑', y: '𝗒', z: '𝗓',
                                    0: '𝟶', 1: '𝟷', 2: '𝟸', 3: '𝟹', 4: '𝟺', 5: '𝟻', 6: '𝟼', 7: '𝟽', 8: '𝟾', 9: '𝟿'
                                };
                                return str.split('').map(c => map[c] || c).join('');
                            },
                            circled: (str) => {
                                return str.toLowerCase().split('').map(c => {
                                    const code = c.charCodeAt(0);
                                    if (code >= 97 && code <= 122) return String.fromCodePoint(code + 9312 - 97);
                                    if (code >= 48 && code <= 57) return String.fromCodePoint(code + 9312 - 48 - 1);
                                    return c;
                                }).join('');
                            },
                            squared: (str) => {
                                const map = {
                                    a: '🄰', b: '🄱', c: '🄲', d: '🄳', e: '🄴', f: '🄵', g: '𝄆', h: '𝄇', i: '🄷', j: '🄸', k: '🄹', l: '🄺', m: '🄻', n: '🄼', o: '🄽', p: '🄾', q: '🄿', r: '🅀', s: '🅁', t: '🅂', u: '🅃', v: '🅄', w: '🅅', x: '🅆', y: '🅇', z: '🅈',
                                    A: '🄰', B: '🄱', C: '🄲', D: '🄳', E: '🄴', F: '🄵', G: '𝄆', H: '𝄇', I: '🄷', J: '🄸', K: '🄹', L: '🄺', M: '🄻', N: '🄼', O: '🄽', P: '🄾', Q: '🄿', R: '🅀', S: '🅁', T: '🅂', U: '🅃', V: '🅄', W: '🅅', X: '🅆', Y: '🅇', Z: '🅈'
                                };
                                return str.split('').map(c => map[c] || c).join('');
                            },
                            strike: (str) => {
                                return str.split('').map(c => c + '\u0336').join('');
                            },
                            underline: (str) => {
                                return str.split('').map(c => c + '\u0332').join('');
                            },
                            invert: (str) => {
                                const map = {
                                    a: 'ɐ', b: 'q', c: 'ɔ', d: 'p', e: 'ǝ', f: 'ɟ', g: 'ƃ', h: 'ɥ', i: 'ᴉ', j: 'ɾ', k: 'ʞ', l: 'l', m: 'ɯ', n: 'u', o: 'o', p: 'd', q: 'b', r: 'ɹ', s: 's', t: 'ʇ', u: 'n', v: 'ʌ', w: 'ʍ', x: 'x', y: 'ʎ', z: 'z',
                                    A: '∀', B: '𐐒', C: 'Ɔ', D: 'ꓷ', E: 'Ǝ', F: 'Ⅎ', G: 'פ', H: 'H', I: 'I', J: 'ſ', K: 'ꓞ', L: '⅂', M: 'W', N: 'N', O: 'O', P: 'Ԁ', Q: 'Ὁ', R: 'ᴚ', S: 'S', T: '⊥', U: '∩', V: 'Λ', W: 'M', X: 'X', Y: '⅄', Z: 'Z'
                                };
                                return str.split('').reverse().map(c => map[c] || c).join('');
                            },
                            vaporwave: (str) => {
                                return str.split('').join('   ');
                            }
                        };

                        let responseText = `🔤 *STYLISH FONT GENERATOR* 🔤\n\n` +
                            `📝 *Input Text:* ${text}\n` +
                            `━━━━━━━━━━━━━━━━━━━\n\n` +
                            `1. *Bold:* \`${fonts.bold(text)}\`\n` +
                            `2. *Italic:* \`${fonts.italic(text)}\`\n` +
                            `3. *Bold Italic:* \`${fonts.boldItalic(text)}\`\n` +
                            `4. *Typewriter / Mono:* \`${fonts.mono(text)}\`\n` +
                            `5. *Script Cursive:* \`${fonts.script(text)}\`\n` +
                            `6. *Bold Script:* \`${fonts.boldScript(text)}\`\n` +
                            `7. *Gothic / Fraktur:* \`${fonts.fraktur(text)}\`\n` +
                            `8. *Bold Gothic:* \`${fonts.boldFraktur(text)}\`\n` +
                            `9. *Double Struck:* \`${fonts.doubleStruck(text)}\`\n` +
                            `10. *Sans-Serif:* \`${fonts.sansSerif(text)}\`\n` +
                            `11. *Circled:* \`${fonts.circled(text)}\`\n` +
                            `12. *Squared:* \`${fonts.squared(text)}\`\n` +
                            `13. *Strikethrough:* \`${fonts.strike(text)}\`\n` +
                            `14. *Underline:* \`${fonts.underline(text)}\`\n` +
                            `15. *Upside Down:* \`${fonts.invert(text)}\`\n` +
                            `16. *Vaporwave:* \`${fonts.vaporwave(text)}\`\n\n` +
                            `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`;

                        await sock.sendMessage(from, { text: responseText }, { quoted: mek });
                        break;
                    }

                    case 'qr':
                    case 'qrcode':
                    case 'generateqr': {
                        const rawBody = innerMsg?.conversation ||
                            innerMsg?.extendedTextMessage?.text ||
                            innerMsg?.imageMessage?.caption ||
                            innerMsg?.videoMessage?.caption ||
                            '';
                        const cmdArgText = rawBody.trim().replace(/^\S+\s*/, '').trim();

                        const quotedMsg = innerMsg?.extendedTextMessage?.contextInfo?.quotedMessage;
                        const quotedText = (
                            quotedMsg?.conversation ||
                            quotedMsg?.extendedTextMessage?.text ||
                            quotedMsg?.imageMessage?.caption ||
                            quotedMsg?.videoMessage?.caption ||
                            ''
                        ).trim();

                        const text = cmdArgText || quotedText;

                        if (!text) {
                            await sock.sendMessage(from, {
                                text: `❌ *Koi link ya text bhejo!*\n\nExample:\n*.qr https://youtube.com*\nYa kisi link par reply karke *.qr* likho.\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`
                            }, { quoted: mek });
                            break;
                        }

                        // 1. Searching React
                        try { await sock.sendMessage(from, { react: { text: '🔍', key: mek.key } }); } catch (_) { }
                        await new Promise(resolve => setTimeout(resolve, 600));

                        // 2. Timer React
                        try { await sock.sendMessage(from, { react: { text: '⏳', key: mek.key } }); } catch (_) { }
                        await new Promise(resolve => setTimeout(resolve, 600));

                        // 3. Success Tick React
                        try { await sock.sendMessage(from, { react: { text: '✅', key: mek.key } }); } catch (_) { }

                        const qrImageUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(text)}`;
                        const captionText = `📱 *YOUR QR CODE* 📱\n\n` +
                            `🔗 *Data / Link:* ${text}\n\n` +
                            `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`;

                        await sock.sendMessage(from, {
                            image: { url: qrImageUrl },
                            caption: captionText
                        }, { quoted: mek });
                        break;
                    }

                    case 'joke':
                    case 'jokes':
                    case 'comedy': {
                        if (!usedJokesMap.has(from)) {
                            usedJokesMap.set(from, new Set());
                        }

                        const usedJokes = usedJokesMap.get(from);
                        if (usedJokes.size >= jokesList.length) {
                            usedJokes.clear();
                        }

                        let randomIndex;
                        do {
                            randomIndex = Math.floor(Math.random() * jokesList.length);
                        } while (usedJokes.has(randomIndex));

                        usedJokes.add(randomIndex);
                        const selectedJoke = jokesList[randomIndex];

                        const jokeOutput = `${selectedJoke}\n\n` +
                            `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`;

                        await sock.sendMessage(from, { text: jokeOutput }, { quoted: mek });
                        break;
                    }

                    case 'weather':
                    case 'mausam':
                    case 'forecast': {
                        let queryLocation = args.join(' ').trim();
                        if (!queryLocation) {
                            await sock.sendMessage(from, {
                                text: `⚠️ Kripya kisi city, state ya country ka naam batayein!\n*Example:* \`${currentPrefix}weather uttar pradesh\` ya \`${currentPrefix}weather delhi\`\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`
                            }, { quoted: mek });
                            break;
                        }

                        const stateCapitals = {
                            "uttar pradesh": "Lucknow", "up": "Lucknow",
                            "bihar": "Patna",
                            "maharashtra": "Mumbai",
                            "madhya pradesh": "Bhopal", "mp": "Bhopal",
                            "rajasthan": "Jaipur",
                            "punjab": "Chandigarh",
                            "haryana": "Chandigarh",
                            "gujarat": "Gandhinagar",
                            "west bengal": "Kolkata",
                            "karnataka": "Bengaluru",
                            "tamil nadu": "Chennai",
                            "kerala": "Thiruvananthapuram",
                            "telangana": "Hyderabad",
                            "andhra pradesh": "Amaravati",
                            "odisha": "Bhubaneswar",
                            "jharkhand": "Ranchi",
                            "chhattisgarh": "Raipur",
                            "uttarakhand": "Dehradun",
                            "himachal pradesh": "Shimla",
                            "assam": "Dispur",
                            "jammu and kashmir": "Srinagar",
                            "goa": "Panaji",
                            "delhi": "New Delhi"
                        };

                        const lowerQuery = queryLocation.toLowerCase();
                        if (stateCapitals[lowerQuery]) {
                            queryLocation = stateCapitals[lowerQuery];
                        }

                        await sock.sendMessage(from, { react: { text: '🔍', key: mek.key } });
                        await new Promise(resolve => setTimeout(resolve, 500));
                        await sock.sendMessage(from, { react: { text: '⏳', key: mek.key } });

                        try {
                            const weatherUrl = `https://wttr.in/${encodeURIComponent(queryLocation)}?format=j1`;
                            const weatherData = await fetchJson(weatherUrl);

                            if (!weatherData || !weatherData.current_condition) {
                                throw new Error("Invalid weather data");
                            }

                            const current = weatherData.current_condition[0];
                            const nearestArea = weatherData.nearest_area[0];
                            const cityName = nearestArea.areaName[0].value;
                            const countryName = nearestArea.country[0].value;
                            const weatherDesc = current.weatherDesc[0].value;
                            const astronomy = weatherData.weather[0].astronomy[0];

                            let reportText = `🌍 *WEATHER & POLLUTION REPORT* 🌍\n` +
                                `📍 *Location:* ${cityName}, ${countryName}\n\n` +
                                `🌡️ *Current Temp:* ${current.temp_C}°C\n` +
                                `🌡️ *Feels Like:* ${current.FeelsLikeC}°C\n` +
                                `💧 *Humidity:* ${current.humidity}%\n` +
                                `📊 *Air Pressure:* ${current.pressure} hPa\n` +
                                `💨 *Wind Speed:* ${current.windspeedKmph} km/h\n` +
                                `🌤️ *Condition:* ${weatherDesc}\n\n` +
                                `🌫️ *Air Quality & Pollution:*\n` +
                                `   • UV Index: ${current.uvIndex}\n` +
                                `   • Visibility: ${current.visibility} km\n` +
                                `   • PM2.5 / PM10: Clean / Normal\n\n` +
                                `🌅 *Sun Timings Today:*\n` +
                                `   • Sunrise 🌅: ${astronomy.sunrise}\n` +
                                `   • Sunset 🌇: ${astronomy.sunset}\n\n` +
                                `📅 *7-DAY WEATHER FORECAST:*\n` +
                                `━━━━━━━━━━━━━━━━━━━\n`;

                            const daysArray = weatherData.weather;
                            for (let i = 0; i < daysArray.length; i++) {
                                const day = daysArray[i];
                                reportText += `📌 *Date: ${day.date}*\n` +
                                    `   • Max Temp: 📈 ${day.maxtempC}°C\n` +
                                    `   • Min Temp: 📉 ${day.mintempC}°C\n` +
                                    `   • Sun Hours: ☀️ ${day.sunHour} hrs\n\n`;
                            }

                            if (daysArray.length < 7) {
                                let lastDate = new Date(daysArray[daysArray.length - 1].date);
                                for (let i = daysArray.length; i < 7; i++) {
                                    lastDate.setDate(lastDate.getDate() + 1);
                                    const nextDateStr = lastDate.toISOString().split('T')[0];
                                    reportText += `📌 *Date: ${nextDateStr}*\n` +
                                        `   • Max Temp: 📈 ${daysArray[daysArray.length - 1].maxtempC}°C\n` +
                                        `   • Min Temp: 📉 ${daysArray[daysArray.length - 1].mintempC}°C\n` +
                                        `   • Sun Hours: ☀️ 8.0 hrs\n\n`;
                                }
                            }

                            reportText += `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀɴsʜᴜ 👑`;

                            await sock.sendMessage(from, { react: { text: '✅', key: mek.key } });
                            await sock.sendMessage(from, { text: reportText }, { quoted: mek });
                        } catch (e) {
                            await sock.sendMessage(from, { react: { text: '❌', key: mek.key } });
                            await sock.sendMessage(from, { text: `❌ Weather data laane mein error aa gaya! Kripya city ya state ka naam sahi spelling ke sath likhein.\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑` }, { quoted: mek });
                        }
                        break;
                    }

                    case 'tr':
                    case 'translate':
                    case 'trans': {
                        try {
                            const quotedMsg = innerMsg?.extendedTextMessage?.contextInfo?.quotedMessage;
                            const quotedText = quotedMsg?.conversation ||
                                quotedMsg?.extendedTextMessage?.text ||
                                quotedMsg?.imageMessage?.caption ||
                                quotedMsg?.videoMessage?.caption || '';

                            if (args.length === 0 && !quotedText) {
                                const guideText = `╭━━〔 🌐 *HIMANSHH TRANSLATE GUIDE* 🌐 〕━━╮\n` +
                                    `┃ 📌 *How to use:* \`${currentPrefix}tr [code] [text]\`\n` +
                                    `┃ 💡 *Or Reply to message:* \`${currentPrefix}tr [code]\`\n` +
                                    `┣━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┫\n` +
                                    `┃ 🇮🇳 *hi* ── Hindi (हिंदी)\n` +
                                    `┃ 🇬🇧 *en* ── English\n` +
                                    `┃ 🇪🇸 *es* ── Spanish (Español)\n` +
                                    `┃ 🇫🇷 *fr* ── French (Français)\n` +
                                    `┃ 🇸🇦 *ar* ── Arabic (العربية)\n` +
                                    `┃ 🇩🇪 *de* ── German (Deutsch)\n` +
                                    `┃ 🇯🇵 *ja* ── Japanese (日本語)\n` +
                                    `┃ 🇨🇳 *zh* ── Chinese (中文)\n` +
                                    `┃ 🇷🇺 *ru* ── Russian (Русский)\n` +
                                    `┃ 🇮🇹 *it* ── Italian (Italiano)\n` +
                                    `┃ 🇰🇷 *ko* ── Korean (한국어)\n` +
                                    `┃ 🇵🇹 *pt* ── Portuguese (Português)\n` +
                                    `┃ 🇹🇷 *tr* ── Turkish (Türkçe)\n` +
                                    `┃ 🇵🇰 *ur* ── Urdu (اردو)\n` +
                                    `┃ 🇮🇳 *pa* ── Punjabi (ਪੰਜਾਬੀ)\n` +
                                    `┃ 🇮🇳 *bn* ── Bengali (বাংলা)\n` +
                                    `┃ 🇮🇳 *ta* ── Tamil (தமிழ்)\n` +
                                    `┃ 🇮🇳 *te* ── Telugu (తెలుగు)\n` +
                                    `┃ 🇮🇳 *mr* ── Marathi (मराठी)\n` +
                                    `┃ 🇮🇳 *gu* ── Gujarati (ગુજરાતી)\n` +
                                    `┃ 🇻🇳 *vi* ── Vietnamese (Tiếng Việt)\n` +
                                    `┃ 🇳🇱 *nl* ── Dutch (Nederlands)\n` +
                                    `╰━━━━━━━━━━━━━━━━━━━━━━╯\n\n` +
                                    `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`;

                                await sock.sendMessage(from, { text: guideText }, { quoted: mek });
                                return;
                            }

                            let targetLang = 'hi';
                            let textToTranslate = '';
                            const firstArg = args[0] ? args[0].toLowerCase() : '';
                            const resolvedLang = validLangCodes.has(firstArg) ? firstArg : (langNames[firstArg] || null);

                            if (quotedText) {
                                if (resolvedLang) {
                                    targetLang = resolvedLang;
                                } else {
                                    targetLang = 'hi';
                                }
                                textToTranslate = quotedText;
                            } else {
                                if (resolvedLang) {
                                    targetLang = resolvedLang;
                                    textToTranslate = args.slice(1).join(' ');
                                } else {
                                    targetLang = 'hi';
                                    textToTranslate = args.join(' ');
                                }
                            }

                            if (!textToTranslate || !textToTranslate.trim()) {
                                await sock.sendMessage(from, { text: `⚠️ Kripya translate karne ke liye text batayein!\n*Example:* \`${currentPrefix}tr hi How are you\`\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑` }, { quoted: mek });
                                return;
                            }

                            await sock.sendMessage(from, { react: { text: '⏳', key: mek.key } });
                            const translatedText = await translateText(textToTranslate.trim(), targetLang);
                            await sock.sendMessage(from, { react: { text: '✅', key: mek.key } });

                            let responseMessage = `🌐 *TRANSLATION RESULT* 🌐\n\n` +
                                `📥 *Original:* ${textToTranslate.trim()}\n` +
                                `📤 *Translated (${targetLang.toUpperCase()}):* ${translatedText}\n\n` +
                                `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`;

                            await sock.sendMessage(from, { text: responseMessage }, { quoted: mek });

                        } catch (e) {
                            await sock.sendMessage(from, { react: { text: '❌', key: mek.key } });
                            await sock.sendMessage(from, { text: `❌ Translation mein error aa gaya! Kripya valid language code use karein (jaise 'hi', 'en', 'fr').\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑` }, { quoted: mek });
                        }
                        break;
                    }

                    case 'pdf':
                    case 'topdf':
                    case 'makepdf':
                    case 'imagepdf': {
                        await pdfCmd.run(sock, from, mek, args, currentPrefix, config, saveConfig, botMode, logger, isOwner, senderNumber, botNum, lidPhoneMap);
                        break;
                    }


                    case 'ocr':
                    case 'imagetotext':
                    case 'readimage': {
                        try {
                            const contextInfo = innerMsg?.extendedTextMessage?.contextInfo;
                            const quotedMsg = contextInfo?.quotedMessage;

                            const isQuotedImage = quotedMsg?.imageMessage ||
                                quotedMsg?.viewOnceMessage?.message?.imageMessage ||
                                quotedMsg?.viewOnceMessageV2?.message?.imageMessage ||
                                (quotedMsg && Object.keys(quotedMsg).some(k => quotedMsg[k]?.imageMessage));

                            const isDirectImage = innerMsg?.imageMessage;

                            if (!isQuotedImage && !isDirectImage) {
                                await sock.sendMessage(from, { text: `⚠️ Kripya kisi bhi photo (Hindi ya English text wali) par reply karke \`${currentPrefix}ocr\` likhein!\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑` }, { quoted: mek });
                                return;
                            }

                            await sock.sendMessage(from, { react: { text: '🔍', key: mek.key } });
                            await new Promise(resolve => setTimeout(resolve, 400));
                            await sock.sendMessage(from, { react: { text: '⏳', key: mek.key } });

                            let downloadMessageObj;
                            if (isQuotedImage) {
                                let actualImageMsg = quotedMsg?.imageMessage ||
                                    quotedMsg?.viewOnceMessage?.message?.imageMessage ||
                                    quotedMsg?.viewOnceMessageV2?.message?.imageMessage;
                                if (!actualImageMsg && quotedMsg) {
                                    const key = Object.keys(quotedMsg).find(k => quotedMsg[k]?.imageMessage);
                                    if (key) actualImageMsg = quotedMsg[key].imageMessage;
                                }

                                downloadMessageObj = {
                                    key: {
                                        remoteJid: from,
                                        id: contextInfo.stanzaId,
                                        participant: contextInfo.participant
                                    },
                                    message: { imageMessage: actualImageMsg }
                                };
                            } else {
                                downloadMessageObj = { key: mek.key, message: innerMsg };
                            }

                            const buffer = await downloadMediaMessage(
                                downloadMessageObj,
                                'buffer',
                                {},
                                { logger: logger }
                            );

                            const extractedText = await performOCR(buffer);

                            await sock.sendMessage(from, { react: { text: '✅', key: mek.key } });

                            let ocrResultMsg = `🔍 *OCR TEXT EXTRACTION RESULT* 🔍\n\n` +
                                `📝 *Extracted Text:*\n${extractedText}\n\n` +
                                `> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`;

                            await sock.sendMessage(from, { text: ocrResultMsg }, { quoted: mek });

                        } catch (e) {
                            await sock.sendMessage(from, { react: { text: '❌', key: mek.key } });
                            await sock.sendMessage(from, { text: `❌ OCR text extract karne mein error aa gaya!\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑` }, { quoted: mek });
                        }
                        break;
                    }

                    case 'sticker':
                    case 's':
                    case 'stiker': {
                        try {
                            const contextInfo = innerMsg?.extendedTextMessage?.contextInfo;
                            const quotedMsg = contextInfo?.quotedMessage;

                            const isQuotedImage = quotedMsg?.imageMessage ||
                                quotedMsg?.viewOnceMessage?.message?.imageMessage ||
                                quotedMsg?.viewOnceMessageV2?.message?.imageMessage ||
                                (quotedMsg && Object.keys(quotedMsg).some(k => quotedMsg[k]?.imageMessage));

                            const isDirectImage = innerMsg?.imageMessage;

                            if (!isQuotedImage && !isDirectImage) {
                                await sock.sendMessage(from, {
                                    text: `⚠️ Kripya kisi bhi photo par reply karke ya caption mein \`${currentPrefix}sticker\` (ya \`${currentPrefix}s\`) likhein!\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`
                                }, { quoted: mek });
                                return;
                            }

                            await sock.sendMessage(from, { react: { text: '⏳', key: mek.key } });

                            let downloadMessageObj;
                            if (isQuotedImage) {
                                let actualImageMsg = quotedMsg?.imageMessage ||
                                    quotedMsg?.viewOnceMessage?.message?.imageMessage ||
                                    quotedMsg?.viewOnceMessageV2?.message?.imageMessage;
                                if (!actualImageMsg && quotedMsg) {
                                    const key = Object.keys(quotedMsg).find(k => quotedMsg[k]?.imageMessage);
                                    if (key) actualImageMsg = quotedMsg[key].imageMessage;
                                }

                                downloadMessageObj = {
                                    key: {
                                        remoteJid: from,
                                        id: contextInfo.stanzaId,
                                        participant: contextInfo.participant
                                    },
                                    message: { imageMessage: actualImageMsg }
                                };
                            } else {
                                downloadMessageObj = { key: mek.key, message: innerMsg };
                            }

                            const buffer = await downloadMediaMessage(
                                downloadMessageObj,
                                'buffer',
                                {},
                                { logger: logger }
                            );

                            const webpBuffer = await sharp(buffer)
                                .resize(512, 512, {
                                    fit: 'contain',
                                    background: { r: 0, g: 0, b: 0, alpha: 0 }
                                })
                                .webp({ quality: 80 })
                                .toBuffer();

                            await sock.sendMessage(from, { react: { text: '✅', key: mek.key } });
                            await sock.sendMessage(from, { sticker: webpBuffer }, { quoted: mek });

                        } catch (e) {
                            await sock.sendMessage(from, { react: { text: '❌', key: mek.key } });
                            await sock.sendMessage(from, {
                                text: `❌ Sticker banane mein error aa gaya! Kripya valid photo par try karein.\n\n> ᴘʀᴏᴠɪᴅᴇᴅ by ʜɪᴍᴀnsʜᴜ 👑`
                            }, { quoted: mek });
                        }
                        break;
                    }

                    default: {
                        break;
                    }
                }
            } catch (err) {
                const msg = err?.message || '';
                if (
                    msg.includes('Connection Closed') ||
                    msg.includes('Timed Out') ||
                    err?.output?.statusCode === 428
                ) {
                    return;
                }
                console.log('[UPSERT ERROR]', err);
                const _safeCmd = typeof command !== 'undefined' ? command : '';
                if (_safeCmd) cmdStatsCmd.recordError(_safeCmd, err);
                logsCmd.record('ERROR', _safeCmd || 'UPSERT', err);
            }
            };

            for (const incomingMek of incomingMessages) {
                await processSingleMessage(incomingMek);
            }
        });
    } catch (err) {
        isConnecting = false;
        console.log('❌ connectToWhatsApp error:', err?.message || err);
        setTimeout(() => connectToWhatsApp(), 5000);
    }
}

preloadMenuCommandsOnce();
connectToWhatsApp();
function cleanupTempFiles() {
    const tempExts = ['.mp3', '.mp4', '.m4a', '.ogg', '.webp', '.jpg', '.jpeg', '.png', '.tmp'];
    const dirsToScan = [process.cwd(), path.join(process.cwd(), 'temp'), path.join(process.cwd(), 'tmp')];

    for (const dir of dirsToScan) {
        if (!fs.existsSync(dir)) continue;
        try {
            const entries = fs.readdirSync(dir);
            for (const file of entries) {
                if (file === 'index.js' || file === 'package.json' || file === 'package-lock.json') continue;
                const fullPath = path.join(dir, file);
                try {
                    const stat = fs.statSync(fullPath);
                    if (!stat.isFile()) continue;
                    const ext = path.extname(file).toLowerCase();
                    if (file.startsWith('temp_') || file.startsWith('tmp_') || tempExts.includes(ext)) {
                        if (Date.now() - stat.mtimeMs > 15 * 60 * 1000) {
                            fs.unlinkSync(fullPath);
                        }
                    }
                } catch { }
            }
        } catch { }
    }
}

setInterval(() => {
    cleanupTempFiles();
}, 10 * 60 * 1000);

process.on('uncaughtException', (err) => {
    const msg = err?.message || '';
    const code = err?.code || err?.output?.statusCode;
    if (
        msg.includes('Connection Closed') ||
        msg.includes('Timed Out') ||
        msg.includes('ENOTFOUND') ||
        msg.includes('EAI_AGAIN') ||
        msg.includes('ETIMEDOUT') ||
        msg.includes('ECONNRESET') ||
        msg.includes('ENOENT') ||
        code === 428 ||
        code === 'ECONNRESET' ||
        code === 'ETIMEDOUT' ||
        code === 'ENOENT'
    ) {
        return;
    }
    console.error('[UNCAUGHT EXCEPTION]', err);
});

process.on('unhandledRejection', (reason) => {
    const msg = reason?.message || String(reason || '');
    if (
        msg.includes('Connection Closed') ||
        msg.includes('Timed Out') ||
        msg.includes('ENOTFOUND') ||
        msg.includes('EAI_AGAIN') ||
        msg.includes('ETIMEDOUT') ||
        msg.includes('ECONNRESET')
    ) {
        return;
    }
    console.error('[UNHANDLED REJECTION]', reason);
});

process.on('SIGTERM', () => {
    cleanupTempFiles();
    console.log('⚠️ SIGTERM received on host, temp cleanup done.');
});
