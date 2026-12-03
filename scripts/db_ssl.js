// One place for the database TLS setting: check the server's certificate against Supabase's CA (downloaded by Gap to ~/.lab-portal/prod-ca.crt).
const fs = require('fs'), os = require('os'), path = require('path');
module.exports = { ca: fs.readFileSync(path.join(os.homedir(), '.lab-portal', 'prod-ca.crt')), rejectUnauthorized: true };
