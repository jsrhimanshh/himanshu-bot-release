const fs = require('fs');
const path = require('path');

// Windows-1252 (0x80 - 0x9F) special characters map
const cp1252Map = {
    0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85,
    0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A,
    0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92,
    0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
    0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C,
    0x017E: 0x9E, 0x0178: 0x9F
};

function toCp1252Byte(code) {
    if (code <= 0xFF) return code;
    return cp1252Map[code] ?? null;
}

function repairMojibake(str) {
    let result = '';
    let i = 0;

    while (i < str.length) {
        const b0 = toCp1252Byte(str.charCodeAt(i));

        // Check 4-byte, 3-byte, or 2-byte UTF-8 sequence hidden as CP1252
        let matched = false;
        if (b0 !== null && b0 >= 0xC2 && b0 <= 0xF4) {
            const len = b0 >= 0xF0 ? 4 : b0 >= 0xE0 ? 3 : 2;
            if (i + len <= str.length) {
                const bytes = [b0];
                let valid = true;
                for (let j = 1; j < len; j++) {
                    const bj = toCp1252Byte(str.charCodeAt(i + j));
                    if (bj === null || (bj & 0xC0) !== 0x80) {
                        valid = false;
                        break;
                    }
                    bytes.push(bj);
                }
                if (valid) {
                    const decoded = Buffer.from(bytes).toString('utf8');
                    if (!decoded.includes('\uFFFD')) {
                        result += decoded;
                        i += len;
                        matched = true;
                    }
                }
            }
        }

        if (!matched) {
            result += str[i];
            i++;
        }
    }
    return result;
}

function walkAndFix(dirPath) {
    if (!fs.existsSync(dirPath)) return;
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
        if (['node_modules', 'locked-bot', 'auth_info_baileys', '.git'].includes(entry.name)) continue;
        const fullPath = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
            walkAndFix(fullPath);
        } else if (entry.name.endsWith('.js') || entry.name.endsWith('.json')) {
            const raw = fs.readFileSync(fullPath, 'utf8');
            const fixed = repairMojibake(raw);
            if (fixed !== raw) {
                fs.writeFileSync(fullPath, fixed, 'utf8');
                console.log('✅ Fixed:', path.relative(process.cwd(), fullPath));
            }
        }
    }
}

walkAndFix(path.join(__dirname, 'commands'));
const indexPath = path.join(__dirname, 'index.js');
if (fs.existsSync(indexPath)) {
    const rawIdx = fs.readFileSync(indexPath, 'utf8');
    const fixedIdx = repairMojibake(rawIdx);
    if (fixedIdx !== rawIdx) {
        fs.writeFileSync(indexPath, fixedIdx, 'utf8');
        console.log('✅ Fixed: index.js');
    }
}

console.log('Done!');