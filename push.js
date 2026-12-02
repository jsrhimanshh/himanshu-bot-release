const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const PRIVATE_REPO = 'https://github.com/jsrhimanshh/himanshu-vip-bot.git';
const PUBLIC_REPO = 'https://github.com/jsrhimanshh/himanshu-bot-release.git';

function runNode(scriptPath) {
    execFileSync(process.execPath, [scriptPath], { cwd: __dirname, stdio: 'inherit' });
}

function runGit(args, cwd = __dirname) {
    execFileSync('git', args, { cwd, stdio: 'inherit' });
}

// 1. Pehle locked-bot/ folder mein fresh locked build banao
runNode(path.join(__dirname, 'lock.js'));

const lockedDir = path.join(__dirname, 'locked-bot');
if (!fs.existsSync(lockedDir)) {
    throw new Error('❌ locked-bot folder nahi bana!');
}

// 2. Private Repo (himanshu-vip-bot) mein unlocked source code push karo
runGit(['add', '.']);
try {
    runGit(['commit', '-m', 'Update unlocked source code']);
} catch (_) {
    console.log('ℹ️ Private repo mein koi naya change nahi tha.');
}
runGit(['push', PRIVATE_REPO, 'main']);

// 3. Public Release Repo (himanshu-bot-release) mein sirf locked build push karo
runGit(['init'], lockedDir);
runGit(['checkout', '-B', 'main'], lockedDir);
runGit(['add', '.'], lockedDir);
runGit(['commit', '-m', 'Release locked bot build'], lockedDir);
runGit(['push', '-f', PUBLIC_REPO, 'main'], lockedDir);

console.log('\n🚀 Done! Private repo (unlocked) aur Public release repo (locked) dono update ho gaye.');