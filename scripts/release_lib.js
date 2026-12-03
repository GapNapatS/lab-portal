// Row 16d: pure helpers for release / rollback / beta build. Tests: tests/release.test.js. Procedure: vault note "Lab Portal — Release and Rollback (procedure)".
'use strict';
const PROD_REF = 'besicdfanpioxyteqlrg';
const TAG = /^v(\d+)\.(\d+)\.(\d+)$/;
const validTag = (t) => TAG.test(String(t));
const nums = (t) => TAG.exec(t).slice(1).map(Number);
const cmp = (a, b) => { const x = nums(a), y = nums(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
const isNewer = (a, b) => cmp(a, b) > 0;
const latestTag = (tags) => { const ok = tags.filter(validTag).sort(cmp); return ok.length ? ok[ok.length - 1] : null; };
const stampAssets = (html, tag) => html.replace(/\?v=[A-Za-z0-9._-]+/g, '?v=' + tag);

// only web files go on the live site
const SITE_RE = [/^(index|privacy)\.html$/, /^(app|config|fillsign|theme|sw|notify|started|whatsnew|schedule)\.js$/, /^style\.css$/, /^manifest\.webmanifest$/, /^icons\//, /^vendor\//];
const siteFiles = (files) => files.filter(f => SITE_RE.some(r => r.test(f)));

function toBeta(files, beta) {
  const out = { ...files };
  const idx = files['index.html'], cfg = files['config.js'];
  if (typeof idx !== 'string' || !idx.includes(PROD_REF) || !/<title>Lab Portal<\/title>/.test(idx) || !/<body>/.test(idx)) throw new Error('index.html: cannot find the production address, title or body to rewrite');
  if (typeof cfg !== 'string' || !cfg.includes(PROD_REF) || !/anonKey: "[^"]+"/.test(cfg)) throw new Error('config.js: cannot find the production address or key to rewrite');
  const ribbon = `<div id="beta-ribbon" style="position:relative;z-index:99999;background:#c0392b;color:#fff;font:600 11px/16px system-ui,sans-serif;text-align:center;letter-spacing:.08em;pointer-events:none">${beta.label || 'BETA'}: test copy, not the real portal</div>`;
  out['index.html'] = idx.split(PROD_REF).join(beta.ref).replace('<title>Lab Portal</title>', '<title>BETA Lab Portal</title>').replace('<body>', '<body>' + ribbon);
  out['config.js'] = cfg.split(PROD_REF).join(beta.ref).replace(/,\s*vapidKey: "[^"]+"/, '').replace(/anonKey: "[^"]+"/, `anonKey: "${beta.anonKey}"` + (beta.vapidKey ? `, vapidKey: "${beta.vapidKey}"` : ''));
  out['index.html'] = out['index.html'].replace('icons/apple-touch-icon.png', 'icons/beta-apple-touch-icon.png').replace('<meta name="theme-color" content="#0a5cff">', '<meta name="theme-color" content="#c0392b">');
  if (typeof files['sw.js'] === 'string') out['sw.js'] = files['sw.js'].split("'icons/icon-192.png'").join("'icons/beta-icon-192.png'");
  // the Home-Screen app of the beta copy must be tellable apart from the real one (Row 15b)
  if (typeof files['manifest.webmanifest'] === 'string') out['manifest.webmanifest'] = files['manifest.webmanifest'].replace('"name": "Lab Portal"', '"name": "BETA Lab Portal"').replace('"short_name": "Lab Portal"', '"short_name": "BETA Portal"').split('icons/icon-').join('icons/beta-icon-').replace('"background_color": "#ffffff"', '"background_color": "#c0392b"').replace('"theme_color": "#0a5cff"', '"theme_color": "#c0392b"');
  return out;
}

const changelogLine = (tag, date, text) => `- ${tag} (${date}): ${text}`;
function rollbackTarget(tags, current, explicit) {
  const rel = tags.filter(validTag).sort(cmp);
  if (explicit) { if (!rel.includes(explicit)) throw new Error(explicit + ' is not a release'); return explicit; }
  const i = rel.indexOf(current);
  if (i <= 0) throw new Error('nothing to roll back to before ' + current);
  return rel[i - 1];
}
module.exports = { PROD_REF, validTag, isNewer, latestTag, stampAssets, siteFiles, toBeta, changelogLine, rollbackTarget, cmp };
