// Row 15b: the Edge Function runs in Deno, which reads ES modules; the rules live (and are tested) as scripts/notify_rules.js.
// This writes supabase/functions/_shared/notify_rules.mjs from it, so there is ONE source. `--check` fails if the copy is stale (used by the tests).
const fs = require('fs'), path = require('path');
const src = path.join(__dirname, 'notify_rules.js'), dst = path.join(__dirname, '..', 'supabase', 'functions', '_shared', 'notify_rules.mjs');
function build() {
  const t = fs.readFileSync(src, 'utf8');
  if (!/module\.exports = \{[^}]*\};\s*$/.test(t)) throw new Error('notify_rules.js must end with a plain module.exports = { names };');
  return '// GENERATED from scripts/notify_rules.js by scripts/sync_function_rules.js: edit that file, never this one.\n' + t.replace(/^'use strict';\n/m, '').replace(/module\.exports = \{/, 'export {');
}
module.exports = { build, dst };
if (require.main === module) {
  if (process.argv.includes('--check')) { if (!fs.existsSync(dst) || fs.readFileSync(dst, 'utf8') !== build()) { console.error('notify_rules.mjs is stale: run node scripts/sync_function_rules.js'); process.exit(1); } console.log('in sync'); }
  else { fs.writeFileSync(dst, build()); console.log('wrote ' + dst); }
}
