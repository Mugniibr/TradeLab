'use strict';

/**
 * Faithful in-memory mock of @supabase/supabase-js query builder
 * for exercising createSupabaseStore without live network credentials.
 */
function createMockSupabase() {
  const tables = {
    strategy_configs: [],
    trades: [],
    daily_locks: [],
  };
  const seq = {
    strategy_configs: 1,
    trades: 1,
    daily_locks: 1,
  };

  function clone(row) {
    return row ? { ...row } : null;
  }

  function applyFilters(rows, filters) {
    return rows.filter((row) => filters.every((fn) => fn(row)));
  }

  function applyOrders(rows, orders) {
    if (orders.length === 0) return rows;
    return [...rows].sort((a, b) => {
      for (const { col, ascending } of orders) {
        const av = a[col];
        const bv = b[col];
        if (av === bv) continue;
        if (av === null || av === undefined) return ascending ? -1 : 1;
        if (bv === null || bv === undefined) return ascending ? 1 : -1;
        const cmp = av < bv ? -1 : 1;
        return ascending ? cmp : -cmp;
      }
      return 0;
    });
  }

  function makeBuilder(tableName) {
    const state = {
      op: 'select',
      payload: null,
      upsertOpts: null,
      filters: [],
      orders: [],
      limitCount: null,
      singleMode: null, // 'single' | 'maybeSingle'
      returning: false,
    };

    function execute() {
      const rows = tables[tableName];
      if (!rows) {
        return { data: null, error: { message: `Unknown table: ${tableName}` } };
      }

      if (state.op === 'insert') {
        const items = Array.isArray(state.payload) ? state.payload : [state.payload];
        const inserted = items.map((item) => {
          const row = {
            id: seq[tableName]++,
            ...clone(item),
          };
          rows.push(row);
          return clone(row);
        });
        if (state.singleMode === 'single') return { data: inserted[0], error: null };
        if (state.singleMode === 'maybeSingle') return { data: inserted[0] || null, error: null };
        return { data: state.returning ? inserted : null, error: null };
      }

      if (state.op === 'upsert') {
        const items = Array.isArray(state.payload) ? state.payload : [state.payload];
        const onConflict = state.upsertOpts?.onConflict
          ? state.upsertOpts.onConflict.split(',').map((s) => s.trim())
          : [];
        const ignoreDupes = Boolean(state.upsertOpts?.ignoreDuplicates);
        const affected = [];

        for (const item of items) {
          const existing = onConflict.length > 0
            ? rows.find((r) => onConflict.every((c) => r[c] === item[c]))
            : null;
          if (existing) {
            if (!ignoreDupes) {
              Object.assign(existing, clone(item));
            }
            affected.push(clone(existing));
          } else {
            const row = { id: seq[tableName]++, ...clone(item) };
            rows.push(row);
            affected.push(clone(row));
          }
        }
        return { data: state.returning ? affected : null, error: null };
      }

      if (state.op === 'update') {
        const matched = applyFilters(rows, state.filters);
        for (const r of matched) {
          Object.assign(r, clone(state.payload));
        }
        const out = matched.map(clone);
        if (state.singleMode === 'single') {
          return out.length > 0 ? { data: out[0], error: null } : { data: null, error: { message: 'No rows found' } };
        }
        if (state.singleMode === 'maybeSingle') return { data: out[0] || null, error: null };
        return { data: state.returning ? out : null, error: null };
      }

      if (state.op === 'delete') {
        const kept = rows.filter((row) => !state.filters.every((fn) => fn(row)));
        const deleted = rows.length - kept.length;
        tables[tableName] = kept;
        return { data: deleted, error: null };
      }

      // SELECT
      let result = applyFilters(rows, state.filters);
      result = applyOrders(result, state.orders);
      if (state.limitCount !== null) {
        result = result.slice(0, state.limitCount);
      }
      result = result.map(clone);
      if (state.singleMode === 'single') {
        return result.length > 0
          ? { data: result[0], error: null }
          : { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned' } };
      }
      if (state.singleMode === 'maybeSingle') {
        return { data: result[0] || null, error: null };
      }
      return { data: result, error: null };
    }

    const builder = {
      select() {
        if (state.op === 'select') {
          state.op = 'select';
        }
        state.returning = true;
        return builder;
      },
      insert(payload) {
        state.op = 'insert';
        state.payload = payload;
        return builder;
      },
      upsert(payload, opts) {
        state.op = 'upsert';
        state.payload = payload;
        state.upsertOpts = opts || {};
        return builder;
      },
      update(payload) {
        state.op = 'update';
        state.payload = payload;
        return builder;
      },
      delete() {
        state.op = 'delete';
        return builder;
      },
      eq(col, val) {
        state.filters.push((r) => r[col] === val);
        return builder;
      },
      neq(col, val) {
        state.filters.push((r) => r[col] !== val);
        return builder;
      },
      in(col, values) {
        const set = new Set(values);
        state.filters.push((r) => set.has(r[col]));
        return builder;
      },
      order(col, opts = {}) {
        state.orders.push({ col, ascending: opts.ascending !== false });
        return builder;
      },
      limit(n) {
        state.limitCount = n;
        return builder;
      },
      single() {
        state.singleMode = 'single';
        return Promise.resolve(execute());
      },
      maybeSingle() {
        state.singleMode = 'maybeSingle';
        return Promise.resolve(execute());
      },
      then(onFulfilled, onRejected) {
        return Promise.resolve(execute()).then(onFulfilled, onRejected);
      },
    };

    return builder;
  }

  return {
    from: (tableName) => makeBuilder(tableName),
    _tables: tables,
  };
}

module.exports = {
  createMockSupabase,
};
