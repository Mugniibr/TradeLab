(function () {
  'use strict';

  const HIDE_BALANCE_KEY = 'tradelab_hide_balance';
  const MASKED_IDR = 'Rp ••••••';
  const SWR_COOLDOWN_MS = 5000;
  const SHORT_MONTHS_ID = [
    'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
    'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
  ];

  // App state
  const state = {
    route: normalizeRoute(window.location.pathname),
    dashboard: null,
    trades: [],
    tradesLoaded: false,
    cache: {
      dashboardAt: 0,
      tradesAt: 0,
      dashboardSig: '',
      tradesSig: '',
      dashboardInFlight: null,
      tradesInFlight: null,
      dirty: false,
    },
    journalFilter: 'all',
    hideBalance: loadHideBalance(),
    loading: false,
    pinEnabled: false,
    authenticated: true,
    pinError: '',
    pinInput: '',
    // Catat Trade form draft state
    form: {
      direction: 'BUY',
      pair: '',
      entry_price: '',
      sl_price: '',
      tp_price: '',
      session: 'LONDON',
      is_following_plan: true,
      notes: '',
    },
  };

  const viewRoot = document.getElementById('view-root');
  const appShell = document.getElementById('app-shell');
  const bottomNav = document.getElementById('bottom-nav');
  const modalRoot = document.getElementById('modal-root');
  const toastContainer = document.getElementById('toast-container');

  // --- Utilities ---

  function normalizeRoute(pathname) {
    if (pathname === '/catat' || pathname === '/jurnal' || pathname === '/pengaturan') {
      return pathname;
    }
    return '/';
  }

  function loadHideBalance() {
    try {
      return localStorage.getItem(HIDE_BALANCE_KEY) === 'true';
    } catch {
      return false;
    }
  }

  function setHideBalance(next) {
    state.hideBalance = Boolean(next);
    try {
      localStorage.setItem(HIDE_BALANCE_KEY, String(state.hideBalance));
    } catch {
      // ignore storage errors
    }
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatIdr(value, options = {}) {
    const { signed = false, respectMask = true } = options;
    if (respectMask && state.hideBalance) {
      return MASKED_IDR;
    }
    const num = Number(value);
    if (!Number.isFinite(num)) return 'Rp0';
    const rounded = Math.round(num);
    const absFormatted = Math.abs(rounded)
      .toString()
      .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    if (rounded < 0) return `-Rp${absFormatted}`;
    if (signed && rounded > 0) return `+Rp${absFormatted}`;
    return `Rp${absFormatted}`;
  }

  function formatShortDateId(ymd) {
    if (!ymd || typeof ymd !== 'string') return '';
    const match = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return ymd;
    const year = match[1];
    const monthIdx = parseInt(match[2], 10) - 1;
    const day = match[3];
    return `${day} ${SHORT_MONTHS_ID[monthIdx] || match[2]} ${year}`;
  }

  function formatSessionLabel(session) {
    if (session === 'ASIA') return 'Asia';
    if (session === 'LONDON') return 'London';
    if (session === 'NY') return 'NY';
    return session || '';
  }

  function formatPrice(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return '0.00';
    // Keep at least 2 decimals, up to 5 if needed
    const str = String(num);
    const decimals = str.includes('.') ? str.split('.')[1].length : 0;
    return num.toFixed(Math.max(2, Math.min(5, decimals)));
  }

  function parseDecimal(val) {
    if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
    if (typeof val !== 'string') return NaN;
    const cleaned = val.trim().replace(/\s+/g, '').replace(',', '.');
    if (!cleaned) return NaN;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : NaN;
  }

  function parseIdrInput(val) {
    if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
    const trimmed = String(val ?? '').trim();
    if (!trimmed) return NaN;
    const isNeg = trimmed.startsWith('-');
    const cleaned = trimmed
      .replace(/^[+-]/, '')
      .replace(/rp/gi, '')
      .replace(/\s+/g, '')
      .replace(/\./g, '')
      .replace(',', '.');
    if (!cleaned) return NaN;
    const num = Number(cleaned);
    if (!Number.isFinite(num)) return NaN;
    return isNeg ? -num : num;
  }

  function showToast(message, type = 'info') {
    const toneClasses = {
      success: 'bg-success-container/95 border-success/40 text-on-success-container',
      error: 'bg-error-container/95 border-error/40 text-on-error-container',
      warning: 'bg-warning-container/95 border-warning/40 text-on-warning-container',
      info: 'bg-surface-container/95 border-primary/40 text-on-surface',
    };
    const iconNames = {
      success: 'check_circle',
      error: 'error',
      warning: 'warning',
      info: 'info',
    };

    const el = document.createElement('div');
    el.className = `toast-item pointer-events-auto w-full max-w-[350px] border rounded-2xl px-4 py-3 flex items-center gap-2.5 shadow-lg shadow-midnight-navy/60 ${toneClasses[type] || toneClasses.info}`;
    el.innerHTML = `
      <span class="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">${iconNames[type] || 'info'}</span>
      <span class="font-label text-label-md leading-snug">${escapeHtml(message)}</span>
    `;
    toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.transition = 'opacity 180ms ease-out, transform 180ms ease-out';
      el.style.opacity = '0';
      el.style.transform = 'translateY(-8px)';
      setTimeout(() => el.remove(), 200);
    }, 3600);
  }

  // --- API Helpers ---

  function invalidateCache() {
    state.cache.dashboardAt = 0;
    state.cache.tradesAt = 0;
    state.cache.dirty = true;
  }

  function resetAllCache() {
    state.dashboard = null;
    state.trades = [];
    state.tradesLoaded = false;
    state.cache.dashboardAt = 0;
    state.cache.tradesAt = 0;
    state.cache.dashboardSig = '';
    state.cache.tradesSig = '';
    state.cache.dashboardInFlight = null;
    state.cache.tradesInFlight = null;
    state.cache.dirty = false;
  }

  async function apiFetch(url, options = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && data && data.code === 'PIN_REQUIRED') {
      resetAllCache();
      state.pinEnabled = true;
      state.authenticated = false;
      state.pinError = '';
      state.pinInput = '';
      render();
    }
    return { ok: res.ok, status: res.status, data };
  }

  async function checkAuthStatus() {
    const res = await fetch('/api/auth/status', { credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      state.pinEnabled = Boolean(data.pin_enabled);
      state.authenticated = !state.pinEnabled || Boolean(data.authenticated);
    }
    return state.authenticated;
  }

  async function refreshDashboard({ force = false, silent = false } = {}) {
    if (!force && state.cache.dashboardInFlight) {
      return state.cache.dashboardInFlight;
    }
    if (
      !force &&
      !state.cache.dirty &&
      state.dashboard &&
      Date.now() - state.cache.dashboardAt < SWR_COOLDOWN_MS
    ) {
      return { ok: true, changed: false };
    }

    const promise = (async () => {
      const { ok, status, data } = await apiFetch('/api/dashboard');
      if (ok) {
        const nextSig = JSON.stringify(data);
        const changed = nextSig !== state.cache.dashboardSig;
        state.dashboard = data;
        state.cache.dashboardSig = nextSig;
        state.cache.dashboardAt = Date.now();
        state.cache.dirty = false;
        if (!state.form.pair) {
          state.form.pair = data.config.default_pair || 'XAUUSD';
        }
        return { ok: true, changed };
      }
      if (!silent && status !== 401) {
        showToast(data.error || 'Gagal memuat dashboard.', 'error');
      }
      return { ok: false, changed: false };
    })();

    state.cache.dashboardInFlight = promise;
    try {
      return await promise;
    } finally {
      if (state.cache.dashboardInFlight === promise) {
        state.cache.dashboardInFlight = null;
      }
    }
  }

  async function refreshTrades({ force = false, silent = false } = {}) {
    if (!force && state.cache.tradesInFlight) {
      return state.cache.tradesInFlight;
    }
    if (
      !force &&
      !state.cache.dirty &&
      state.tradesLoaded &&
      Date.now() - state.cache.tradesAt < SWR_COOLDOWN_MS
    ) {
      return { ok: true, changed: false };
    }

    const promise = (async () => {
      const { ok, status, data } = await apiFetch('/api/trades');
      if (ok) {
        const nextSig = JSON.stringify({
          trades: data.trades || [],
          guardrail: data.guardrail,
          config: data.config,
        });
        const changed = nextSig !== state.cache.tradesSig;
        state.trades = data.trades || [];
        state.tradesLoaded = true;
        state.cache.tradesSig = nextSig;
        state.cache.tradesAt = Date.now();
        if (state.dashboard) {
          state.dashboard.guardrail = data.guardrail;
          state.dashboard.config = data.config;
        }
        return { ok: true, changed };
      }
      if (!silent && status !== 401) {
        showToast(data.error || 'Gagal memuat jurnal transaksi.', 'error');
      }
      return { ok: false, changed: false };
    })();

    state.cache.tradesInFlight = promise;
    try {
      return await promise;
    } finally {
      if (state.cache.tradesInFlight === promise) {
        state.cache.tradesInFlight = null;
      }
    }
  }

  function revalidateActiveRoute(route) {
    // Do not wipe unsaved form inputs on /catat or /pengaturan
    const canRerender = () => state.route === route && modalRoot.hidden && route !== '/catat' && route !== '/pengaturan';

    if (route === '/jurnal') {
      const hadTrades = state.tradesLoaded;
      refreshTrades({ silent: true }).then((res) => {
        if (res.ok && (!hadTrades || res.changed) && canRerender()) {
          render();
        }
      });
      if (Date.now() - state.cache.dashboardAt >= SWR_COOLDOWN_MS || state.cache.dirty) {
        refreshDashboard({ silent: true });
      }
    } else {
      refreshDashboard({ silent: true }).then((res) => {
        if (res.ok && res.changed && canRerender()) {
          render();
        }
      });
    }
  }

  function downloadCsv() {
    const link = document.createElement('a');
    link.href = '/api/trades/export.csv';
    link.download = 'tradelab-2027-export.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    showToast('Mengunduh tradelab-2027-export.csv', 'success');
  }

  // --- Navigation ---

  function updateBottomNav() {
    const isLockedOut = state.pinEnabled && !state.authenticated;
    const showNav = !isLockedOut && state.route !== '/catat';
    bottomNav.hidden = !showNav;
    appShell.classList.toggle('safe-bottom-page', showNav);
    appShell.classList.toggle('safe-bottom-form', !showNav);

    const links = bottomNav.querySelectorAll('.nav-link');
    links.forEach((link) => {
      const target = link.getAttribute('data-nav');
      const isActive = target === state.route;
      const icon = link.querySelector('.material-symbols-outlined');
      if (isActive) {
        link.setAttribute('aria-current', 'page');
        link.className = 'nav-link flex flex-col items-center justify-center gap-0.5 py-2 rounded-full bg-primary/20 text-primary transition-colors duration-state-change ease-state-change';
        if (icon) icon.style.fontVariationSettings = "'FILL' 1";
      } else {
        link.removeAttribute('aria-current');
        link.className = 'nav-link flex flex-col items-center justify-center gap-0.5 py-2 rounded-full text-on-surface-variant hover:text-on-surface transition-colors duration-state-change ease-state-change';
        if (icon) icon.style.fontVariationSettings = "'FILL' 0";
      }
    });
  }

  async function navigate(route, options = {}) {
    const normalized = normalizeRoute(route);
    const force = Boolean(options.force);
    state.route = normalized;
    if (!options.replace && window.location.pathname !== normalized) {
      window.history.pushState({}, '', normalized);
    } else if (options.replace && window.location.pathname !== normalized) {
      window.history.replaceState({}, '', normalized);
    }
    updateBottomNav();
    window.scrollTo({ top: 0, behavior: 'instant' });

    // Cold boot or explicit forced refresh after mutation
    if (!state.dashboard || force) {
      if (normalized === '/jurnal') {
        await Promise.all([
          refreshDashboard({ force }),
          refreshTrades({ force }),
        ]);
      } else {
        await refreshDashboard({ force });
      }
      render();
      return;
    }

    // Instant 0 ms tab switch using in-memory SWR cache
    render();
    if (options.refresh !== false) {
      revalidateActiveRoute(normalized);
    }
  }

  // --- Modals ---

  function closeModal() {
    modalRoot.hidden = true;
    modalRoot.innerHTML = '';
    document.body.style.overflow = '';
  }

  function openModal(html, onBind) {
    modalRoot.innerHTML = `
      <div class="modal-panel w-full max-w-[360px] glass-modal border border-white/15 rounded-2xl p-5 flex flex-col gap-gutter-lg max-h-[90vh] overflow-y-auto">
        ${html}
      </div>
    `;
    modalRoot.hidden = false;
    document.body.style.overflow = 'hidden';
    if (typeof onBind === 'function') {
      onBind(modalRoot);
    }
  }

  modalRoot.addEventListener('click', (e) => {
    if (e.target === modalRoot) closeModal();
  });

  function showConfirmModal({ title, message, icon = 'warning', tone = 'warning', confirmLabel = 'Ya, Lanjutkan', cancelLabel = 'Batal', onConfirm }) {
    const toneMap = {
      warning: {
        wrap: 'bg-warning-container text-on-warning-container border-warning/30',
        btn: 'bg-warning text-on-warning hover:opacity-90',
      },
      error: {
        wrap: 'bg-error-container text-on-error-container border-error/30',
        btn: 'bg-error text-on-error hover:opacity-90',
      },
      success: {
        wrap: 'bg-success-container text-on-success-container border-success/30',
        btn: 'bg-success text-on-success hover:opacity-90',
      },
      primary: {
        wrap: 'bg-primary-container text-on-primary-container border-primary/30',
        btn: 'bg-cta text-on-cta hover:opacity-90',
      },
    };
    const style = toneMap[tone] || toneMap.warning;

    openModal(`
      <div class="flex items-start gap-3">
        <span class="w-10 h-10 rounded-full border inline-flex items-center justify-center shrink-0 ${style.wrap}">
          <span class="material-symbols-outlined text-[20px]" aria-hidden="true">${escapeHtml(icon)}</span>
        </span>
        <div class="flex flex-col gap-1">
          <h3 class="font-title text-title-md text-on-surface">${escapeHtml(title)}</h3>
          <p class="font-body text-body-md text-on-surface-variant text-pretty">${escapeHtml(message)}</p>
        </div>
      </div>
      <div class="grid grid-cols-2 gap-gutter-sm pt-1">
        <button type="button" data-modal-cancel class="py-2.5 px-4 rounded-full bg-surface-container border border-white/15 font-label text-label-md text-on-surface-variant hover:text-on-surface transition-colors">
          ${escapeHtml(cancelLabel)}
        </button>
        <button type="button" data-modal-confirm class="py-2.5 px-4 rounded-full font-label text-label-md transition-opacity ${style.btn}">
          ${escapeHtml(confirmLabel)}
        </button>
      </div>
    `, (root) => {
      root.querySelector('[data-modal-cancel]').addEventListener('click', closeModal);
      root.querySelector('[data-modal-confirm]').addEventListener('click', async () => {
        closeModal();
        if (typeof onConfirm === 'function') {
          await onConfirm();
        }
      });
    });
  }

  function showManualLockModal() {
    showConfirmModal({
      title: 'Selesai Trading Hari Ini?',
      message: 'Tindakan ini mengaktifkan Hard Lock manual hingga 00:00 WIB besok. Anda tidak dapat mencatat trade baru setelah dikunci.',
      icon: 'lock',
      tone: 'error',
      confirmLabel: 'Ya, Kunci Sesi',
      cancelLabel: 'Batal',
      onConfirm: async () => {
        const { ok, data } = await apiFetch('/api/daily-locks', {
          method: 'POST',
          body: JSON.stringify({ reason: 'MANUAL_LOCK' }),
        });
        if (ok) {
          invalidateCache();
          if (state.dashboard) state.dashboard.guardrail = data.guardrail;
          showToast('Sesi trading dikunci hingga 00:00 WIB besok.', 'warning');
          render();
          refreshDashboard({ force: true, silent: true });
        } else {
          showToast(data.error || 'Gagal mengunci sesi.', 'error');
        }
      },
    });
  }

  function showSoftWarningModal(message, onProceed) {
    showConfirmModal({
      title: 'Target Harian Tercapai!',
      message: `${message} Apakah Anda yakin tetap ingin melanjutkan dan mencatat entry baru?`,
      icon: 'flag',
      tone: 'success',
      confirmLabel: 'Tetap Lanjut',
      cancelLabel: 'Berhenti Hari Ini',
      onConfirm: onProceed,
    });
  }

  function openCloseTradeModal(trade, initialResult = 'TP') {
    const config = state.dashboard.config;
    const riskLimit = Math.abs(Number(config.risk_per_trade || 5152));
    const estTpPnl = Math.round(riskLimit * (Number(trade.planned_rr) || 1));

    let selectedResult = initialResult;
    let isFollowingPlan = trade.is_following_plan !== false;

    const getDefaultPnl = (res) => {
      if (res === 'TP') return estTpPnl;
      if (res === 'SL') return -riskLimit;
      return 0;
    };

    openModal(`
      <div class="flex items-center justify-between gap-2">
        <div class="flex flex-col gap-0.5">
          <span class="font-label text-label-sm text-primary uppercase tracking-wider">Tutup Trade</span>
          <h3 class="font-headline text-headline-md text-on-surface">${escapeHtml(trade.pair)} • ${escapeHtml(trade.direction)}</h3>
        </div>
        <button type="button" data-close-modal aria-label="Tutup modal" class="w-9 h-9 rounded-full bg-surface-container border border-white/10 text-on-surface-variant inline-flex items-center justify-center">
          <span class="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>
        </button>
      </div>

      <div class="grid grid-cols-3 gap-gutter-sm" role="group" aria-label="Pilih Hasil Trade">
        <button type="button" data-res="TP" class="close-res-btn py-2 rounded-full font-label text-label-md border transition-colors">TP</button>
        <button type="button" data-res="SL" class="close-res-btn py-2 rounded-full font-label text-label-md border transition-colors">SL</button>
        <button type="button" data-res="BEP" class="close-res-btn py-2 rounded-full font-label text-label-md border transition-colors">BEP</button>
      </div>

      <label class="flex flex-col gap-1.5">
        <span class="font-label text-label-md text-on-surface-variant">PnL Aktual (IDR)</span>
        <input id="close-pnl-input" type="text" inputmode="decimal" value="${escapeHtml(String(getDefaultPnl(selectedResult)))}" placeholder="Contoh: 10304 atau -5152" class="w-full bg-surface-container/70 border border-white/15 rounded-md px-4 py-3 font-input text-input-md text-on-surface tabular-nums focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary">
      </label>

      <div id="close-risk-warning" hidden class="bg-error-container/70 border border-error/40 rounded-xl px-3.5 py-2.5 flex items-start gap-2">
        <span class="material-symbols-outlined text-[16px] text-error mt-0.5 shrink-0" aria-hidden="true">warning</span>
        <span id="close-risk-warning-text" class="font-body text-body-sm text-on-error-container"></span>
      </div>

      <div class="flex items-center justify-between gap-3 bg-surface-container/50 border border-white/10 rounded-xl px-4 py-3">
        <div class="flex flex-col gap-0.5">
          <span class="font-title text-title-md text-on-surface">Sesuai Plan?</span>
          <span id="close-plan-text" class="font-body text-body-sm ${isFollowingPlan ? 'text-success' : 'text-error'}">${isFollowingPlan ? 'Ya — Eksekusi sesuai SOP' : 'Tidak — Di luar plan'}</span>
        </div>
        <button id="close-plan-toggle" type="button" role="switch" aria-checked="${isFollowingPlan}" aria-label="Sesuai Plan" class="w-12 h-7 rounded-full p-1 flex items-center transition-colors shrink-0 ${isFollowingPlan ? 'bg-success justify-end' : 'bg-surface-container-high justify-start'}">
          <span class="w-5 h-5 rounded-full bg-cta shadow-sm"></span>
        </button>
      </div>

      <label class="flex flex-col gap-1.5">
        <span class="font-label text-label-md text-on-surface-variant">Catatan Evaluasi</span>
        <textarea id="close-notes-input" rows="2" placeholder="Tulis alasan atau evaluasi eksekusi..." class="w-full bg-surface-container/70 border border-white/15 rounded-md px-4 py-2.5 font-input text-input-md text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary">${escapeHtml(trade.notes || '')}</textarea>
      </label>

      <button id="close-submit-btn" type="button" class="w-full inline-flex items-center justify-between gap-4 bg-cta text-on-cta pl-6 pr-2 py-2 rounded-full font-label shadow-lg shadow-midnight-navy/40 active:scale-[0.98] transition-transform">
        <span class="font-label text-label-lg text-on-cta">Simpan Hasil Trade</span>
        <span class="w-10 h-10 rounded-full bg-on-cta text-cta inline-flex items-center justify-center shrink-0" aria-hidden="true">
          <span class="material-symbols-outlined text-[20px]">check</span>
        </span>
      </button>
    `, (root) => {
      const pnlInput = root.querySelector('#close-pnl-input');
      const warnBox = root.querySelector('#close-risk-warning');
      const warnText = root.querySelector('#close-risk-warning-text');
      const planToggle = root.querySelector('#close-plan-toggle');
      const planText = root.querySelector('#close-plan-text');
      const notesInput = root.querySelector('#close-notes-input');
      const resBtns = root.querySelectorAll('.close-res-btn');

      const paintResultBtns = () => {
        resBtns.forEach((btn) => {
          const r = btn.getAttribute('data-res');
          const active = r === selectedResult;
          if (r === 'TP') {
            btn.className = active
              ? 'close-res-btn py-2 rounded-full font-label text-label-md border bg-success text-on-success border-success'
              : 'close-res-btn py-2 rounded-full font-label text-label-md border bg-success-container/40 text-on-success-container border-success/30';
          } else if (r === 'SL') {
            btn.className = active
              ? 'close-res-btn py-2 rounded-full font-label text-label-md border bg-error text-on-error border-error'
              : 'close-res-btn py-2 rounded-full font-label text-label-md border bg-error-container/40 text-on-error-container border-error/30';
          } else {
            btn.className = active
              ? 'close-res-btn py-2 rounded-full font-label text-label-md border bg-primary text-on-primary border-primary'
              : 'close-res-btn py-2 rounded-full font-label text-label-md border bg-surface-container text-on-surface-variant border-white/15';
          }
        });
      };

      const checkRiskWarning = () => {
        const val = parseIdrInput(pnlInput.value);
        if (Number.isFinite(val) && val < -riskLimit) {
          warnBox.hidden = false;
          warnText.textContent = `Kerugian (${formatIdr(Math.abs(val), { respectMask: false })}) melebihi batas risk per trade (${formatIdr(riskLimit, { respectMask: false })})!`;
        } else {
          warnBox.hidden = true;
        }
      };

      paintResultBtns();
      checkRiskWarning();

      resBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedResult = btn.getAttribute('data-res');
          pnlInput.value = String(getDefaultPnl(selectedResult));
          paintResultBtns();
          checkRiskWarning();
        });
      });

      pnlInput.addEventListener('input', checkRiskWarning);

      planToggle.addEventListener('click', () => {
        isFollowingPlan = !isFollowingPlan;
        planToggle.setAttribute('aria-checked', String(isFollowingPlan));
        planToggle.className = `w-12 h-7 rounded-full p-1 flex items-center transition-colors shrink-0 ${isFollowingPlan ? 'bg-success justify-end' : 'bg-surface-container-high justify-start'}`;
        planText.textContent = isFollowingPlan ? 'Ya — Eksekusi sesuai SOP' : 'Tidak — Di luar plan';
        planText.className = `font-body text-body-sm ${isFollowingPlan ? 'text-success' : 'text-error'}`;
      });

      root.querySelector('[data-close-modal]').addEventListener('click', closeModal);

      root.querySelector('#close-submit-btn').addEventListener('click', async () => {
        const pnlVal = parseIdrInput(pnlInput.value);
        if (!Number.isFinite(pnlVal)) {
          showToast('Nominal PnL wajib berupa angka yang valid.', 'error');
          return;
        }

        const { ok, data } = await apiFetch(`/api/trades/${trade.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: 'CLOSED',
            result: selectedResult,
            pnl_idr: Math.round(pnlVal),
            is_following_plan: isFollowingPlan,
            notes: notesInput.value.trim(),
          }),
        });

        if (!ok) {
          showToast(data.error || 'Gagal menutup trade.', 'error');
          return;
        }

        closeModal();
        invalidateCache();
        if (state.dashboard) {
          if (data.guardrail) state.dashboard.guardrail = data.guardrail;
          if (data.stats) state.dashboard.stats = data.stats;
        }
        if (data.risk_warning) {
          showToast(data.risk_warning.message, 'warning');
        } else {
          showToast(`Trade ditutup sebagai ${selectedResult}.`, 'success');
        }
        await Promise.all([
          refreshDashboard({ force: true }),
          refreshTrades({ force: true }),
        ]);
        render();
      });
    });
  }

  function openNewVersionModal() {
    const cfg = state.dashboard.config;
    openModal(`
      <div class="flex items-center justify-between gap-2">
        <div class="flex flex-col gap-0.5">
          <span class="font-label text-label-sm text-primary uppercase tracking-wider">Versi Strategi Baru</span>
          <h3 class="font-headline text-headline-md text-on-surface">Buat Eksperimen Baru</h3>
        </div>
        <button type="button" data-close-modal aria-label="Tutup modal" class="w-9 h-9 rounded-full bg-surface-container border border-white/10 text-on-surface-variant inline-flex items-center justify-center">
          <span class="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>
        </button>
      </div>
      <p class="font-body text-body-sm text-on-surface-variant">Riwayat eksperimen lama tetap tersimpan aman. Versi baru akan dimulai dari 0 trade.</p>
      <label class="flex flex-col gap-1.5">
        <span class="font-label text-label-md text-on-surface-variant">Nama Versi Strategi</span>
        <input id="ver-name-input" type="text" value="Limit Order XAU 2027 v1.1" class="w-full bg-surface-container/70 border border-white/15 rounded-md px-4 py-3 font-input text-input-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary">
      </label>
      <div class="grid grid-cols-2 gap-gutter-md">
        <label class="flex flex-col gap-1.5">
          <span class="font-label text-label-md text-on-surface-variant">Modal Awal</span>
          <input id="ver-cap-input" type="text" inputmode="numeric" value="${escapeHtml(String(cfg.initial_capital))}" class="w-full bg-surface-container/70 border border-white/15 rounded-md px-3.5 py-3 font-input text-input-md text-on-surface tabular-nums focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary">
        </label>
        <label class="flex flex-col gap-1.5">
          <span class="font-label text-label-md text-on-surface-variant">Risk / Trade</span>
          <input id="ver-risk-input" type="text" inputmode="numeric" value="${escapeHtml(String(cfg.risk_per_trade))}" class="w-full bg-surface-container/70 border border-white/15 rounded-md px-3.5 py-3 font-input text-input-md text-on-surface tabular-nums focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary">
        </label>
      </div>
      <button id="ver-submit-btn" type="button" class="w-full inline-flex items-center justify-between gap-4 bg-cta text-on-cta pl-6 pr-2 py-2 rounded-full font-label shadow-lg shadow-midnight-navy/40">
        <span class="font-label text-label-lg text-on-cta">Aktifkan Versi Baru</span>
        <span class="w-10 h-10 rounded-full bg-on-cta text-cta inline-flex items-center justify-center shrink-0" aria-hidden="true">
          <span class="material-symbols-outlined text-[20px]">add</span>
        </span>
      </button>
    `, (root) => {
      root.querySelector('[data-close-modal]').addEventListener('click', closeModal);
      root.querySelector('#ver-submit-btn').addEventListener('click', async () => {
        const payload = {
          name: root.querySelector('#ver-name-input').value.trim(),
          initial_capital: parseIdrInput(root.querySelector('#ver-cap-input').value),
          risk_per_trade: parseIdrInput(root.querySelector('#ver-risk-input').value),
          daily_target: cfg.daily_target,
          max_daily_sl: cfg.max_daily_sl,
          max_daily_entry: cfg.max_daily_entry,
          target_samples: cfg.target_samples,
          default_pair: cfg.default_pair,
        };
        const { ok, data } = await apiFetch('/api/config/versions', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        if (!ok) {
          showToast(data.error || 'Gagal membuat versi baru.', 'error');
          return;
        }
        closeModal();
        invalidateCache();
        state.form.pair = data.active.default_pair || 'XAUUSD';
        showToast(`Versi "${data.active.name}" aktif!`, 'success');
        await Promise.all([
          refreshDashboard({ force: true }),
          refreshTrades({ force: true }),
        ]);
        render();
      });
    });
  }

  function openSwitchVersionModal() {
    const configs = state.dashboard.configs || [];
    if (configs.length <= 1) return;
    const rowsHtml = configs.map((c) => `
      <button type="button" data-switch-id="${c.id}" class="w-full flex items-center justify-between gap-2 px-4 py-3 rounded-xl border text-left transition-colors ${c.is_active ? 'bg-primary-container/60 border-primary/40 text-on-primary-container' : 'bg-surface-container/60 border-white/10 text-on-surface hover:bg-surface-container'}">
        <div class="flex flex-col gap-0.5 min-w-0">
          <span class="font-label text-label-md truncate">${escapeHtml(c.name)}</span>
          <span class="font-body text-body-sm text-on-surface-variant tabular-nums">Modal ${formatIdr(c.initial_capital)} • Risk ${formatIdr(c.risk_per_trade)}</span>
        </div>
        ${c.is_active ? '<span class="material-symbols-outlined text-[18px] text-primary shrink-0">check_circle</span>' : ''}
      </button>
    `).join('');

    openModal(`
      <div class="flex items-center justify-between gap-2">
        <h3 class="font-headline text-headline-md text-on-surface">Pilih Versi Strategi</h3>
        <button type="button" data-close-modal aria-label="Tutup modal" class="w-9 h-9 rounded-full bg-surface-container border border-white/10 text-on-surface-variant inline-flex items-center justify-center">
          <span class="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>
        </button>
      </div>
      <div class="flex flex-col gap-2">${rowsHtml}</div>
    `, (root) => {
      root.querySelector('[data-close-modal]').addEventListener('click', closeModal);
      root.querySelectorAll('[data-switch-id]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-switch-id');
          const { ok, data } = await apiFetch(`/api/config/${id}/activate`, { method: 'POST' });
          if (ok) {
            closeModal();
            invalidateCache();
            state.form.pair = data.active.default_pair || 'XAUUSD';
            showToast(`Beralih ke "${data.active.name}"`, 'success');
            await Promise.all([
              refreshDashboard({ force: true }),
              refreshTrades({ force: true }),
            ]);
            render();
          } else {
            showToast(data.error || 'Gagal mengganti versi strategi.', 'error');
          }
        });
      });
    });
  }

  // --- SVG Chart Builders (100% Stitch visual style) ---

  function buildEquityCurveSvg(equityCurve, initialCapital) {
    const pts = Array.isArray(equityCurve) && equityCurve.length > 0
      ? equityCurve
      : [{ trade_no: 0, equity: initialCapital }];

    const width = 320;
    const height = 100;
    const padTop = 10;
    const padBottom = 16;
    const usableH = height - padTop - padBottom;

    const values = pts.map((p) => Number(p.equity));
    const minVal = Math.min(...values);
    const maxVal = Math.max(...values);
    const span = maxVal - minVal;

    const getY = (val) => {
      if (span === 0) return height / 2 + 4;
      const ratio = (val - minVal) / span;
      return padTop + usableH * (1 - ratio);
    };

    const getX = (idx) => {
      if (pts.length === 1) return width;
      return (idx / (pts.length - 1)) * width;
    };

    let linePath = '';
    let areaPath = '';
    let dotX = width;
    let dotY = height / 2 + 4;

    if (pts.length === 1) {
      const y = getY(pts[0].equity);
      linePath = `M 0 ${y.toFixed(1)} L ${width} ${y.toFixed(1)}`;
      areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;
      dotX = 16;
      dotY = y;
    } else {
      const coords = pts.map((p, i) => ({ x: getX(i), y: getY(p.equity) }));
      linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
      areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;
      dotX = coords[coords.length - 1].x;
      dotY = coords[coords.length - 1].y;
    }

    const isPositive = pts[pts.length - 1].equity >= initialCapital;
    const strokeColor = isPositive ? '#38BDF8' : '#F43F5E';

    return `
      <svg viewBox="0 0 320 100" class="w-full h-24 overflow-visible" role="img" aria-label="Grafik pertumbuhan saldo">
        <defs>
          <linearGradient id="equityArea" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="${strokeColor}" stop-opacity="0.32"></stop>
            <stop offset="100%" stop-color="${strokeColor}" stop-opacity="0"></stop>
          </linearGradient>
        </defs>
        <line x1="0" y1="25" x2="320" y2="25" stroke="#94A3B8" stroke-opacity="0.12" stroke-dasharray="4 4"></line>
        <line x1="0" y1="55" x2="320" y2="55" stroke="#94A3B8" stroke-opacity="0.12" stroke-dasharray="4 4"></line>
        <line x1="0" y1="85" x2="320" y2="85" stroke="#94A3B8" stroke-opacity="0.12" stroke-dasharray="4 4"></line>
        <path d="${areaPath}" fill="url(#equityArea)"></path>
        <path d="${linePath}" fill="none" stroke="${strokeColor}" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round" class="${isPositive ? 'equity-glow' : ''}"></path>
        <circle cx="${dotX.toFixed(1)}" cy="${dotY.toFixed(1)}" r="4.5" fill="${strokeColor}" stroke="#090F1E" stroke-width="2"></circle>
      </svg>
    `;
  }

  // --- View 1: Dashboard (Exact Stitch Layout) ---

  function renderDashboard() {
    const { config, guardrail, stats } = state.dashboard;
    const isPositivePnl = stats.total_pnl_idr >= 0;
    const netPctStr = `${isPositivePnl && stats.net_pnl_pct > 0 ? '+' : ''}${stats.net_pnl_pct.toFixed(2)}%`;

    const gaugeCircumference = 270.18;
    const gaugeProgress = Math.min(1, stats.closed_count / Math.max(1, stats.target_samples));
    const gaugeDash = (gaugeProgress * gaugeCircumference).toFixed(1);

    const entryDotColor = guardrail.entry_count >= guardrail.max_daily_entry ? 'bg-error' : 'bg-primary';
    const slDotColor = guardrail.sl_count >= guardrail.max_daily_sl
      ? 'bg-error'
      : guardrail.sl_count > 0
        ? 'bg-warning'
        : 'bg-success';

    const softBannerHtml = guardrail.daily_target_reached ? `
      <div role="status" class="bg-success-container/80 border border-success/40 rounded-2xl px-4 py-3 flex items-start gap-2.5 shadow-lg shadow-midnight-navy/40">
        <span class="material-symbols-outlined text-[18px] text-success mt-0.5 shrink-0" aria-hidden="true">check_circle</span>
        <p class="font-body text-body-sm text-on-success-container text-pretty">
          ${escapeHtml(guardrail.soft_warning_message)}
        </p>
      </div>
    ` : '';

    const lockBtnClasses = guardrail.hard_lock
      ? 'w-10 h-10 rounded-full bg-error-container/85 border border-error/40 text-error inline-flex items-center justify-center transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-error'
      : 'w-10 h-10 rounded-full glass-pill border border-white/15 text-on-surface inline-flex items-center justify-center transition-colors duration-state-change ease-state-change hover:bg-surface-container/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';

    const ctaHtml = guardrail.hard_lock
      ? `
        <button id="primary-trade-cta" type="button" disabled aria-disabled="true" class="w-full inline-flex items-center justify-between gap-4 bg-cta/45 text-on-cta pl-6 pr-2 py-2 rounded-full font-label opacity-55 cursor-not-allowed shadow-lg shadow-midnight-navy/40">
          <span class="font-label text-label-lg text-on-cta">Terkunci hingga 00:00 WIB</span>
          <span class="w-10 h-10 rounded-full bg-on-cta text-cta inline-flex items-center justify-center shrink-0" aria-hidden="true">
            <span class="material-symbols-outlined text-[20px]">lock</span>
          </span>
        </button>
      `
      : `
        <button id="primary-trade-cta" type="button" class="w-full inline-flex items-center justify-between gap-4 bg-cta text-on-cta pl-6 pr-2 py-2 rounded-full font-label shadow-lg shadow-midnight-navy/40 transition-transform duration-state-change ease-state-change hover:scale-[1.01] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          <span class="font-label text-label-lg text-on-cta">+ Catat Trade</span>
          <span class="w-10 h-10 rounded-full bg-on-cta text-cta inline-flex items-center justify-center shrink-0" aria-hidden="true">
            <span class="material-symbols-outlined text-[20px]">arrow_forward</span>
          </span>
        </button>
      `;

    const lockNoteHtml = guardrail.hard_lock
      ? `
        <div class="flex items-start justify-between gap-gutter-sm bg-error-container/40 border border-error/30 rounded-xl px-4 py-2.5">
          <div class="flex items-start gap-2">
            <span class="material-symbols-outlined text-[16px] text-error mt-0.5 shrink-0" aria-hidden="true">lock</span>
            <span class="font-body text-body-sm text-on-error-container text-pretty">${escapeHtml(guardrail.lock_message)}</span>
          </div>
          <span class="font-label text-label-sm text-error shrink-0">Aktif</span>
        </div>
      `
      : `
        <div class="flex items-center justify-between gap-gutter-sm bg-surface-container-low/50 border border-white/10 rounded-xl px-4 py-2.5">
          <div class="flex items-center gap-2">
            <span class="material-symbols-outlined text-[16px] text-primary" aria-hidden="true">verified_user</span>
            <span class="font-body text-body-sm text-on-surface-variant">Reset harian otomatis pukul 00:00 WIB</span>
          </div>
          <span class="font-label text-label-sm text-success shrink-0">Aman</span>
        </div>
      `;

    const expectancyTone = stats.expectancy_idr > 0
      ? 'text-success'
      : stats.expectancy_idr < 0
        ? 'text-error'
        : 'text-on-surface';

    viewRoot.innerHTML = `
      <!-- Top Header -->
      <header class="flex items-center justify-between gap-gutter-md">
        <div class="flex flex-col gap-0.5">
          <span class="font-label text-label-sm text-primary uppercase tracking-wider">TradeLab</span>
          <h1 class="font-headline text-headline-lg-mobile text-on-surface text-balance">Hi Gege, Disiplin Hari Ini!</h1>
        </div>

        <div class="flex items-center gap-gutter-sm shrink-0">
          <button id="toggle-balance-btn" type="button" aria-label="${state.hideBalance ? 'Tampilkan saldo' : 'Sembunyikan saldo'}" aria-pressed="${state.hideBalance}" class="w-10 h-10 rounded-full glass-pill border border-white/15 text-on-surface inline-flex items-center justify-center transition-colors duration-state-change ease-state-change hover:bg-surface-container/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
            <span class="material-symbols-outlined text-[20px]" aria-hidden="true">${state.hideBalance ? 'visibility_off' : 'visibility'}</span>
          </button>

          <button id="toggle-lock-btn" type="button" title="Selesai Trading Hari Ini" aria-label="Selesai Trading Hari Ini" aria-pressed="${guardrail.manual_locked}" class="${lockBtnClasses}">
            <span class="material-symbols-outlined text-[20px]" aria-hidden="true">${guardrail.hard_lock ? 'lock' : 'lock_open'}</span>
          </button>
        </div>
      </header>

      <main class="flex flex-col gap-gutter-lg">
        ${softBannerHtml}

        <!-- Hero Balance Card (Frosted Glass) -->
        <section aria-label="Ringkasan Saldo dan Guardrail" class="relative glass-card border border-white/15 rounded-2xl p-5 flex flex-col gap-gutter-lg">
          <div class="flex items-start justify-between gap-gutter-md">
            <div class="flex flex-col gap-1 min-w-0">
              <span class="font-label text-label-md text-on-surface-variant">Total Ekuitas</span>
              <p class="font-display text-display-lg-mobile text-on-surface tabular-nums truncate">${formatIdr(stats.current_balance)}</p>
            </div>
            <span role="status" class="inline-flex items-center gap-1 ${isPositivePnl ? 'bg-success-container text-on-success-container border-success/30' : 'bg-error-container text-on-error-container border-error/30'} border px-3 py-1 rounded-full shrink-0">
              <span class="material-symbols-outlined text-[14px]" aria-hidden="true">${isPositivePnl ? 'trending_up' : 'trending_down'}</span>
              <span class="font-label text-label-sm tabular-nums">${netPctStr}</span>
            </span>
          </div>

          <!-- Daily Guardrail Status Bar -->
          <div class="pt-3 border-t border-white/10 flex flex-wrap items-center gap-gutter-sm">
            <div class="inline-flex items-center gap-1.5 bg-surface-container/75 border border-white/10 px-3 py-1.5 rounded-full">
              <span class="w-2 h-2 rounded-full ${entryDotColor}" aria-hidden="true"></span>
              <span class="font-label text-label-sm text-on-surface tabular-nums">Entry ${guardrail.entry_count}/${guardrail.max_daily_entry}</span>
            </div>
            <div class="inline-flex items-center gap-1.5 bg-surface-container/75 border border-white/10 px-3 py-1.5 rounded-full">
              <span class="w-2 h-2 rounded-full ${slDotColor}" aria-hidden="true"></span>
              <span class="font-label text-label-sm text-on-surface tabular-nums">SL ${guardrail.sl_count}/${guardrail.max_daily_sl}</span>
            </div>
            <div class="inline-flex items-center gap-1.5 bg-surface-container/75 border ${guardrail.daily_target_reached ? 'border-success/40' : 'border-white/10'} px-3 py-1.5 rounded-full">
              <span class="material-symbols-outlined text-[14px] ${guardrail.daily_target_reached ? 'text-success' : 'text-primary'}" aria-hidden="true">flag</span>
              <span class="font-label text-label-sm text-on-surface tabular-nums">Target ${formatIdr(guardrail.daily_pnl, { signed: guardrail.daily_pnl < 0 })} / ${formatIdr(guardrail.daily_target)}</span>
            </div>
          </div>
        </section>

        <!-- Radial Progress Gauge Card -->
        <section aria-label="Progres Pengumpulan Data" class="glass-card border border-white/15 rounded-2xl p-5 flex flex-col items-center gap-gutter-sm">
          <div class="w-full flex items-center justify-between">
            <span class="font-label text-label-md text-on-surface-variant">Target Sampel</span>
            <span class="font-label text-label-sm text-primary tabular-nums">${stats.sample_progress_pct.toFixed(stats.sample_progress_pct % 1 === 0 ? 0 : 1)}% Selesai</span>
          </div>

          <div class="relative w-full max-w-[260px] flex flex-col items-center pt-2">
            <svg viewBox="0 0 240 140" class="w-full h-auto overflow-visible" role="img" aria-label="Progres ${stats.closed_count} dari ${stats.target_samples} trade">
              <defs>
                <linearGradient id="gaugeArcGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stop-color="#38BDF8"></stop>
                  <stop offset="100%" stop-color="#10B981"></stop>
                </linearGradient>
              </defs>

              <g id="gauge-ticks" stroke="#94A3B8" stroke-opacity="0.35" stroke-width="1.5" stroke-linecap="round">
                <line x1="16" y1="120" x2="24" y2="120"></line>
                <line x1="17.6" y1="101.9" x2="25.5" y2="103.3"></line>
                <line x1="22.3" y1="84.4" x2="29.8" y2="87.2"></line>
                <line x1="29.9" y1="68.0" x2="36.9" y2="72.0"></line>
                <line x1="40.3" y1="53.1" x2="46.5" y2="58.3"></line>
                <line x1="53.1" y1="40.3" x2="58.3" y2="46.5"></line>
                <line x1="68.0" y1="29.9" x2="72.0" y2="36.9"></line>
                <line x1="84.4" y1="22.3" x2="87.2" y2="29.8"></line>
                <line x1="101.9" y1="17.6" x2="103.3" y2="25.5"></line>
                <line x1="120" y1="16" x2="120" y2="24"></line>
                <line x1="138.1" y1="17.6" x2="136.7" y2="25.5"></line>
                <line x1="155.6" y1="22.3" x2="152.8" y2="29.8"></line>
                <line x1="172.0" y1="29.9" x2="168.0" y2="36.9"></line>
                <line x1="186.9" y1="40.3" x2="181.7" y2="46.5"></line>
                <line x1="199.7" y1="53.1" x2="193.5" y2="58.3"></line>
                <line x1="210.1" y1="68.0" x2="203.1" y2="72.0"></line>
                <line x1="217.7" y1="84.4" x2="210.2" y2="87.2"></line>
                <line x1="222.4" y1="101.9" x2="214.5" y2="103.3"></line>
                <line x1="224" y1="120" x2="216" y2="120"></line>
              </g>

              <path d="M 34 120 A 86 86 0 0 1 206 120" fill="none" stroke="#1E3358" stroke-width="12" stroke-linecap="round"></path>
              ${stats.closed_count > 0 ? `<path d="M 34 120 A 86 86 0 0 1 206 120" fill="none" stroke="#38BDF8" stroke-opacity="0.22" stroke-width="18" stroke-linecap="round" stroke-dasharray="${gaugeDash} 270.2" class="gauge-arc-animated"></path><path d="M 34 120 A 86 86 0 0 1 206 120" fill="none" stroke="url(#gaugeArcGrad)" stroke-width="12" stroke-linecap="round" stroke-dasharray="${gaugeDash} 270.2" class="gauge-arc-animated"></path>` : ''}
            </svg>

            <div class="absolute bottom-1 inset-x-0 flex flex-col items-center gap-0.5 text-center px-2">
              <p class="font-display text-display-lg-mobile text-on-surface tabular-nums">${stats.closed_count} / ${stats.target_samples}</p>
            </div>
          </div>
          <span class="font-body text-body-sm text-center ${stats.closed_count < 50 ? 'text-warning' : 'text-on-surface-variant'} text-pretty">
            ${escapeHtml(stats.phase_label)}
          </span>
        </section>

        <!-- 2x2 Glass Stat Grid -->
        <section aria-label="Metrik Performa" class="grid grid-cols-2 gap-gutter-md items-stretch">
          <article class="h-full glass-card border border-white/15 rounded-2xl p-4 flex flex-col justify-between gap-gutter-sm">
            <div class="flex items-center justify-between gap-1">
              <span class="font-label text-label-sm text-on-surface-variant">Win Rate</span>
              <span class="material-symbols-outlined text-[16px] text-success" aria-hidden="true">check_circle</span>
            </div>
            <p class="font-headline text-headline-lg-mobile text-on-surface tabular-nums">${stats.win_rate_pct.toFixed(stats.win_rate_pct % 1 === 0 ? 0 : 1)}%</p>
          </article>

          <article class="h-full glass-card border border-white/15 rounded-2xl p-4 flex flex-col justify-between gap-gutter-sm">
            <div class="flex items-center justify-between gap-1">
              <span class="font-label text-label-sm text-on-surface-variant">Profit Factor</span>
              <span class="material-symbols-outlined text-[16px] text-primary" aria-hidden="true">bolt</span>
            </div>
            <p class="font-headline text-headline-lg-mobile text-on-surface tabular-nums">${escapeHtml(stats.profit_factor_display)}</p>
          </article>

          <article class="h-full glass-card border border-white/15 rounded-2xl p-4 flex flex-col justify-between gap-gutter-sm">
            <div class="flex items-center justify-between gap-1">
              <span class="font-label text-label-sm text-on-surface-variant">Max Drawdown</span>
              <span class="material-symbols-outlined text-[16px] text-error" aria-hidden="true">south_east</span>
            </div>
            <div class="flex flex-col gap-0.5">
              <p class="font-headline text-headline-lg-mobile text-on-surface tabular-nums">${stats.max_drawdown_pct.toFixed(2)}%</p>
              <span class="font-body text-body-sm text-on-surface-variant tabular-nums">${formatIdr(stats.max_drawdown_idr)}</span>
            </div>
          </article>

          <article class="h-full glass-card border border-white/15 rounded-2xl p-4 flex flex-col justify-between gap-gutter-sm">
            <div class="flex items-center justify-between gap-1">
              <span class="font-label text-label-sm text-on-surface-variant">Discipline Score</span>
              <span class="material-symbols-outlined text-[16px] text-primary" aria-hidden="true">shield</span>
            </div>
            <p class="font-headline text-headline-lg-mobile text-on-surface tabular-nums">${stats.discipline_score_pct.toFixed(stats.discipline_score_pct % 1 === 0 ? 0 : 1)}%</p>
          </article>
        </section>

        <!-- Compact Glass Expectancy Bar -->
        <section aria-label="Expectancy per Trade" class="glass-card border border-white/15 rounded-2xl px-5 py-3.5 flex items-center justify-between gap-gutter-md">
          <div class="flex items-center gap-2">
            <span class="material-symbols-outlined text-[18px] text-primary" aria-hidden="true">query_stats</span>
            <span class="font-label text-label-md text-on-surface-variant">Expectancy / Trade</span>
          </div>
          <p class="font-title text-title-md tabular-nums ${expectancyTone}">${formatIdr(stats.expectancy_idr, { signed: stats.expectancy_idr !== 0 })}</p>
        </section>

        <!-- Equity Curve Card -->
        <section aria-label="Kurva Ekuitas" class="glass-card border border-white/15 rounded-2xl p-5 flex flex-col gap-gutter-md">
          <div class="flex items-center justify-between gap-gutter-sm">
            <div class="flex flex-col gap-0.5">
              <h2 class="font-title text-title-md text-on-surface">Equity Curve</h2>
              <span class="font-body text-body-sm text-on-surface-variant">${stats.closed_count > 0 ? `${stats.closed_count} Transaksi Closed` : `Mulai dari ${formatIdr(config.initial_capital)} (0 trade)`}</span>
            </div>
            <span class="font-label text-label-sm tabular-nums ${isPositivePnl ? 'text-primary' : 'text-error'}">${formatIdr(stats.total_pnl_idr, { signed: stats.total_pnl_idr !== 0 })}</span>
          </div>

          <div class="w-full">
            ${buildEquityCurveSvg(stats.equity_curve, config.initial_capital)}
          </div>
        </section>

        <!-- Primary CTA + Guardrail Status Note -->
        <section aria-label="Aksi Catat Trade" class="flex flex-col gap-gutter-sm pt-1">
          ${ctaHtml}
          ${lockNoteHtml}
        </section>
      </main>
    `;

    document.getElementById('toggle-balance-btn').addEventListener('click', () => {
      setHideBalance(!state.hideBalance);
      render();
    });

    document.getElementById('toggle-lock-btn').addEventListener('click', () => {
      if (guardrail.manual_locked) {
        showToast('Sesi hari ini sudah dikunci manual hingga 00:00 WIB besok.', 'info');
        return;
      }
      showManualLockModal();
    });

    const ctaBtn = document.getElementById('primary-trade-cta');
    if (ctaBtn && !guardrail.hard_lock) {
      ctaBtn.addEventListener('click', () => {
        if (guardrail.soft_warning) {
          showSoftWarningModal(guardrail.soft_warning_message, () => navigate('/catat'));
        } else {
          navigate('/catat');
        }
      });
    }
  }

  // --- View 2: Catat Trade (Exact Stitch Layout) ---

  function computeFormRrAndError() {
    const dir = state.form.direction;
    const e = parseDecimal(state.form.entry_price);
    const sl = parseDecimal(state.form.sl_price);
    const tp = parseDecimal(state.form.tp_price);

    const hasAll = Number.isFinite(e) && e > 0 && Number.isFinite(sl) && sl > 0 && Number.isFinite(tp) && tp > 0;
    if (!hasAll) {
      return { rrText: '—', valid: false, error: '' };
    }

    if (dir === 'BUY' && !(sl < e && e < tp)) {
      return { rrText: '—', valid: false, error: 'Untuk BUY, harga wajib memenuhi SL < Entry < TP.' };
    }
    if (dir === 'SELL' && !(tp < e && e < sl)) {
      return { rrText: '—', valid: false, error: 'Untuk SELL, harga wajib memenuhi TP < Entry < SL.' };
    }

    const riskDist = Math.abs(e - sl);
    const rewardDist = Math.abs(tp - e);
    if (riskDist === 0) {
      return { rrText: '—', valid: false, error: 'Jarak Entry dan SL tidak boleh 0.' };
    }
    const rr = Math.round((rewardDist / riskDist) * 100) / 100;
    return { rrText: `1:${rr.toFixed(2)}`, valid: true, error: '' };
  }

  function renderCatatTrade() {
    const { config, guardrail } = state.dashboard;
    if (!state.form.pair) {
      state.form.pair = config.default_pair || 'XAUUSD';
    }
    const calc = computeFormRrAndError();

    const bannerHtml = guardrail.hard_lock
      ? `
        <div role="alert" class="w-full bg-error-container/80 border border-error/40 rounded-2xl px-4 py-3 flex items-start gap-2.5">
          <span class="material-symbols-outlined text-[18px] text-error mt-0.5 shrink-0" aria-hidden="true">lock</span>
          <span class="font-body text-body-sm text-on-error-container text-pretty">${escapeHtml(guardrail.lock_message)}</span>
        </div>
      `
      : guardrail.soft_warning
        ? `
          <div role="status" class="w-full bg-success-container/80 border border-success/40 rounded-2xl px-4 py-3 flex items-start gap-2.5">
            <span class="material-symbols-outlined text-[18px] text-success mt-0.5 shrink-0" aria-hidden="true">flag</span>
            <span class="font-body text-body-sm text-on-success-container text-pretty">${escapeHtml(guardrail.soft_warning_message)}</span>
          </div>
        `
        : '';

    const isBuy = state.form.direction === 'BUY';

    viewRoot.innerHTML = `
      <!-- Top Bar -->
      <header class="flex items-center gap-gutter-md">
        <button id="back-to-dashboard" type="button" aria-label="Kembali ke Dashboard" class="w-10 h-10 rounded-full glass-pill border border-white/15 text-on-surface inline-flex items-center justify-center shrink-0 transition-colors duration-state-change ease-state-change hover:bg-surface-container/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          <span class="material-symbols-outlined text-[20px]" aria-hidden="true">arrow_back</span>
        </button>
        <h1 class="font-headline text-headline-lg-mobile text-on-surface">Catat Pending Order</h1>
      </header>

      <main class="flex flex-col gap-gutter-lg flex-1">
        <!-- Guardrail Quota Pill -->
        <div role="status" class="w-full bg-primary-container/75 border border-primary/30 rounded-full px-4 py-2 flex items-center justify-center gap-2">
          <span class="material-symbols-outlined text-[16px] text-primary" aria-hidden="true">shield</span>
          <span class="font-label text-label-md text-on-primary-container tabular-nums">Sisa Kuota: ${guardrail.remaining_entry} Entry • ${guardrail.remaining_sl} SL</span>
        </div>

        ${bannerHtml}

        <!-- Segmented Toggle: BUY / SELL -->
        <div role="group" aria-label="Arah Transaksi" class="glass-card border border-white/15 p-1.5 rounded-full grid grid-cols-2 gap-1.5">
          <button id="btn-buy" type="button" aria-pressed="${isBuy}" class="py-2.5 rounded-full font-label transition-colors duration-state-change ease-state-change ${isBuy ? 'bg-success text-on-success shadow-lg shadow-success/20' : 'text-on-surface-variant hover:text-on-surface'}">
            <span class="font-label text-label-lg">BUY</span>
          </button>
          <button id="btn-sell" type="button" aria-pressed="${!isBuy}" class="py-2.5 rounded-full font-label transition-colors duration-state-change ease-state-change ${!isBuy ? 'bg-error text-on-error shadow-lg shadow-error/20' : 'text-on-surface-variant hover:text-on-surface'}">
            <span class="font-label text-label-lg">SELL</span>
          </button>
        </div>

        <!-- Form Inputs Card -->
        <form id="trade-form" class="flex flex-col gap-gutter-lg" novalidate>
          <div class="glass-card border border-white/15 rounded-2xl p-5 flex flex-col gap-gutter-lg">
            <label class="flex flex-col gap-1.5">
              <span class="font-label text-label-md text-on-surface-variant">Pair</span>
              <input id="input-pair" type="text" value="${escapeHtml(state.form.pair)}" placeholder="XAUUSD" class="w-full bg-surface-container/70 border border-white/15 rounded-md px-4 py-3 font-input text-input-md text-on-surface placeholder:text-on-surface-variant/60 uppercase focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary">
            </label>

            <label class="flex flex-col gap-1.5">
              <span class="font-label text-label-md text-on-surface-variant">Entry Price</span>
              <div class="relative flex items-center">
                <span class="material-symbols-outlined text-[18px] text-primary absolute left-3.5 pointer-events-none" aria-hidden="true">candlestick_chart</span>
                <input id="input-entry" type="text" inputmode="decimal" value="${escapeHtml(state.form.entry_price)}" placeholder="0.00" class="w-full bg-surface-container/70 border border-white/15 rounded-md pl-10 pr-4 py-3 font-input text-input-md text-on-surface placeholder:text-on-surface-variant/60 tabular-nums focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary">
              </div>
            </label>

            <div class="grid grid-cols-2 gap-gutter-md">
              <label class="flex flex-col gap-1.5">
                <span class="font-label text-label-md text-error">Stop Loss (SL)</span>
                <input id="input-sl" type="text" inputmode="decimal" value="${escapeHtml(state.form.sl_price)}" placeholder="0.00" class="w-full bg-surface-container/70 border border-error/30 rounded-md px-3.5 py-3 font-input text-input-md text-on-surface placeholder:text-on-surface-variant/60 tabular-nums focus:outline-none focus:border-error focus:ring-1 focus:ring-error">
              </label>

              <label class="flex flex-col gap-1.5">
                <span class="font-label text-label-md text-success">Take Profit (TP)</span>
                <input id="input-tp" type="text" inputmode="decimal" value="${escapeHtml(state.form.tp_price)}" placeholder="0.00" class="w-full bg-surface-container/70 border border-success/30 rounded-md px-3.5 py-3 font-input text-input-md text-on-surface placeholder:text-on-surface-variant/60 tabular-nums focus:outline-none focus:border-success focus:ring-1 focus:ring-success">
              </label>
            </div>

            <div id="price-error-box" ${calc.error ? '' : 'hidden'} class="bg-error-container/60 border border-error/35 rounded-xl px-3.5 py-2 flex items-center gap-2">
              <span class="material-symbols-outlined text-[16px] text-error shrink-0" aria-hidden="true">error</span>
              <span id="price-error-text" class="font-body text-body-sm text-on-error-container">${escapeHtml(calc.error)}</span>
            </div>

            <!-- Session Selector Pills -->
            <div class="flex flex-col gap-2">
              <span class="font-label text-label-md text-on-surface-variant">Session</span>
              <div role="group" aria-label="Pilih Sesi Trading" class="grid grid-cols-3 gap-gutter-sm">
                ${['ASIA', 'LONDON', 'NY'].map((sess) => {
                  const active = state.form.session === sess;
                  return `
                    <button type="button" data-session="${sess}" aria-pressed="${active}" class="session-pill py-2 rounded-full border font-label text-label-md transition-colors duration-state-change ease-state-change ${active ? 'border-primary/50 bg-primary/20 text-primary' : 'border-white/15 bg-surface-container/60 text-on-surface-variant'}">
                      ${formatSessionLabel(sess)}
                    </button>
                  `;
                }).join('')}
              </div>
            </div>
          </div>

          <!-- Auto-Calculated Preview Card -->
          <section aria-label="Kalkulasi Risiko" class="glass-card border border-primary/25 rounded-2xl p-4 grid grid-cols-2 gap-gutter-md">
            <div class="flex flex-col gap-0.5">
              <span class="font-label text-label-sm text-on-surface-variant">Planned R:R</span>
              <p id="calc-rr" class="font-headline text-headline-md text-primary tabular-nums">${escapeHtml(calc.rrText)}</p>
            </div>
            <div class="flex flex-col gap-0.5 items-end text-right">
              <span class="font-label text-label-sm text-on-surface-variant">Est. Risk</span>
              <p id="calc-risk" class="font-headline text-headline-md text-on-surface tabular-nums">${formatIdr(config.risk_per_trade)}</p>
            </div>
          </section>

          <!-- Discipline Toggle & Notes -->
          <section aria-label="Checklist Disiplin" class="glass-card border border-white/15 rounded-2xl p-5 flex flex-col gap-gutter-md">
            <div class="flex items-center justify-between gap-gutter-md">
              <div class="flex flex-col gap-0.5">
                <span class="font-title text-title-md text-on-surface">Sesuai Plan?</span>
                <span id="plan-status-text" class="font-body text-body-sm ${state.form.is_following_plan ? 'text-success' : 'text-error'}">${state.form.is_following_plan ? 'Ya — Eksekusi sesuai SOP' : 'Tidak — Impulsif / Di luar plan'}</span>
              </div>
              <button id="plan-toggle" type="button" role="switch" aria-checked="${state.form.is_following_plan}" aria-label="Sesuai Plan" class="w-14 h-8 rounded-full p-1 flex items-center transition-colors duration-state-change ease-state-change shrink-0 ${state.form.is_following_plan ? 'bg-success justify-end' : 'bg-surface-container-high justify-start'} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <span class="w-6 h-6 rounded-full bg-cta shadow-md"></span>
              </button>
            </div>

            <label class="flex flex-col gap-1.5">
              <span class="font-label text-label-md text-on-surface-variant">Catatan Singkat</span>
              <input id="input-notes" type="text" value="${escapeHtml(state.form.notes)}" placeholder="Contoh: Sweep liquidity H1 + konfirmasi BOS" class="w-full bg-surface-container/70 border border-white/15 rounded-md px-4 py-3 font-input text-input-md text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary">
            </label>
          </section>

          <!-- Submit CTA -->
          <div class="pt-1">
            <button id="save-order-btn" type="submit" ${guardrail.hard_lock ? 'disabled' : ''} class="w-full inline-flex items-center justify-between gap-4 ${guardrail.hard_lock ? 'bg-cta/45 opacity-55 cursor-not-allowed' : 'bg-cta hover:scale-[1.01] active:scale-[0.98]'} text-on-cta pl-6 pr-2 py-2 rounded-full font-label shadow-lg shadow-midnight-navy/40 transition-transform duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              <span class="font-label text-label-lg text-on-cta">${guardrail.hard_lock ? 'Terkunci hingga 00:00 WIB' : 'Simpan Order'}</span>
              <span class="w-10 h-10 rounded-full bg-on-cta text-cta inline-flex items-center justify-center shrink-0" aria-hidden="true">
                <span class="material-symbols-outlined text-[20px]">${guardrail.hard_lock ? 'lock' : 'arrow_forward'}</span>
              </span>
            </button>
          </div>
        </form>
      </main>
    `;

    document.getElementById('back-to-dashboard').addEventListener('click', () => navigate('/'));

    const refreshPreview = () => {
      const next = computeFormRrAndError();
      document.getElementById('calc-rr').textContent = next.rrText;
      const errBox = document.getElementById('price-error-box');
      const errText = document.getElementById('price-error-text');
      if (next.error) {
        errBox.hidden = false;
        errText.textContent = next.error;
      } else {
        errBox.hidden = true;
        errText.textContent = '';
      }
    };

    const btnBuy = document.getElementById('btn-buy');
    const btnSell = document.getElementById('btn-sell');
    const setDirection = (dir) => {
      state.form.direction = dir;
      btnBuy.setAttribute('aria-pressed', String(dir === 'BUY'));
      btnSell.setAttribute('aria-pressed', String(dir === 'SELL'));
      btnBuy.className = `py-2.5 rounded-full font-label transition-colors duration-state-change ease-state-change ${dir === 'BUY' ? 'bg-success text-on-success shadow-lg shadow-success/20' : 'text-on-surface-variant hover:text-on-surface'}`;
      btnSell.className = `py-2.5 rounded-full font-label transition-colors duration-state-change ease-state-change ${dir === 'SELL' ? 'bg-error text-on-error shadow-lg shadow-error/20' : 'text-on-surface-variant hover:text-on-surface'}`;
      refreshPreview();
    };
    btnBuy.addEventListener('click', () => setDirection('BUY'));
    btnSell.addEventListener('click', () => setDirection('SELL'));

    document.getElementById('input-pair').addEventListener('input', (e) => {
      state.form.pair = e.target.value.toUpperCase();
    });
    document.getElementById('input-entry').addEventListener('input', (e) => {
      state.form.entry_price = e.target.value;
      refreshPreview();
    });
    document.getElementById('input-sl').addEventListener('input', (e) => {
      state.form.sl_price = e.target.value;
      refreshPreview();
    });
    document.getElementById('input-tp').addEventListener('input', (e) => {
      state.form.tp_price = e.target.value;
      refreshPreview();
    });
    document.getElementById('input-notes').addEventListener('input', (e) => {
      state.form.notes = e.target.value;
    });

    const sessionBtns = viewRoot.querySelectorAll('.session-pill');
    sessionBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.form.session = btn.getAttribute('data-session');
        sessionBtns.forEach((b) => {
          const active = b.getAttribute('data-session') === state.form.session;
          b.setAttribute('aria-pressed', String(active));
          b.className = `session-pill py-2 rounded-full border font-label text-label-md transition-colors duration-state-change ease-state-change ${active ? 'border-primary/50 bg-primary/20 text-primary' : 'border-white/15 bg-surface-container/60 text-on-surface-variant'}`;
        });
      });
    });

    const planToggle = document.getElementById('plan-toggle');
    const planText = document.getElementById('plan-status-text');
    planToggle.addEventListener('click', () => {
      state.form.is_following_plan = !state.form.is_following_plan;
      const isPlan = state.form.is_following_plan;
      planToggle.setAttribute('aria-checked', String(isPlan));
      planToggle.className = `w-14 h-8 rounded-full p-1 flex items-center transition-colors duration-state-change ease-state-change shrink-0 ${isPlan ? 'bg-success justify-end' : 'bg-surface-container-high justify-start'} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary`;
      planText.textContent = isPlan ? 'Ya — Eksekusi sesuai SOP' : 'Tidak — Impulsif / Di luar plan';
      planText.className = `font-body text-body-sm ${isPlan ? 'text-success' : 'text-error'}`;
    });

    const submitTrade = async (overrideSoftWarning = false) => {
      const payload = {
        pair: state.form.pair.trim() || config.default_pair,
        direction: state.form.direction,
        entry_price: state.form.entry_price,
        sl_price: state.form.sl_price,
        tp_price: state.form.tp_price,
        session: state.form.session,
        is_following_plan: state.form.is_following_plan,
        notes: state.form.notes.trim(),
        confirm_override_daily_target: overrideSoftWarning,
      };

      const { ok, status, data } = await apiFetch('/api/trades', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      if (status === 409 && data.requires_confirmation) {
        showSoftWarningModal(data.error, () => submitTrade(true));
        return;
      }

      if (!ok) {
        showToast(data.error || 'Gagal menyimpan order.', 'error');
        if (data.guardrail && state.dashboard) {
          state.dashboard.guardrail = data.guardrail;
          render();
        }
        return;
      }

      // Reset numeric draft fields on success
      state.form.entry_price = '';
      state.form.sl_price = '';
      state.form.tp_price = '';
      state.form.notes = '';
      state.form.is_following_plan = true;

      invalidateCache();
      showToast('Pending order berhasil dicatat!', 'success');
      await navigate('/jurnal', { force: true });
    };

    document.getElementById('trade-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (guardrail.hard_lock) {
        showToast(guardrail.lock_message, 'error');
        return;
      }
      const check = computeFormRrAndError();
      if (!check.valid) {
        showToast(check.error || 'Entry, SL, dan TP wajib diisi dengan benar.', 'error');
        return;
      }
      if (guardrail.soft_warning) {
        showSoftWarningModal(guardrail.soft_warning_message, () => submitTrade(true));
      } else {
        await submitTrade(false);
      }
    });
  }

  // --- View 3: Jurnal Transaksi (Exact Stitch Layout) ---

  function buildTradeCardHtml(trade) {
    const isClosed = trade.status === 'CLOSED';
    const isCancelled = trade.status === 'CANCELLED';
    const isPending = trade.status === 'PENDING';
    const isOpen = trade.status === 'OPEN';

    let badgeHtml = '';
    let rightReadoutHtml = '';
    let borderClass = 'border-white/15';

    if (isClosed) {
      if (trade.result === 'TP') {
        badgeHtml = '<span class="inline-flex items-center bg-success-container text-on-success-container border border-success/30 px-2.5 py-0.5 rounded-full font-label text-label-sm">TP</span>';
      } else if (trade.result === 'SL') {
        badgeHtml = '<span class="inline-flex items-center bg-error-container text-on-error-container border border-error/30 px-2.5 py-0.5 rounded-full font-label text-label-sm">SL</span>';
      } else {
        badgeHtml = '<span class="inline-flex items-center bg-primary-container text-on-primary-container border border-primary/30 px-2.5 py-0.5 rounded-full font-label text-label-sm">BEP</span>';
      }
      const pnlColor = trade.pnl_idr > 0 ? 'text-success' : trade.pnl_idr < 0 ? 'text-error' : 'text-on-surface-variant';
      rightReadoutHtml = `<p class="font-headline text-headline-md ${pnlColor} tabular-nums shrink-0">${formatIdr(trade.pnl_idr, { signed: trade.pnl_idr !== 0 })}</p>`;
    } else if (isCancelled) {
      badgeHtml = '<span class="inline-flex items-center bg-surface-container text-on-surface-variant border border-white/10 px-2.5 py-0.5 rounded-full font-label text-label-sm">CANCELLED</span>';
      rightReadoutHtml = `<p class="font-label text-label-md text-on-surface-variant tabular-nums shrink-0">Dibatalkan</p>`;
      borderClass = 'border-white/10 opacity-75';
    } else if (isOpen) {
      badgeHtml = '<span class="inline-flex items-center bg-primary-container text-on-primary-container border border-primary/30 px-2.5 py-0.5 rounded-full font-label text-label-sm">OPEN</span>';
      rightReadoutHtml = `<p class="font-label text-label-md text-primary tabular-nums shrink-0">Est. 1:${Number(trade.planned_rr).toFixed(2)}</p>`;
      borderClass = 'border-primary/30';
    } else {
      badgeHtml = '<span class="inline-flex items-center bg-warning-container text-on-warning-container border border-warning/30 px-2.5 py-0.5 rounded-full font-label text-label-sm">PENDING</span>';
      rightReadoutHtml = `<p class="font-label text-label-md text-on-surface-variant tabular-nums shrink-0">Est. 1:${Number(trade.planned_rr).toFixed(2)}</p>`;
      borderClass = 'border-warning/30';
    }

    const planBadge = trade.is_following_plan
      ? `<span class="inline-flex items-center gap-1 bg-primary-container text-on-primary-container border border-primary/30 px-3 py-1 rounded-full">
           <span class="material-symbols-outlined text-[14px]" aria-hidden="true">check_circle</span>
           <span class="font-label text-label-sm">Sesuai Plan</span>
         </span>`
      : `<span class="inline-flex items-center gap-1 bg-error-container text-on-error-container border border-error/30 px-3 py-1 rounded-full">
           <span class="material-symbols-outlined text-[14px]" aria-hidden="true">cancel</span>
           <span class="font-label text-label-sm">Di Luar Plan</span>
         </span>`;

    const notesHtml = trade.notes
      ? `<p class="font-body text-body-sm text-on-surface-variant/90 bg-surface-container/40 rounded-lg px-3 py-2 text-pretty">${escapeHtml(trade.notes)}</p>`
      : '';

    const footerHtml = isClosed || isCancelled
      ? `
        <footer class="flex items-center justify-between pt-2 border-t border-white/10">
          ${planBadge}
          <span class="font-label text-label-sm text-on-surface-variant tabular-nums">R:R 1:${Number(trade.planned_rr).toFixed(2)}</span>
        </footer>
      `
      : `
        <footer class="flex flex-col gap-gutter-sm pt-2 border-t border-white/10">
          <div class="grid grid-cols-3 gap-gutter-sm">
            <button type="button" data-action="close-tp" data-trade-id="${trade.id}" class="py-2 rounded-full bg-success-container text-on-success-container border border-success/30 font-label text-label-sm transition-colors hover:bg-success hover:text-on-success">Hit TP</button>
            <button type="button" data-action="close-sl" data-trade-id="${trade.id}" class="py-2 rounded-full bg-error-container text-on-error-container border border-error/30 font-label text-label-sm transition-colors hover:bg-error hover:text-on-error">Hit SL</button>
            <button type="button" data-action="close-bep" data-trade-id="${trade.id}" class="py-2 rounded-full bg-primary-container text-on-primary-container border border-primary/30 font-label text-label-sm transition-colors hover:bg-primary hover:text-on-primary">BEP</button>
          </div>
          ${isPending ? `
            <div class="grid grid-cols-2 gap-gutter-sm">
              <button type="button" data-action="mark-open" data-trade-id="${trade.id}" class="py-1.5 rounded-full bg-surface-container/80 text-primary border border-primary/25 font-label text-label-sm transition-colors hover:bg-primary/20">Tandai OPEN</button>
              <button type="button" data-action="cancel" data-trade-id="${trade.id}" class="py-1.5 rounded-full bg-surface-container text-on-surface-variant border border-white/10 font-label text-label-sm transition-colors hover:text-on-surface">Cancel Order</button>
            </div>
          ` : ''}
        </footer>
      `;

    return `
      <article class="trade-card glass-card border ${borderClass} rounded-2xl p-5 flex flex-col gap-gutter-md">
        <header class="flex items-start justify-between gap-gutter-sm">
          <div class="flex flex-col gap-0.5 min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <h2 class="font-title text-title-md text-on-surface">${escapeHtml(trade.pair)} • ${escapeHtml(trade.direction)}</h2>
              ${badgeHtml}
            </div>
            <span class="font-body text-body-sm text-on-surface-variant">${escapeHtml(formatShortDateId(trade.trade_date))} • ${escapeHtml(formatSessionLabel(trade.session))}</span>
          </div>
          ${rightReadoutHtml}
        </header>

        <p class="font-mono text-mono-md text-on-surface-variant tabular-nums">
          Entry ${formatPrice(trade.entry_price)} • SL ${formatPrice(trade.sl_price)} • TP ${formatPrice(trade.tp_price)}
        </p>

        ${notesHtml}
        ${footerHtml}
      </article>
    `;
  }

  function renderJurnal() {
    const { guardrail } = state.dashboard;
    const filtered = state.trades.filter((t) => {
      if (state.journalFilter === 'pending') return t.status === 'PENDING' || t.status === 'OPEN';
      if (state.journalFilter === 'closed') return t.status === 'CLOSED';
      return true;
    });

    const listHtml = !state.tradesLoaded
      ? `
        <div class="glass-card border border-white/15 rounded-2xl p-6 text-center">
          <span class="font-label text-label-md text-on-surface-variant">Memuat riwayat transaksi...</span>
        </div>
      `
      : filtered.length === 0
      ? `
        <div class="glass-card border border-white/15 rounded-2xl p-7 flex flex-col items-center text-center gap-gutter-md">
          <span class="w-14 h-14 rounded-full bg-surface-container border border-white/10 inline-flex items-center justify-center text-primary">
            <span class="material-symbols-outlined text-[28px]" aria-hidden="true">menu_book</span>
          </span>
          <div class="flex flex-col gap-1">
            <h2 class="font-title text-title-md text-on-surface">Belum Ada Transaksi</h2>
            <p class="font-body text-body-sm text-on-surface-variant text-pretty">
              ${state.journalFilter === 'all'
                ? 'Mulai eksperimen trading 2027 Anda dengan mencatat pending order pertama.'
                : 'Tidak ada transaksi pada filter ini.'}
            </p>
          </div>
          ${state.journalFilter === 'all' && !guardrail.hard_lock ? `
            <button id="empty-catat-btn" type="button" class="inline-flex items-center gap-2 bg-cta text-on-cta px-5 py-2.5 rounded-full font-label text-label-md shadow-lg">
              <span>+ Catat Trade</span>
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">arrow_forward</span>
            </button>
          ` : ''}
        </div>
      `
      : filtered.map(buildTradeCardHtml).join('');

    viewRoot.innerHTML = `
      <!-- Top Header -->
      <header class="flex items-center justify-between gap-gutter-md">
        <div class="flex flex-col gap-0.5">
          <span class="font-label text-label-sm text-primary uppercase tracking-wider">Evaluasi</span>
          <h1 class="font-headline text-headline-lg-mobile text-on-surface">Jurnal Transaksi</h1>
        </div>

        <button id="export-csv-btn" type="button" class="inline-flex items-center gap-1.5 glass-pill border border-white/15 text-on-surface px-3.5 py-2 rounded-full font-label transition-colors duration-state-change ease-state-change hover:bg-surface-container/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary shrink-0">
          <span class="material-symbols-outlined text-[16px] text-primary" aria-hidden="true">download</span>
          <span class="font-label text-label-sm text-on-surface">Export CSV</span>
        </button>
      </header>

      <main class="flex flex-col gap-gutter-lg">
        <!-- Filter Pills -->
        <div role="tablist" aria-label="Filter status transaksi" class="w-full grid grid-cols-3 gap-1 glass-card border border-white/15 p-1.5 rounded-full">
          ${[
            { key: 'all', label: 'Semua' },
            { key: 'pending', label: 'Pending/Open' },
            { key: 'closed', label: 'Closed' },
          ].map((tab) => {
            const active = state.journalFilter === tab.key;
            return `
              <button role="tab" data-filter="${tab.key}" aria-selected="${active}" class="filter-pill py-1.5 rounded-full transition-colors duration-state-change ease-state-change ${active ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-on-surface'}">
                <span class="font-label text-label-md">${tab.label}</span>
              </button>
            `;
          }).join('')}
        </div>

        <!-- Trade History List -->
        <section aria-label="Daftar Riwayat Trade" class="flex flex-col gap-gutter-md">
          ${listHtml}
        </section>
      </main>
    `;

    document.getElementById('export-csv-btn').addEventListener('click', downloadCsv);

    viewRoot.querySelectorAll('.filter-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.journalFilter = btn.getAttribute('data-filter');
        renderJurnal();
      });
    });

    const emptyCatat = document.getElementById('empty-catat-btn');
    if (emptyCatat) {
      emptyCatat.addEventListener('click', () => {
        if (guardrail.soft_warning) {
          showSoftWarningModal(guardrail.soft_warning_message, () => navigate('/catat'));
        } else {
          navigate('/catat');
        }
      });
    }

    viewRoot.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const action = btn.getAttribute('data-action');
        const id = Number(btn.getAttribute('data-trade-id'));
        const trade = state.trades.find((t) => t.id === id);
        if (!trade) return;

        if (action === 'close-tp') {
          openCloseTradeModal(trade, 'TP');
        } else if (action === 'close-sl') {
          openCloseTradeModal(trade, 'SL');
        } else if (action === 'close-bep') {
          openCloseTradeModal(trade, 'BEP');
        } else if (action === 'mark-open') {
          const { ok, data } = await apiFetch(`/api/trades/${trade.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'OPEN' }),
          });
          if (ok) {
            invalidateCache();
            showToast('Status trade diubah menjadi OPEN.', 'info');
            await Promise.all([
              refreshDashboard({ force: true }),
              refreshTrades({ force: true }),
            ]);
            renderJurnal();
          } else {
            showToast(data.error || 'Gagal memperbarui status.', 'error');
          }
        } else if (action === 'cancel') {
          showConfirmModal({
            title: 'Batalkan Pending Order?',
            message: 'Order yang dibatalkan tidak dihitung ke dalam kuota entry harian maupun statistik.',
            icon: 'cancel',
            tone: 'warning',
            confirmLabel: 'Ya, Batalkan',
            cancelLabel: 'Kembali',
            onConfirm: async () => {
              const { ok, data } = await apiFetch(`/api/trades/${trade.id}`, {
                method: 'PATCH',
                body: JSON.stringify({ status: 'CANCELLED' }),
              });
              if (ok) {
                invalidateCache();
                showToast('Pending order dibatalkan.', 'info');
                await Promise.all([
                  refreshDashboard({ force: true }),
                  refreshTrades({ force: true }),
                ]);
                renderJurnal();
              } else {
                showToast(data.error || 'Gagal membatalkan order.', 'error');
              }
            },
          });
        }
      });
    });
  }

  // --- View 4: Pengaturan (Exact Stitch Layout) ---

  function renderPengaturan() {
    const { config, configs, stats } = state.dashboard;
    let draftMaxEntry = config.max_daily_entry;
    let draftMaxSl = config.max_daily_sl;
    const hasMultipleConfigs = Array.isArray(configs) && configs.length > 1;

    viewRoot.innerHTML = `
      <!-- Top Header -->
      <header class="flex items-center justify-between gap-gutter-sm">
        <div class="flex flex-col gap-0.5 shrink-0">
          <span class="font-label text-label-sm text-primary uppercase tracking-wider">Konfigurasi</span>
          <h1 class="font-headline text-headline-lg-mobile text-on-surface">Pengaturan</h1>
        </div>

        <button id="strategy-badge-btn" type="button" class="inline-flex items-center gap-1.5 bg-primary-container/85 text-on-primary-container border border-primary/30 px-3 py-1.5 rounded-full min-w-0 max-w-[205px] ${hasMultipleConfigs ? 'cursor-pointer hover:bg-primary-container' : 'cursor-default'}">
          <span class="w-1.5 h-1.5 rounded-full bg-primary shrink-0" aria-hidden="true"></span>
          <span class="font-label text-label-sm truncate">${escapeHtml(config.name)}</span>
          ${hasMultipleConfigs ? '<span class="material-symbols-outlined text-[14px] shrink-0">expand_more</span>' : ''}
        </button>
      </header>

      <main class="flex flex-col gap-gutter-lg">
        <!-- Experiment Protection Banner -->
        <section aria-label="Proteksi Fase Eksperimen" class="bg-warning-container/60 border border-warning/30 rounded-2xl p-4 flex flex-col gap-gutter-md shadow-lg shadow-midnight-navy/30">
          <div class="flex items-start gap-gutter-md">
            <span class="w-9 h-9 rounded-full bg-warning-container text-on-warning-container border border-warning/30 inline-flex items-center justify-center shrink-0" aria-hidden="true">
              <span class="material-symbols-outlined text-[18px]">lock</span>
            </span>
            <p class="font-body text-body-sm text-on-warning-container text-pretty">
              Fase Eksperimen Aktif (${stats.closed_count}/${stats.target_samples} Trade). Ubah parameter hanya jika memulai versi strategi baru.
            </p>
          </div>
          <div class="flex justify-end">
            <button id="new-version-btn" type="button" class="inline-flex items-center gap-1.5 bg-surface-container-low/80 border border-white/15 text-on-surface px-3.5 py-1.5 rounded-full font-label transition-colors duration-state-change ease-state-change hover:bg-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              <span class="material-symbols-outlined text-[15px] text-primary" aria-hidden="true">add_circle</span>
              <span class="font-label text-label-sm">Buat Versi Baru</span>
            </button>
          </div>
        </section>

        <!-- Card 1: Parameter Modal & Guardrail -->
        <section aria-label="Parameter Modal dan Guardrail" class="glass-card border border-white/15 rounded-2xl p-5 flex flex-col gap-gutter-lg">
          <div class="flex items-center justify-between gap-gutter-sm">
            <h2 class="font-title text-title-md text-on-surface">Parameter Modal &amp; Guardrail</h2>
            <span class="material-symbols-outlined text-[18px] text-primary" aria-hidden="true">shield</span>
          </div>

          <div class="flex flex-col gap-gutter-md">
            <label class="flex flex-col gap-1.5">
              <span class="font-label text-label-md text-on-surface-variant">Modal Awal</span>
              <input id="cfg-capital" type="text" inputmode="numeric" value="${escapeHtml(formatIdr(config.initial_capital, { respectMask: false }))}" class="w-full bg-surface-container/70 border border-white/15 rounded-md px-4 py-3 font-input text-input-md text-on-surface tabular-nums focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary">
            </label>

            <div class="grid grid-cols-2 gap-gutter-md">
              <label class="flex flex-col gap-1.5">
                <span class="font-label text-label-md text-on-surface-variant">Risk per Trade</span>
                <input id="cfg-risk" type="text" inputmode="numeric" value="${escapeHtml(formatIdr(config.risk_per_trade, { respectMask: false }))}" class="w-full bg-surface-container/70 border border-white/15 rounded-md px-3.5 py-3 font-input text-input-md text-on-surface tabular-nums focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary">
              </label>

              <label class="flex flex-col gap-1.5">
                <span class="font-label text-label-md text-on-surface-variant">Target Profit Harian</span>
                <input id="cfg-target" type="text" inputmode="numeric" value="${escapeHtml(formatIdr(config.daily_target, { respectMask: false }))}" class="w-full bg-surface-container/70 border border-white/15 rounded-md px-3.5 py-3 font-input text-input-md text-on-surface tabular-nums focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary">
              </label>
            </div>
          </div>

          <!-- Stepper Controls -->
          <div class="pt-3 border-t border-white/10 flex flex-col gap-gutter-md">
            <div class="flex items-center justify-between gap-gutter-md">
              <span class="font-body text-body-md text-on-surface">Maksimal Entry Harian</span>
              <div class="inline-flex items-center gap-2 bg-surface-container/75 border border-white/15 rounded-full p-1">
                <button type="button" data-stepper="entry" data-delta="-1" aria-label="Kurangi Maksimal Entry Harian" class="stepper-btn w-8 h-8 rounded-full bg-surface-container-high text-on-surface inline-flex items-center justify-center transition-colors hover:bg-primary hover:text-on-primary">
                  <span class="material-symbols-outlined text-[16px]" aria-hidden="true">remove</span>
                </button>
                <span id="stepper-entry-val" class="font-title text-title-md text-on-surface tabular-nums w-6 text-center">${draftMaxEntry}</span>
                <button type="button" data-stepper="entry" data-delta="1" aria-label="Tambah Maksimal Entry Harian" class="stepper-btn w-8 h-8 rounded-full bg-surface-container-high text-on-surface inline-flex items-center justify-center transition-colors hover:bg-primary hover:text-on-primary">
                  <span class="material-symbols-outlined text-[16px]" aria-hidden="true">add</span>
                </button>
              </div>
            </div>

            <div class="flex items-center justify-between gap-gutter-md">
              <span class="font-body text-body-md text-on-surface">Maksimal SL Harian</span>
              <div class="inline-flex items-center gap-2 bg-surface-container/75 border border-white/15 rounded-full p-1">
                <button type="button" data-stepper="sl" data-delta="-1" aria-label="Kurangi Maksimal SL Harian" class="stepper-btn w-8 h-8 rounded-full bg-surface-container-high text-on-surface inline-flex items-center justify-center transition-colors hover:bg-primary hover:text-on-primary">
                  <span class="material-symbols-outlined text-[16px]" aria-hidden="true">remove</span>
                </button>
                <span id="stepper-sl-val" class="font-title text-title-md text-on-surface tabular-nums w-6 text-center">${draftMaxSl}</span>
                <button type="button" data-stepper="sl" data-delta="1" aria-label="Tambah Maksimal SL Harian" class="stepper-btn w-8 h-8 rounded-full bg-surface-container-high text-on-surface inline-flex items-center justify-center transition-colors hover:bg-primary hover:text-on-primary">
                  <span class="material-symbols-outlined text-[16px]" aria-hidden="true">add</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        <!-- Card 2: Preferensi & Sesi -->
        <section aria-label="Preferensi dan Sesi" class="glass-card border border-white/15 rounded-2xl p-5 flex flex-col gap-gutter-lg">
          <div class="flex items-center justify-between gap-gutter-sm">
            <h2 class="font-title text-title-md text-on-surface">Preferensi &amp; Sesi</h2>
            <span class="material-symbols-outlined text-[18px] text-primary" aria-hidden="true">tune</span>
          </div>

          <div class="flex flex-col gap-gutter-md">
            <label class="flex flex-col gap-1.5">
              <span class="font-label text-label-md text-on-surface-variant">Default Pair</span>
              <input id="cfg-pair" type="text" value="${escapeHtml(config.default_pair)}" class="w-full bg-surface-container/70 border border-white/15 rounded-md px-4 py-3 font-input text-input-md text-on-surface uppercase focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary">
            </label>

            <div class="flex flex-col gap-1.5">
              <span class="font-label text-label-md text-on-surface-variant">Timezone</span>
              <div class="w-full bg-surface-container/45 border border-white/10 rounded-md px-4 py-3 flex items-center justify-between gap-2">
                <span class="font-body text-body-md text-on-surface-variant">Asia/Jakarta (WIB - Reset 00:00)</span>
                <span class="material-symbols-outlined text-[16px] text-on-surface-variant" aria-hidden="true">lock</span>
              </div>
            </div>
          </div>

          <div class="pt-3 border-t border-white/10 flex flex-col gap-gutter-md">
            <div class="flex items-center justify-between gap-gutter-md">
              <span class="font-body text-body-md text-on-surface">Kunci Otomatis saat Max SL/Entry</span>
              <span class="inline-flex items-center gap-1 bg-success-container text-on-success-container border border-success/30 px-2.5 py-1 rounded-full font-label text-label-sm shrink-0">
                <span class="material-symbols-outlined text-[13px]" aria-hidden="true">lock</span>
                Aktif
              </span>
            </div>

            <div class="flex items-center justify-between gap-gutter-md">
              <span class="font-body text-body-md text-on-surface">Peringatan saat Target Harian Tercapai</span>
              <span class="inline-flex items-center gap-1 bg-success-container text-on-success-container border border-success/30 px-2.5 py-1 rounded-full font-label text-label-sm shrink-0">
                <span class="material-symbols-outlined text-[13px]" aria-hidden="true">check_circle</span>
                Aktif
              </span>
            </div>

            <div class="flex items-center justify-between gap-gutter-md">
              <span class="font-body text-body-md text-on-surface">Mode Privasi (Sembunyikan Saldo)</span>
              <button id="cfg-privacy-switch" type="button" role="switch" aria-checked="${state.hideBalance}" aria-label="Mode Privasi (Sembunyikan Saldo)" class="w-12 h-7 rounded-full p-1 flex items-center shrink-0 transition-colors duration-state-change ease-state-change ${state.hideBalance ? 'bg-success justify-end' : 'bg-surface-container-high justify-start'} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <span class="w-5 h-5 rounded-full bg-cta shadow-sm"></span>
              </button>
            </div>
          </div>
        </section>

        <!-- Card 3: Data & Backup -->
        <section aria-label="Data dan Backup" class="glass-card border border-white/15 rounded-2xl p-5 flex flex-col gap-gutter-md">
          <h2 class="font-title text-title-md text-on-surface">Data &amp; Backup</h2>

          <div class="flex flex-col gap-gutter-sm">
            <button id="cfg-export-btn" type="button" class="w-full flex items-center justify-between gap-gutter-md bg-surface-container/60 border border-white/10 rounded-xl px-4 py-3 text-on-surface transition-colors hover:bg-surface-container">
              <div class="flex items-center gap-gutter-md">
                <span class="material-symbols-outlined text-[18px] text-primary" aria-hidden="true">download</span>
                <span class="font-label text-label-md text-on-surface">Export Data ke CSV</span>
              </div>
              <span class="material-symbols-outlined text-[18px] text-on-surface-variant" aria-hidden="true">chevron_right</span>
            </button>

            <button id="cfg-reset-btn" type="button" class="w-full flex items-center justify-between gap-gutter-md bg-error-container/30 border border-error/25 rounded-xl px-4 py-3 text-error transition-colors hover:bg-error-container/50">
              <div class="flex items-center gap-gutter-md">
                <span class="material-symbols-outlined text-[18px] text-error" aria-hidden="true">delete_forever</span>
                <span class="font-label text-label-md text-error">Reset Data Eksperimen</span>
              </div>
              <span class="material-symbols-outlined text-[18px] text-error" aria-hidden="true">chevron_right</span>
            </button>

            ${state.pinEnabled ? `
              <button id="cfg-logout-btn" type="button" class="w-full flex items-center justify-between gap-gutter-md bg-surface-container/60 border border-primary/25 rounded-xl px-4 py-3 text-on-surface transition-colors hover:bg-surface-container">
                <div class="flex items-center gap-gutter-md">
                  <span class="material-symbols-outlined text-[18px] text-primary" aria-hidden="true">lock</span>
                  <span class="font-label text-label-md text-on-surface">Kunci Aplikasi (Keluar PIN)</span>
                </div>
                <span class="material-symbols-outlined text-[18px] text-on-surface-variant" aria-hidden="true">chevron_right</span>
              </button>
            ` : ''}
          </div>
        </section>

        <!-- Primary CTA: Simpan Pengaturan -->
        <div class="pt-1">
          <button id="save-config-btn" type="button" class="w-full inline-flex items-center justify-between gap-4 bg-cta text-on-cta pl-6 pr-2 py-2 rounded-full font-label shadow-lg shadow-midnight-navy/40 transition-transform duration-state-change ease-state-change hover:scale-[1.01] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
            <span class="font-label text-label-lg text-on-cta">Simpan Pengaturan</span>
            <span class="w-10 h-10 rounded-full bg-on-cta text-cta inline-flex items-center justify-center shrink-0" aria-hidden="true">
              <span class="material-symbols-outlined text-[20px]">arrow_forward</span>
            </span>
          </button>
        </div>
      </main>
    `;

    if (hasMultipleConfigs) {
      document.getElementById('strategy-badge-btn').addEventListener('click', openSwitchVersionModal);
    }

    document.getElementById('new-version-btn').addEventListener('click', openNewVersionModal);

    viewRoot.querySelectorAll('.stepper-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-stepper');
        const delta = parseInt(btn.getAttribute('data-delta'), 10);
        if (key === 'entry') {
          draftMaxEntry = Math.max(1, Math.min(20, draftMaxEntry + delta));
          document.getElementById('stepper-entry-val').textContent = String(draftMaxEntry);
        } else if (key === 'sl') {
          draftMaxSl = Math.max(1, Math.min(10, draftMaxSl + delta));
          document.getElementById('stepper-sl-val').textContent = String(draftMaxSl);
        }
      });
    });

    const privacySw = document.getElementById('cfg-privacy-switch');
    privacySw.addEventListener('click', () => {
      const next = !state.hideBalance;
      setHideBalance(next);
      privacySw.setAttribute('aria-checked', String(next));
      privacySw.className = `w-12 h-7 rounded-full p-1 flex items-center shrink-0 transition-colors duration-state-change ease-state-change ${next ? 'bg-success justify-end' : 'bg-surface-container-high justify-start'} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary`;
      showToast(next ? 'Mode privasi aktif: saldo disembunyikan.' : 'Mode privasi nonaktif: saldo ditampilkan.', 'info');
    });

    document.getElementById('cfg-export-btn').addEventListener('click', downloadCsv);

    const logoutBtn = document.getElementById('cfg-logout-btn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        await apiFetch('/api/auth/logout', { method: 'POST' });
        resetAllCache();
        state.authenticated = false;
        state.pinInput = '';
        state.pinError = '';
        showToast('Aplikasi dikunci kembali.', 'info');
        render();
      });
    }

    document.getElementById('cfg-reset-btn').addEventListener('click', () => {
      showConfirmModal({
        title: 'Reset Data Eksperimen?',
        message: 'Semua trade dan kunci harian pada strategi aktif akan dihapus permanen. Modal awal kembali bersih (0 trade).',
        icon: 'delete_forever',
        tone: 'error',
        confirmLabel: 'Ya, Reset',
        cancelLabel: 'Batal',
        onConfirm: async () => {
          const { ok, data } = await apiFetch('/api/trades', {
            method: 'DELETE',
            body: JSON.stringify({ confirm: true }),
          });
          if (ok) {
            invalidateCache();
            state.trades = [];
            showToast('Data eksperimen berhasil direset ke kondisi awal.', 'success');
            await Promise.all([
              refreshDashboard({ force: true }),
              refreshTrades({ force: true }),
            ]);
            render();
          } else {
            showToast(data.error || 'Gagal mereset data.', 'error');
          }
        },
      });
    });

    const doSaveConfig = async () => {
      const payload = {
        name: config.name,
        initial_capital: parseIdrInput(document.getElementById('cfg-capital').value),
        risk_per_trade: parseIdrInput(document.getElementById('cfg-risk').value),
        daily_target: parseIdrInput(document.getElementById('cfg-target').value),
        max_daily_entry: draftMaxEntry,
        max_daily_sl: draftMaxSl,
        target_samples: config.target_samples,
        default_pair: document.getElementById('cfg-pair').value.trim().toUpperCase(),
      };
      const { ok, data } = await apiFetch('/api/config', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      if (!ok) {
        showToast(data.error || 'Gagal menyimpan pengaturan.', 'error');
        return;
      }
      invalidateCache();
      state.form.pair = data.active.default_pair || 'XAUUSD';
      showToast('Pengaturan berhasil disimpan!', 'success');
      await navigate('/', { force: true });
    };

    document.getElementById('save-config-btn').addEventListener('click', () => {
      if (stats.closed_count > 0 && stats.closed_count < 50) {
        showConfirmModal({
          title: 'Fase Pengumpulan Data Aktif',
          message: `Anda baru memiliki ${stats.closed_count}/100 trade. Disarankan tidak mengubah parameter strategi sebelum 50 trade. Tetap simpan perubahan?`,
          icon: 'warning',
          tone: 'warning',
          confirmLabel: 'Tetap Simpan',
          cancelLabel: 'Batal',
          onConfirm: doSaveConfig,
        });
      } else {
        doSaveConfig();
      }
    });
  }

  // --- View 0: PIN Lock Screen (Stitch Glassmorphism) ---

  function renderPinLock() {
    const dotsHtml = [0, 1, 2, 3, 4, 5].map((idx) => {
      const filled = idx < state.pinInput.length;
      return `<span class="w-3.5 h-3.5 rounded-full border transition-all duration-state-change ${filled ? 'bg-primary border-primary shadow-[0_0_10px_rgba(56,189,248,0.65)] scale-110' : 'bg-surface-container/60 border-white/20'}"></span>`;
    }).join('');

    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', 'BACK'];

    viewRoot.innerHTML = `
      <main class="flex-1 flex flex-col items-center justify-center gap-gutter-lg py-6">
        <div class="w-full glass-card border border-white/15 rounded-2xl p-6 flex flex-col items-center gap-gutter-lg">
          <div class="w-16 h-16 rounded-full bg-primary-container/70 border border-primary/40 flex items-center justify-center text-primary shadow-[0_0_24px_rgba(56,189,248,0.28)]">
            <span class="material-symbols-outlined text-[30px]" aria-hidden="true">lock</span>
          </div>

          <div class="flex flex-col items-center gap-1 text-center">
            <span class="font-label text-label-sm text-primary uppercase tracking-wider">TradeLab</span>
            <h1 class="font-headline text-headline-lg-mobile text-on-surface">Masukkan PIN Akses</h1>
            <p class="font-body text-body-sm text-on-surface-variant text-pretty">Lindungi jurnal trading 2027 Anda dengan PIN 4–6 digit.</p>
          </div>

          <div id="pin-dots" class="flex items-center justify-center gap-3 py-1" aria-hidden="true">
            ${dotsHtml}
          </div>

          <form id="pin-form" class="w-full flex flex-col gap-gutter-md" novalidate>
            <input
              id="pin-input"
              type="password"
              inputmode="numeric"
              pattern="[0-9]*"
              maxlength="6"
              autocomplete="current-password"
              value="${escapeHtml(state.pinInput)}"
              placeholder="••••"
              aria-label="PIN Akses 4 sampai 6 digit"
              class="w-full text-center tracking-[0.5em] bg-surface-container/70 border ${state.pinError ? 'border-error/60' : 'border-white/15'} rounded-md px-4 py-3 font-input text-input-md text-on-surface placeholder:text-on-surface-variant/50 tabular-nums focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            >

            ${state.pinError ? `
              <div role="alert" class="bg-error-container/70 border border-error/40 rounded-xl px-3.5 py-2 flex items-center justify-center gap-2">
                <span class="material-symbols-outlined text-[16px] text-error shrink-0" aria-hidden="true">error</span>
                <span class="font-body text-body-sm text-on-error-container">${escapeHtml(state.pinError)}</span>
              </div>
            ` : ''}

            <div class="grid grid-cols-3 gap-gutter-sm pt-1" role="group" aria-label="Keypad PIN">
              ${keys.map((k) => {
                if (k === 'C') {
                  return `<button type="button" data-key="C" class="pin-key h-12 rounded-xl bg-surface-container/50 border border-white/10 font-label text-label-md text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors">Hapus</button>`;
                }
                if (k === 'BACK') {
                  return `<button type="button" data-key="BACK" aria-label="Hapus satu digit" class="pin-key h-12 rounded-xl bg-surface-container/50 border border-white/10 text-on-surface inline-flex items-center justify-center hover:bg-surface-container transition-colors"><span class="material-symbols-outlined text-[20px]" aria-hidden="true">backspace</span></button>`;
                }
                return `<button type="button" data-key="${k}" class="pin-key h-12 rounded-xl bg-surface-container/70 border border-white/15 font-headline text-headline-md text-on-surface tabular-nums hover:bg-surface-container-high active:scale-95 transition-all">${k}</button>`;
              }).join('')}
            </div>

            <button id="pin-submit-btn" type="submit" class="w-full mt-2 inline-flex items-center justify-between gap-4 bg-cta text-on-cta pl-6 pr-2 py-2 rounded-full font-label shadow-lg shadow-midnight-navy/40 transition-transform duration-state-change ease-state-change hover:scale-[1.01] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              <span class="font-label text-label-lg text-on-cta">Masuk ke TradeLab</span>
              <span class="w-10 h-10 rounded-full bg-on-cta text-cta inline-flex items-center justify-center shrink-0" aria-hidden="true">
                <span class="material-symbols-outlined text-[20px]">arrow_forward</span>
              </span>
            </button>
          </form>
        </div>
      </main>
    `;

    const pinInput = document.getElementById('pin-input');
    const pinDots = document.getElementById('pin-dots');
    const submitBtn = document.getElementById('pin-submit-btn');

    const updateDots = () => {
      pinDots.innerHTML = [0, 1, 2, 3, 4, 5].map((idx) => {
        const filled = idx < state.pinInput.length;
        return `<span class="w-3.5 h-3.5 rounded-full border transition-all duration-state-change ${filled ? 'bg-primary border-primary shadow-[0_0_10px_rgba(56,189,248,0.65)] scale-110' : 'bg-surface-container/60 border-white/20'}"></span>`;
      }).join('');
    };

    pinInput.addEventListener('input', (e) => {
      const cleaned = e.target.value.replace(/\D/g, '').slice(0, 6);
      state.pinInput = cleaned;
      if (e.target.value !== cleaned) e.target.value = cleaned;
      updateDots();
    });

    viewRoot.querySelectorAll('.pin-key').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-key');
        if (key === 'C') {
          state.pinInput = '';
        } else if (key === 'BACK') {
          state.pinInput = state.pinInput.slice(0, -1);
        } else if (state.pinInput.length < 6) {
          state.pinInput += key;
        }
        pinInput.value = state.pinInput;
        updateDots();
      });
    });

    document.getElementById('pin-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.pinInput) {
        state.pinError = 'Masukkan PIN terlebih dahulu.';
        renderPinLock();
        return;
      }

      submitBtn.disabled = true;
      submitBtn.classList.add('opacity-60');

      const res = await fetch('/api/auth/verify', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: state.pinInput }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        state.pinError = data.error || 'PIN salah. Silakan coba lagi.';
        state.pinInput = '';
        renderPinLock();
        return;
      }

      state.pinError = '';
      state.pinInput = '';
      state.authenticated = true;
      showToast('Akses diterima. Selamat datang kembali!', 'success');
      await refreshDashboard({ force: true });
      if (state.route === '/jurnal') {
        await refreshTrades({ force: true });
      }
      render();
      if (state.route !== '/jurnal') {
        refreshTrades({ force: true, silent: true });
      }
    });
  }

  // --- Root Render ---

  function render() {
    updateBottomNav();
    if (state.pinEnabled && !state.authenticated) {
      renderPinLock();
      return;
    }
    if (!state.dashboard) {
      viewRoot.innerHTML = `
        <div class="glass-card border border-white/15 rounded-2xl p-6 text-center">
          <span class="font-label text-label-md text-on-surface-variant">Memuat TradeLab...</span>
        </div>
      `;
      return;
    }

    if (state.route === '/catat') {
      renderCatatTrade();
    } else if (state.route === '/jurnal') {
      renderJurnal();
    } else if (state.route === '/pengaturan') {
      renderPengaturan();
    } else {
      renderDashboard();
    }
  }

  // --- Global Listeners & Boot ---

  bottomNav.addEventListener('click', (e) => {
    const link = e.target.closest('a[data-nav]');
    if (!link) return;
    e.preventDefault();
    navigate(link.getAttribute('data-nav'));
  });

  window.addEventListener('popstate', () => {
    navigate(window.location.pathname, { replace: true });
  });

  // Register PWA Service Worker
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // ignore SW registration failure in unsupported contexts
      });
    });
  }

  // Initial Boot
  (async function boot() {
    updateBottomNav();
    const ok = await checkAuthStatus();
    if (ok) {
      if (state.route === '/jurnal') {
        await Promise.all([
          refreshDashboard({ force: true }),
          refreshTrades({ force: true }),
        ]);
      } else {
        await refreshDashboard({ force: true });
      }
    }
    render();
    if (ok && state.route !== '/jurnal') {
      // Prefetch trades in background so first tap to Jurnal is 0 ms
      refreshTrades({ force: true, silent: true });
    }
  })();
})();
