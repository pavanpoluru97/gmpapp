/**
 * ================================================================
 * GoldenDairyProducts — productavailability.js
 *
 * Product Availability module.
 * Follows the exact same patterns as manufacturing.js / sales.js:
 *   - localStorage (gmp_manufacturing + gmp_sales) for offline calc
 *   - Google Sheets via Apps Script Web App for live data + audit
 *   - Same SHEETS_WEBAPP_URL, same audit helpers, toast patterns
 *
 * Calculation:
 *   Available = Σ ManufacturingYield (<=AsOfDT) − Σ SalesQty (<=AsOfDT)
 *   filtered by selected ProductName (case-insensitive)
 *
 * Sheet written: ProductAvailabilityAudit
 * ================================================================
 */

window.ProductAvailabilityApp = (function () {

  /* ── Same Web App URL as all other modules ─────────────────── */
  const SHEETS_WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbwo_oV7cJ11EA9rgeyJ1lNTFPzlLpdct8G7ZKxwUJ6nH9xY-lQJSdpipfKgw-dmYg2yLw/exec';

  /* ── State ──────────────────────────────────────────────────── */
  let currentUser = null;
  let _queryHistory = [];   /* [{product, asOf, mfgQty, soldQty, available, unit, queriedAt}] */

  /* ── Utilities ───────────────────────────────────────────────── */
  function nowStr() { return new Date().toLocaleString('en-IN'); }

  function todayISO() {
    const d = new Date();
    return d.getFullYear() + '-'
      + String(d.getMonth() + 1).padStart(2, '0') + '-'
      + String(d.getDate()).padStart(2, '0');
  }

  function currentTimeHHMM() {
    const d = new Date();
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function esc(s) {
    return String(s || '').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }

  /* ── Toast (identical to manufacturing.js) ──────────────────── */
  function toast(msg, type) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.className   = 'toast ' + (type || 'success');
    el.classList.remove('hidden');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add('hidden'), 3500);
  }

  /* ── Sheets helpers (identical to manufacturing.js) ─────────── */
  function isSheetsConfigured() {
    return SHEETS_WEBAPP_URL && SHEETS_WEBAPP_URL !== 'YOUR_APPS_SCRIPT_WEBAPP_URL_HERE';
  }

  async function sheetsRequest(params) {
    if (!isSheetsConfigured()) return null;
    try {
      const qs = Object.entries(params)
        .map(([k, v]) => k + '=' + encodeURIComponent(typeof v === 'object' ? JSON.stringify(v) : v))
        .join('&');
      const res = await fetch(SHEETS_WEBAPP_URL + '?' + qs);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (e) {
      console.error('[PA SHEETS]', e);
      return null;
    }
  }

  /* ================================================================
     DROPDOWN LOADERS
  ================================================================ */

  /**
   * Load product dropdown.
   * Primary: Sheets action=getAvailabilityProducts
   * Fallback: localStorage gmp_product filtered by
   *           UPPER(Category) <> 'MILKTYPE' AND Status=Active AND !isDeleted
   */
  async function loadProducts() {
    const sel = document.getElementById('pa_product');
    const cur = sel.value;

    /* Try Sheets */
    if (isSheetsConfigured()) {
      const res = await sheetsRequest({ action: 'getAvailabilityProducts' });
      if (Array.isArray(res) && res.length > 0) {
        populateSelect(sel, res.map(p => p.name), cur);
        return;
      }
    }

    /* Fallback: localStorage */
    const all = JSON.parse(localStorage.getItem('gmp_product') || '[]');
    const names = all
      .filter(p =>
        !p.isDeleted &&
        p.Status === 'Active' &&
        typeof p.Category === 'string' &&
        p.Category.trim().toUpperCase() !== 'MILKTYPE'
      )
      .map(p => p.ProductName)
      .filter(Boolean);

    if (names.length > 0) {
      populateSelect(sel, names, cur);
    } else {
      sel.innerHTML = '<option value="">-- Select Product --</option>' +
        '<option value="" disabled>⚠️ No products found in Masters</option>';
    }
  }

  function populateSelect(sel, options, restoreVal) {
    sel.innerHTML = '<option value="">-- Select Product --</option>';
    options.forEach(function (o) {
      const opt = document.createElement('option');
      opt.value = o; opt.textContent = o;
      sel.appendChild(opt);
    });
    if (restoreVal) sel.value = restoreVal;
  }

  /* ================================================================
     STOCK CALCULATION
     Always computed from source data — never stored.

     Manufacturing source: localStorage gmp_manufacturing
       key fields: ProductName, DateTime (YYYY-MM-DDTHH:mm), YieldQuantity, YieldUnit, isDeleted

     Sales source: localStorage gmp_sales
       key fields: ProductName, Date (YYYY-MM-DD), EnteredQty, EnteredUnit, isDeleted
       Note: Sales stores Date only (no time). We treat sales records on the
       same date as the asOf time as INCLUDED (end-of-day assumption) —
       matching the spec "SalesDateTime <= SelectedDateTime".
       When Sheets data is available we use the server-side calculation.
  ================================================================ */

  /**
   * Build a comparable timestamp number from YYYY-MM-DDTHH:mm string.
   * Returns milliseconds.
   */
  function parseLocalDT(dtStr) {
    if (!dtStr) return NaN;
    /* "YYYY-MM-DDTHH:mm" or "YYYY-MM-DDTHH:mm:ss" */
    const m = String(dtStr).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (m) {
      return new Date(+m[1], +m[2]-1, +m[3], +m[4], +m[5], 0).getTime();
    }
    /* "YYYY-MM-DD" — treat as start of that day (for sales Date-only field) */
    const d = String(dtStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (d) {
      return new Date(+d[1], +d[2]-1, +d[3], 0, 0, 0).getTime();
    }
    return NaN;
  }

  /**
   * Calculate from localStorage (offline / fallback).
   * Returns { mfgQty, soldQty, available, unit }
   */
  function calcFromLocalStorage(productName, asOfTs) {
    const productUpper = productName.toUpperCase();

    /* ── Manufacturing ── */
    const mfgStore = JSON.parse(localStorage.getItem('gmp_manufacturing') || '[]');
    let mfgQty = 0;
    let unit   = '';

    mfgStore.forEach(function (r) {
      if (r.isDeleted) return;
      if (String(r.ProductName || '').trim().toUpperCase() !== productUpper) return;
      const ts = parseLocalDT(r.DateTime);
      if (isNaN(ts) || ts > asOfTs) return;
      mfgQty += parseFloat(r.YieldQuantity) || 0;
      if (!unit && r.YieldUnit) unit = r.YieldUnit;
    });

    /* ── Sales ── */
    const salesStore = JSON.parse(localStorage.getItem('gmp_sales') || '[]');
    let soldQty = 0;

    salesStore.forEach(function (r) {
      if (r.isDeleted) return;
      if (String(r.ProductName || '').trim().toUpperCase() !== productUpper) return;
      /* Sales uses Date (YYYY-MM-DD) — treat as 00:00 of that day.
         Include if saleDateTs <= asOfTs */
      const ts = parseLocalDT(r.Date);
      if (isNaN(ts) || ts > asOfTs) return;
      soldQty += parseFloat(r.EnteredQty) || 0;
      if (!unit && r.EnteredUnit) unit = r.EnteredUnit;
    });

    const available = Math.round((mfgQty - soldQty) * 1000) / 1000;
    return {
      mfgQty:    Math.round(mfgQty  * 1000) / 1000,
      soldQty:   Math.round(soldQty * 1000) / 1000,
      available,
      unit: unit || '',
    };
  }

  /* ================================================================
     CHECK AVAILABILITY — main action
  ================================================================ */
  async function checkAvailability() {
    const product  = document.getElementById('pa_product').value.trim();
    const dateVal  = document.getElementById('pa_date').value;
    const timeVal  = document.getElementById('pa_time').value;

    /* ── Validation ── */
    if (!product) {
      toast('⚠️ Please select a Product Name.', 'error');
      document.getElementById('pa_product').focus();
      return;
    }
    if (!dateVal) {
      toast('⚠️ Please select a Date.', 'error');
      document.getElementById('pa_date').focus();
      return;
    }
    if (!timeVal) {
      toast('⚠️ Please select a Time.', 'error');
      document.getElementById('pa_time').focus();
      return;
    }

    const btn = document.getElementById('pa_checkBtn');
    btn.disabled = true;
    btn.textContent = '⏳ Calculating…';

    /* ── Build asOf strings ── */
    const asOfDateTimeStr = dateVal + 'T' + timeVal;   /* "YYYY-MM-DDTHH:mm" */
    const asOfTs          = parseLocalDT(asOfDateTimeStr);
    const asOfDisplay     = formatAsOfDisplay(dateVal, timeVal);

    let result;

    /* ── Try Sheets server-side calculation first ── */
    if (isSheetsConfigured()) {
      const res = await sheetsRequest({
        action:    'getProductAvailability',
        product:   product,
        asOfDate:  dateVal,
        asOfTime:  timeVal,
        queriedBy: currentUser ? currentUser.name : '',
      });

      if (res && !res.error && typeof res.mfgQty !== 'undefined') {
        result = res;
      }
    }

    /* ── Fallback: calculate from localStorage ── */
    if (!result) {
      result = calcFromLocalStorage(product, asOfTs);

      /* Write audit to Sheets asynchronously even for localStorage calc */
      if (isSheetsConfigured()) {
        sheetsRequest({
          action:    'writeAvailabilityAudit',
          data: JSON.stringify({
            product:   product,
            asOfDate:  dateVal,
            asOfTime:  timeVal,
            asOf:      asOfDisplay,
            mfgQty:    result.mfgQty,
            soldQty:   result.soldQty,
            available: result.available,
            unit:      result.unit,
            queriedBy: currentUser ? currentUser.name : '',
            queriedAt: nowStr(),
          }),
        });
      }
    }

    btn.disabled = false;
    btn.textContent = '🔍 Check Availability';

    /* ── Render result ── */
    renderResult(product, asOfDisplay, result);

    /* ── Add to in-memory history ── */
    _queryHistory.unshift({
      product:   product,
      asOf:      asOfDisplay,
      mfgQty:    result.mfgQty,
      soldQty:   result.soldQty,
      available: result.available,
      unit:      result.unit || '',
      queriedAt: nowStr(),
    });
    renderHistory();
  }

  /* ================================================================
     RENDER RESULT CARD
  ================================================================ */
  function renderResult(product, asOfDisplay, result) {
    const unit = result.unit || '';

    document.getElementById('pa_resProduct').textContent   = product;
    document.getElementById('pa_resAsOf').textContent      = asOfDisplay;
    document.getElementById('pa_resMfg').textContent       = result.mfgQty  + (unit ? ' ' + unit : '');
    document.getElementById('pa_resSold').textContent      = result.soldQty + (unit ? ' ' + unit : '');
    document.getElementById('pa_resAvailable').textContent = result.available + (unit ? ' ' + unit : '');
    document.getElementById('pa_resultBadge').textContent  = 'As of ' + asOfDisplay;

    /* Show card, hide empty state */
    document.getElementById('pa_resultCard').classList.remove('hidden');
    document.getElementById('pa_emptyState').style.display = 'none';

    toast('✅ Stock position calculated!');
  }

  /* ================================================================
     RENDER HISTORY TABLE
  ================================================================ */
  function renderHistory() {
    const badge = document.getElementById('pa_historyCount');
    const tbody = document.getElementById('pa_historyTbody');

    badge.textContent = _queryHistory.length;

    if (!_queryHistory.length) {
      tbody.innerHTML = '<tr class="empty-row"><td colspan="7">No queries yet.</td></tr>';
      return;
    }

    tbody.innerHTML = _queryHistory.map(function (r, i) {
      const unit = r.unit ? ' ' + r.unit : '';
      const availColor = r.available > 0 ? '#1a8a4a' : (r.available < 0 ? '#c62828' : '#888');
      return `<tr>
        <td>${i + 1}</td>
        <td><strong>${esc(r.product)}</strong></td>
        <td style="white-space:nowrap;">${esc(r.asOf)}</td>
        <td style="color:#1565C0;font-weight:800;">${r.mfgQty}${esc(unit)}</td>
        <td style="color:#c62828;font-weight:800;">${r.soldQty}${esc(unit)}</td>
        <td style="color:${availColor};font-weight:900;font-size:1rem;">${r.available}${esc(unit)}</td>
        <td style="color:#aaa;font-size:0.82rem;">${esc(r.queriedAt)}</td>
      </tr>`;
    }).join('');
  }

  /* ================================================================
     CLEAR
  ================================================================ */
  function clearForm() {
    document.getElementById('pa_product').value = '';
    document.getElementById('pa_date').value    = todayISO();
    document.getElementById('pa_time').value    = currentTimeHHMM();
    document.getElementById('pa_resultCard').classList.add('hidden');
    document.getElementById('pa_emptyState').style.display = '';
  }

  /* ================================================================
     FORMAT HELPERS
  ================================================================ */
  function formatAsOfDisplay(dateVal, timeVal) {
    /* "YYYY-MM-DD" → "DD-Mon-YYYY" */
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const [yyyy, mm, dd] = dateVal.split('-');
    const mon = months[parseInt(mm, 10) - 1] || mm;

    /* "HH:MM" → "H:MM AM/PM" */
    const [hh, mi] = timeVal.split(':');
    const h    = parseInt(hh, 10);
    const ampm = h >= 12 ? 'PM' : 'AM';
    const h12  = h % 12 || 12;

    return `${dd}-${mon}-${yyyy} ${h12}:${mi} ${ampm}`;
  }

  /* ================================================================
     INIT
  ================================================================ */
  function init(user) {
    currentUser = user;

    /* Default date/time to now */
    document.getElementById('pa_date').value = todayISO();
    document.getElementById('pa_time').value = currentTimeHHMM();

    /* Load products */
    loadProducts();

    /* ── Events ── */
    document.getElementById('pa_checkBtn').addEventListener('click', checkAvailability);
    document.getElementById('pa_clearBtn').addEventListener('click', clearForm);

    document.getElementById('pa_clearHistoryBtn').addEventListener('click', function () {
      _queryHistory = [];
      renderHistory();
    });

    /* Re-load products if Masters data changes in another tab */
    window.addEventListener('storage', function (e) {
      if (e.key === 'gmp_product') loadProducts();
    });
  }

  /* ── Public API ─────────────────────────────────────────────── */
  return { init };

})();
