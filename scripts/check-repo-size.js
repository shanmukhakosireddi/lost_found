// Fails if the git repository (history included) approaches the 10 MB hackathon limit.
const { execSync } = require('child_process');

const LIMIT_KB = 10 * 1024;
const WARN_KB = 8 * 1024;

const out = execSync('git count-objects -v', { encoding: 'utf8' });
const stats = Object.fromEntries(
  out.trim().split('\n').map((line) => {
    const [k, v] = line.split(': ');
    return [k, Number(v) || 0];
  }),
);
const totalKb = stats.size + stats['size-pack'] + stats['size-garbage'];
const mb = (totalKb / 1024).toFixed(2);

console.log(`Repository object size: ${mb} MB (limit 10 MB)`);
if (totalKb >= LIMIT_KB) {
  console.error('FAIL: repository exceeds the 10 MB limit.');
  process.exit(1);
}
if (totalKb >= WARN_KB) console.warn('WARNING: repository is above 8 MB.');