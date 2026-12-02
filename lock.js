const fs = require('fs');
const path = require('path');
const JavaScriptObfuscator = require('javascript-obfuscator');

const ROOT_DIR = __dirname;
const OUT_DIR = path.join(ROOT_DIR, 'locked-bot');

// Yeh folders/files public ZIP mein nahi jayenge (session, cache, aur lock scripts safe rahengi)
const IGNORE_LIST = new Set([
    'node_modules',
    '.git',
    'auth_info_baileys',
    'locked-bot',
    'ov_cache',
    'temp',
    '.vscode',
    '.npm',
    '.env',
    '.gitignore',
    'lock.js',
    'push.js',
    'package-lock.json'
]);

const OBFUSCATE_OPTIONS = {
    compact: true,
    controlFlowFlattening: false,
    deadCodeInjection: false,
    identifierNamesGenerator: 'hexadecimal',
    renameGlobals: false,
    selfDefending: false,
    stringArray: true,
    stringArrayEncoding: ['base64'],
    stringArrayThreshold: 0.75,
    splitStrings: true,
    splitStringsChunkLength: 10
};

if (fs.existsSync(OUT_DIR)) {
    fs.rmSync(OUT_DIR, { recursive: true, force: true });
}
fs.mkdirSync(OUT_DIR, { recursive: true });

function buildLockedCopy(srcDir, destDir) {
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
        if (IGNORE_LIST.has(entry.name)) continue;

        const srcPath = path.join(srcDir, entry.name);
        const destPath = path.join(destDir, entry.name);

        if (entry.isDirectory()) {
            fs.mkdirSync(destPath, { recursive: true });
            buildLockedCopy(srcPath, destPath);
        } else if (entry.name === 'package.json' && srcDir === ROOT_DIR) {
            // Halka package.json banao taaki KataBump disk full na ho
            const pkg = JSON.parse(fs.readFileSync(srcPath, 'utf8'));
            pkg.main = 'index.js';
            pkg.scripts = { ...(pkg.scripts || {}), start: 'node index.js' };
            if (pkg.dependencies) delete pkg.dependencies['javascript-obfuscator'];
            if (pkg.devDependencies) delete pkg.devDependencies['javascript-obfuscator'];
            fs.writeFileSync(destPath, JSON.stringify(pkg, null, 2), 'utf8');
        } else if (entry.name.endsWith('.js')) {
            const rawCode = fs.readFileSync(srcPath, 'utf8');
            const lockedCode = JavaScriptObfuscator.obfuscate(rawCode, OBFUSCATE_OPTIONS).getObfuscatedCode();
            fs.writeFileSync(destPath, lockedCode, 'utf8');
        } else {
            fs.copyFileSync(srcPath, destPath);
        }
    }
}

buildLockedCopy(ROOT_DIR, OUT_DIR);
console.log('✅ Poora bot locked-bot/ mein lock ho gaya! Tumhari main VS Code files bilkul safe aur unlocked hain.');