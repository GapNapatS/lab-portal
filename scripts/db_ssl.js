// One place for the database TLS setting: check the server's certificate against Supabase's CA (a PUBLIC certificate, kept in the repo so the cron runner has it too).
const fs = require('fs'), os = require('os'), path = require('path');
const home = path.join(os.homedir(), '.lab-portal', 'prod-ca.crt'), repo = path.join(__dirname, 'ca', 'supabase-ca.crt');
const file = process.env.DB_CA_PATH || (fs.existsSync(home) ? home : repo);
module.exports = { ca: fs.readFileSync(file), rejectUnauthorized: true };
