'use strict';

const { loadLocalEnv } = require('./lib/env');
loadLocalEnv();

const { createSupabaseClient, createSupabaseStore } = require('./lib/supabase');
const { createApp } = require('./lib/app');
const { getTodayWib } = require('./lib/time');
const { isPinEnabled } = require('./lib/auth');

const PORT = Number(process.env.PORT || 3002);
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.error('[TradeLab] SUPABASE_URL dan SUPABASE_ANON_KEY wajib diset (lihat .env.example).');
  process.exit(1);
}

const supabase = createSupabaseClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const store = createSupabaseStore(supabase);
const server = createApp(store);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`TradeLab server running at http://localhost:${PORT} (WIB today: ${getTodayWib()})`);
  console.log(`Database: Supabase PostgreSQL (${SUPABASE_URL})`);
  console.log(`PIN Lock: ${isPinEnabled() ? 'AKTIF (APP_PIN diset)' : 'NONAKTIF (set APP_PIN untuk mengaktifkan)'}`);
});

function shutdown() {
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
