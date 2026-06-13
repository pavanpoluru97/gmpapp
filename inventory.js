/**
 * ================================================================
 * GoldenDairyProducts — inventory.js
 *
 * Inventory Stock module.
 * Follows the exact same patterns as productavailability.js:
 *   - localStorage (gmp_rawmaterial, gmp_manufacturing,
 *     gmp_milkprocurement) for offline / instant calculation
 *   - Google Sheets via Apps Script Web App for live data
 *   - Same SHEETS_WEBAPP_URL, same audit helpers, toast patterns
 *
 * Calculation (per raw material, as of selected DateTime):
 *   Available = Σ Receipts (<=AsOfDT) − Σ Manufacturing Consumption (<=AsOfDT)
 *
 * Raw Material list: Raw Material Master (sheet or localStorage)
 * Receipt source:    Milk Procurement sheet + any generic receipt sheet
 * Consumption source: ManufacturingProduction sheet
 *   Fields: RawMaterialUsed (JSON array), RawMaterialQuantity (JSON array),
 *            DateTime (YYYY-MM-DDTHH:mm), isDeleted
 * ================================================================
 */

window.InventoryApp = (function () {

  /* ── Same Web App URL as all other modules ─────────────────── */
  const SHEETS_WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbwo_oV7cJ11EA9rgeyJ1lNTFPzlLpdct8G7ZKxwUJ6nH9xY-lQJSdpipfKgw-dmYg2yLw/exec';

  /* ── State ──────────────────────────────────────────────────── */
  let currentUser   = null;
  let _calcTimer    = null;   /* debounce timer for datetime changes */

  /* ── Utilities (same as other modules) ─────────────────────── */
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
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function round3(n) { return Math.round(n * 1000) / 1000; }

  /* ── Toast (identical to other modules) ─────────────────────── */
  function toast(msg, type) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.className   = 'toast ' + (type || 'success');
    el.classList.remove('hidden');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add('hidden'), 3500);
  }

  /* ── Sheets helpers (same pattern as productavailability.js) ── */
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
      console.error('[INV SHEETS]', e);
      return null;
    }
  }

  /* ================================================================
     DATE / TIME PARSING HELPERS
     (Same approach as productavailability.js — handles both
     JS Date objects from Sheets cells AND string values.)
  ================================================================ */

  /**
   * Parse a datetime value that can be:
   *   - JS Date (Sheets DateTime cell)
   *   - "YYYY-MM-DDTHH:mm" or "YYYY-MM-DDTHH:mm:ss" (stored by frontend)
   *   - "YYYY-MM-DD HH:mm:ss" (Sheets export format)
   *   - "YYYY-MM-DD" (date only — treated as 00:00 of that day)
   * Returns milliseconds (number) or NaN on failure.
   */
  function parseDT(cell) {
    if (cell instanceof Date && !isNaN(cell.getTime())) return cell.getTime();
    const s = String(cell || '').trim();
    if (!s) return NaN;

    /* "YYYY-MM-DDTHH:mm" or "YYYY-MM-DDTHH:mm:ss" */
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (m) return new Date(+m[1], +m[2]-1, +m[3], +m[4], +m[5], 0).getTime();

    /* "YYYY-MM-DD HH:mm:ss" */
    let m2 = s.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/);
    if (m2) return new Date(+m2[1], +m2[2]-1, +m2[3], +m2[4], +m2[5], 0).getTime();

    /* "YYYY-MM-DD" — treat as start of day */
    let m3 = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m3) return new Date(+m3[1], +m3[2]-1, +m3[3], 0, 0, 0).getTime();

    return NaN;
  }

  /**
   * Format YYYY-MM-DD + HH:MM → "DD-Mon-YYYY H:MM AM/PM"
   */
  function formatAsOf(dateStr, timeStr) {
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const dp = dateStr.split('-');
    const mon = months[parseInt(dp[1], 10) - 1] || dp[1];
    const tp = timeStr.split(':');
    const h  = parseInt(tp[0], 10);
    const ampm = h >= 12 ? 'PM' : 'AM';
    const h12  = h % 12 || 12;
    return dp[2] + '-' + mon + '-' + dp[0] + ' ' + h12 + ':' + (tp[1] || '00') + ' ' + ampm;
  }

  /* ================================================================
     RAW MATERIAL MASTER — load list with units
     Returns: [{name, unit, itemCode}] sorted alphabetically by name
     Primary: Sheets action=getInventoryRawMaterials
     Fallback: localStorage gmp_rawmaterial
  ================================================================ */
  async function loadRawMaterials() {
    /* Try Sheets first */
    if (isSheetsConfigured()) {
      const res = await sheetsRequest({ action: 'getInventoryRawMaterials' });
      if (Array.isArray(res) && res.length > 0) {
        return { data: res, source: 'Sheets' };
      }
    }

    /* Fallback: localStorage gmp_rawmaterial */
    const all = JSON.parse(localStorage.getItem('gmp_rawmaterial') || '[]');
    const filtered = all
      .filter(r => !r.isDeleted && r.Status === 'Active')
      .map(r => ({
        name:     (r.ItemName || '').trim(),
        unit:     (r.Unit || '').trim(),
        itemCode: (r.ItemCode || '').trim(),
      }))
      .filter(r => r.name);

    return { data: filtered, source: 'Local' };
  }

  /* ================================================================
     SERVER-SIDE INVENTORY CALCULATION
     Called via: ?action=getInventory&asOfDate=YYYY-MM-DD&asOfTime=HH:MM&queriedBy=Name
     Returns: [{name, unit, itemCode, received, consumed, available}]
  ================================================================ */
  async function calcFromSheets(asOfDate, asOfTime, queriedBy) {
    const res = await sheetsRequest({
      action:    'getInventory',
      asOfDate:  asOfDate,
      asOfTime:  asOfTime,
      queriedBy: queriedBy,
    });
    if (res && Array.isArray(res.inventory)) {
      return res.inventory;   /* array of {name, unit, itemCode, received, consumed, available} */
    }
    return null;
  }

  /* ================================================================
     LOCAL INVENTORY CALCULATION (offline / fallback)
     Reads: gmp_rawmaterial, gmp_manufacturing
     Returns: [{name, unit, itemCode, received, consumed, available}]
  ================================================================ */
  function calcFromLocalStorage(asOfTs) {
    /* ── 1. Build inventory map from Raw Material Master ── */
    const rmAll = JSON.parse(localStorage.getItem('gmp_rawmaterial') || '[]');
    const invMap = {};   /* key = ItemName.trim().toUpperCase() */

    rmAll.forEach(function (r) {
      if (r.isDeleted || r.Status !== 'Active') return;
      const name = (r.ItemName || '').trim();
      if (!name) return;
      const key = name.toUpperCase();
      invMap[key] = {
        name:     name,
        unit:     (r.Unit || '').trim(),
        itemCode: (r.ItemCode || '').trim(),
        received: 0,
        consumed: 0,
      };
    });

    /* ── 2. Add receipts from Milk Procurement ──
       Milk Procurement is the primary raw material receipt source.
       Relevant fields: ProcurementDate (YYYY-MM-DD), QtyKg, isDeleted
       Milk Procurement handles milk — stored as the milk raw material.
       We use QtyKg for milk-type receipts.
       The ItemName for milk in Raw Material Master typically matches
       the MilkType selected in procurement.
    ── */
    const mpAll = JSON.parse(localStorage.getItem('gmp_milkprocurement') || '[]');
    mpAll.forEach(function (r) {
      if (r.isDeleted) return;
      /* Procurement date is date-only (YYYY-MM-DD); treat as start of that day */
      const ts = parseDT(r.ProcurementDate);
      if (isNaN(ts) || ts > asOfTs) return;

      /* Map MilkType to the raw material key */
      const milkType = (r.MilkType || '').trim();
      if (!milkType) return;
      const key = milkType.toUpperCase();

      if (!invMap[key]) {
        /* Create a placeholder if not in master — still track it */
        invMap[key] = { name: milkType, unit: 'Kg', itemCode: '', received: 0, consumed: 0 };
      }

      /* QtyKg is the canonical quantity in Kg */
      const qty = parseFloat(r.QtyKg) || 0;
      invMap[key].received += qty;

      /* Also credit Cream and Skim Milk as separate raw materials if tracked */
      if (r.CreamKg > 0) {
        const cKey = 'CREAM';
        if (!invMap[cKey]) {
          invMap[cKey] = { name: 'Cream', unit: 'Kg', itemCode: '', received: 0, consumed: 0 };
        }
        invMap[cKey].received += parseFloat(r.CreamKg) || 0;
      }
      if (r.SkimmedKg > 0) {
        const sKey = 'SKIMMED MILK';
        if (!invMap[sKey]) {
          invMap[sKey] = { name: 'Skimmed Milk', unit: 'Kg', itemCode: '', received: 0, consumed: 0 };
        }
        invMap[sKey].received += parseFloat(r.SkimmedKg) || 0;
      }
    });

    /* ── 3. Deduct consumption from Manufacturing ──
       ManufacturingProduction fields:
         DateTime:            "YYYY-MM-DDTHH:mm" or Date
         RawMaterialUsed:     JSON.stringify([name1, name2, ...])
         RawMaterialQuantity: JSON.stringify([qty1, qty2, ...])
         isDeleted:           bool
    ── */
    const mfgAll = JSON.parse(localStorage.getItem('gmp_manufacturing') || '[]');
    mfgAll.forEach(function (r) {
      if (r.isDeleted) return;
      const ts = parseDT(r.DateTime);
      if (isNaN(ts) || ts > asOfTs) return;

      /* Parse the JSON arrays safely */
      let names = [], qtys = [];
      try {
        names = JSON.parse(r.RawMaterialUsed     || '[]');
        qtys  = JSON.parse(r.RawMaterialQuantity || '[]');
      } catch (e) {
        return;   /* skip malformed records */
      }
      if (!Array.isArray(names) || !Array.isArray(qtys)) return;

      names.forEach(function (name, i) {
        const n = String(name || '').trim();
        if (!n) return;
        const key = n.toUpperCase();
        const qty = parseFloat(qtys[i]) || 0;

        if (!invMap[key]) {
          /* Raw material appeared in manufacturing but not in master */
          invMap[key] = { name: n, unit: '', itemCode: '', received: 0, consumed: 0 };
        }
        invMap[key].consumed += qty;
      });
    });

    /* ── 4. Build result array ── */
    const result = Object.values(invMap).map(function (item) {
      return Object.assign({}, item, {
        available: round3(item.received - item.consumed),
      });
    });

    /* Sort alphabetically by name */
    result.sort((a, b) => a.name.localeCompare(b.name));
    return result;
  }

  /* ================================================================
     RENDER INVENTORY TABLE
  ================================================================ */
  function renderTable(rows, source) {
    const tbody      = document.getElementById('inv_tbody');
    const placeholder = document.getElementById('inv_placeholder');
    const tableWrap  = document.querySelector('.inv-table-wrap');

    /* Summary counters */
    let inStock  = 0;
    let zeroOrNeg = 0;

    if (!rows || rows.length === 0) {
      tbody.innerHTML = '<tr class="inv-empty-row"><td colspan="5">⚠️ No raw materials found in master. Please add them in Masters → Raw Material.</td></tr>';
      placeholder.classList.add('hidden');
      tableWrap.classList.remove('hidden');

      document.getElementById('inv_totalMaterials').textContent = '0';
      document.getElementById('inv_inStock').textContent        = '0';
      document.getElementById('inv_zeroStock').textContent      = '0';
      document.getElementById('inv_dataSource').textContent     = source || '—';
      return;
    }

    let html = '';
    rows.forEach(function (item, i) {
      const qty        = round3(item.available);
      const qtyDisplay = qty % 1 === 0 ? qty.toString() : qty.toFixed(3).replace(/\.?0+$/, '');

      let qtyClass, badge, badgeClass;
      if (qty > 0) {
        qtyClass  = 'qty-positive';
        badge     = '✅ In Stock';
        badgeClass = 'inv-badge-good';
        inStock++;
      } else if (qty === 0) {
        qtyClass  = 'qty-zero';
        badge     = '⚫ Zero';
        badgeClass = 'inv-badge-zero';
        zeroOrNeg++;
      } else {
        qtyClass  = 'qty-negative';
        badge     = '⚠️ Negative';
        badgeClass = 'inv-badge-negative';
        zeroOrNeg++;
      }

      html += `<tr>
        <td class="inv-td-num">${i + 1}</td>
        <td class="inv-td-name">${esc(item.name)}</td>
        <td class="inv-td-qty ${qtyClass}">${esc(qtyDisplay)}</td>
        <td class="inv-td-unit">${esc(item.unit || '—')}</td>
        <td class="inv-td-status"><span class="inv-badge ${badgeClass}">${badge}</span></td>
      </tr>`;
    });

    tbody.innerHTML = html;
    placeholder.classList.add('hidden');
    tableWrap.classList.remove('hidden');

    /* Update summary strip */
    document.getElementById('inv_totalMaterials').textContent = rows.length;
    document.getElementById('inv_inStock').textContent        = inStock;
    document.getElementById('inv_zeroStock').textContent      = zeroOrNeg;
    document.getElementById('inv_dataSource').textContent     = source || '—';
  }

  /* ================================================================
     MAIN CALCULATION TRIGGER
     Called whenever date or time changes.
  ================================================================ */
  async function calculate() {
    const dateEl = document.getElementById('inv_date');
    const timeEl = document.getElementById('inv_time');
    const asOfDate = dateEl.value;
    const asOfTime = timeEl.value;

    if (!asOfDate || !asOfTime) {
      /* Not enough info — show placeholder */
      document.getElementById('inv_asOfDisplay').textContent = '—';
      document.getElementById('inv_gridMeta').textContent    = '—';
      document.getElementById('inv_placeholder').classList.remove('hidden');
      document.querySelector('.inv-table-wrap').classList.add('hidden');
      return;
    }

    /* Build as-of timestamp */
    const asOfTs = parseDT(asOfDate + 'T' + asOfTime);
    if (isNaN(asOfTs)) {
      toast('⚠️ Invalid date or time selected.', 'error');
      return;
    }

    /* Show loading state */
    const loadingBadge = document.getElementById('inv_loadingBadge');
    loadingBadge.classList.remove('hidden');
    document.getElementById('inv_asOfDisplay').textContent = formatAsOf(asOfDate, asOfTime);
    document.getElementById('inv_gridMeta').textContent    = 'Calculating…';

    let rows  = null;
    let source = 'Local';

    try {
      /* ── Try server-side calculation first ── */
      if (isSheetsConfigured()) {
        rows = await calcFromSheets(asOfDate, asOfTime, currentUser ? currentUser.name : 'Unknown');
        if (rows) source = 'Sheets (Live)';
      }

      /* ── Fallback: local calculation ── */
      if (!rows) {
        rows = calcFromLocalStorage(asOfTs);
        source = 'Local';
      }

      /* Render the table */
      renderTable(rows, source);
      document.getElementById('inv_gridMeta').textContent =
        'As of: ' + formatAsOf(asOfDate, asOfTime) + ' · ' + (rows ? rows.length : 0) + ' materials';

    } catch (err) {
      console.error('[INV] Calculation error:', err);
      /* Try local as last resort */
      try {
        rows = calcFromLocalStorage(asOfTs);
        renderTable(rows, 'Local (Fallback)');
        document.getElementById('inv_gridMeta').textContent =
          'As of: ' + formatAsOf(asOfDate, asOfTime) + ' · ' + (rows ? rows.length : 0) + ' materials · ⚠️ Fallback data';
      } catch (e2) {
        console.error('[INV] Fallback error:', e2);
        toast('⚠️ Could not calculate inventory. Please try again.', 'error');
        document.getElementById('inv_gridMeta').textContent = '⚠️ Calculation failed';
      }
    } finally {
      loadingBadge.classList.add('hidden');
    }
  }

  /* ================================================================
     INIT
  ================================================================ */
  function init(user) {
    currentUser = user;

    /* Set defaults: today's date and current time */
    const dateEl = document.getElementById('inv_date');
    const timeEl = document.getElementById('inv_time');

    if (dateEl && !dateEl.value) dateEl.value = todayISO();
    if (timeEl && !timeEl.value) timeEl.value = currentTimeHHMM();

    /* Auto-calculate on date or time change — debounced by 400ms */
    function onDateTimeChange() {
      clearTimeout(_calcTimer);
      _calcTimer = setTimeout(calculate, 400);
    }

    if (dateEl) dateEl.addEventListener('change', onDateTimeChange);
    if (timeEl) timeEl.addEventListener('change', onDateTimeChange);

    /* Initial calculation with today + now */
    calculate();
  }

  /* Public API */
  return { init };

})();
