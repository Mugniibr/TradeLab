-- TradeLab 2027 — Supabase (PostgreSQL) Schema
-- Jalankan seluruh query ini di Supabase Dashboard -> SQL Editor -> New Query

-- 1. Tabel konfigurasi strategi
CREATE TABLE IF NOT EXISTS public.strategy_configs (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL DEFAULT 'Limit Order XAU 2027 v1.0',
  initial_capital NUMERIC(18, 2) NOT NULL DEFAULT 200000 CHECK (initial_capital > 0),
  risk_per_trade NUMERIC(18, 2) NOT NULL DEFAULT 5152 CHECK (risk_per_trade > 0),
  daily_target NUMERIC(18, 2) NOT NULL DEFAULT 5000 CHECK (daily_target > 0),
  max_daily_sl INTEGER NOT NULL DEFAULT 2 CHECK (max_daily_sl >= 1),
  max_daily_entry INTEGER NOT NULL DEFAULT 3 CHECK (max_daily_entry >= 1),
  target_samples INTEGER NOT NULL DEFAULT 100 CHECK (target_samples >= 1),
  default_pair TEXT NOT NULL DEFAULT 'XAUUSD',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Tabel jurnal transaksi
CREATE TABLE IF NOT EXISTS public.trades (
  id BIGSERIAL PRIMARY KEY,
  config_id BIGINT NOT NULL REFERENCES public.strategy_configs(id) ON DELETE CASCADE,
  trade_date DATE NOT NULL,
  pair TEXT NOT NULL DEFAULT 'XAUUSD',
  direction TEXT NOT NULL CHECK (direction IN ('BUY', 'SELL')),
  entry_price NUMERIC(18, 5) NOT NULL CHECK (entry_price > 0),
  sl_price NUMERIC(18, 5) NOT NULL CHECK (sl_price > 0),
  tp_price NUMERIC(18, 5) NOT NULL CHECK (tp_price > 0),
  planned_rr NUMERIC(10, 2) NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'OPEN', 'CLOSED', 'CANCELLED')),
  result TEXT DEFAULT NULL CHECK (result IS NULL OR result IN ('TP', 'SL', 'BEP')),
  pnl_idr NUMERIC(18, 2) NOT NULL DEFAULT 0,
  is_following_plan BOOLEAN NOT NULL DEFAULT TRUE,
  session TEXT NOT NULL CHECK (session IN ('ASIA', 'LONDON', 'NY')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ DEFAULT NULL
);

-- 3. Tabel kunci manual harian (WIB)
CREATE TABLE IF NOT EXISTS public.daily_locks (
  id BIGSERIAL PRIMARY KEY,
  lock_date DATE NOT NULL,
  config_id BIGINT NOT NULL REFERENCES public.strategy_configs(id) ON DELETE CASCADE,
  reason TEXT NOT NULL DEFAULT 'MANUAL_LOCK',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT daily_locks_unique_date_config UNIQUE (lock_date, config_id)
);

-- Indexes untuk performa query Dashboard, Guardrail WIB, dan Jurnal
CREATE INDEX IF NOT EXISTS idx_trades_config_date
  ON public.trades (config_id, trade_date);

CREATE INDEX IF NOT EXISTS idx_trades_config_status_closed
  ON public.trades (config_id, status, closed_at);

CREATE INDEX IF NOT EXISTS idx_daily_locks_config_date
  ON public.daily_locks (config_id, lock_date);

-- Seed 1 baris default strategy_configs SAJA (idempoten, 0 trades, 0 daily_locks)
INSERT INTO public.strategy_configs (
  name,
  initial_capital,
  risk_per_trade,
  daily_target,
  max_daily_sl,
  max_daily_entry,
  target_samples,
  default_pair,
  is_active
)
SELECT
  'Limit Order XAU 2027 v1.0',
  200000,
  5152,
  5000,
  2,
  3,
  100,
  'XAUUSD',
  TRUE
WHERE NOT EXISTS (
  SELECT 1 FROM public.strategy_configs
);

-- Hak akses agar Vercel Serverless Function dengan SUPABASE_ANON_KEY dapat berjalan langsung.
-- Proteksi akses pengguna dijaga di server melalui environment variable APP_PIN (cookie HttpOnly HMAC-SHA256).
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.strategy_configs TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.trades TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.daily_locks TO anon, authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;

-- Catatan keamanan opsional (RLS):
-- Jika RLS diaktifkan di Supabase Dashboard, tambahkan policy yang sesuai atau gunakan service_role key
-- hanya di server backend (jangan pernah diekspos ke browser/client).
