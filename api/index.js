'use strict';

const { createSupabaseClient, createSupabaseStore } = require('../lib/supabase');
const { createRequestHandler } = require('../lib/app');

let cachedHandler = null;

function getHandler() {
  if (cachedHandler) return cachedHandler;

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    return null;
  }

  const client = createSupabaseClient(supabaseUrl, supabaseAnonKey);
  const store = createSupabaseStore(client);
  cachedHandler = createRequestHandler(store);
  return cachedHandler;
}

module.exports = async function handler(req, res) {
  const appHandler = getHandler();
  if (!appHandler) {
    res.writeHead(500, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({
      error: 'Konfigurasi Supabase belum lengkap. Pastikan environment variables SUPABASE_URL dan SUPABASE_ANON_KEY sudah diset di Vercel Project Settings.',
      code: 'SUPABASE_ENV_MISSING',
    }));
    return;
  }

  return appHandler(req, res);
};
