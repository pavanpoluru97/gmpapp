/**
 * ================================================================
 * GoldenDairyProducts — manufacturing.js
 *
 * Manufacturing Production module.
 * Follows the exact same patterns as milkprocurement.js:
 *   - localStorage for offline / instant UX
 *   - Google Sheets via Apps Script Web App for persistence
 *   - Same audit helpers, toast, and modal patterns
 *
 * SHEETS WEBAPP URL: paste your deployed Apps Script URL below.
 * SHEET NAME: ManufacturingProduction (exact, as per sheet setup)
 * ================================================================
 */

window.ManufacturingApp = (function () {

  /* ── Sheets config ─────────────────────────────────────────
     Paste your Apps Script Web App URL here (same URL as
     used in masters.js and milkprocurement.js).
  ──────────────────────────────────────────────────────────── */
  const SHEETS_WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbwo_oV7cJ11EA9rgeyJ1lNTFPzlLpdct8G7ZKxwUJ6nH9xY-lQJSdpipfKgw-dmYg2yLw/exec';
  const SHEET_NAME        = 'ManufacturingProduction';

  /* ── Units constant ─────────────────────────────────────── */
  const UNITS = ['kgs', 'lit', 'packets', 'nos'];

  /* ── State ──────────────────────────────────────────────── */
  let currentUser = null;
  let _editId     = null;
  let _deleteId   = null;

  /* ── localStorage helpers ────────────────────────────────── */
  function loadStore()       { return JSON.parse(localStorage.getItem('gmp_manufacturing') || '[]'); }
  function saveStore(data)   { localStorage.setItem('gmp_manufacturing', JSON.stringify(data)); }

  /* ── Utilities ───────────────────────────────────────────── */
  function genId()  { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function nowStr() { return new Date().toLocaleString('en-IN'); }

  /* ── Audit helpers ───────────────────────────────────────── */
  function auditCreate() {
    return {
      CreatedBy: currentUser.name, CreatedAt: nowStr(),
      UpdatedBy: '',               UpdatedAt: '',
      isDeleted: false,
    };
  }
  function auditUpdate(rec) {
    rec.UpdatedBy = currentUser.name;
    rec.UpdatedAt = nowStr();
    return rec;
  }
  function auditDelete(rec) {
    rec.isDeleted = true;
    rec.UpdatedBy = currentUser.name;
    rec.UpdatedAt = nowStr();
    return rec;
  }

  /* ── Toast ───────────────────────────────────────────────── */
  function toast(msg, type) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.className   = 'toast ' + (type || 'success');
    el.classList.remove('hidden');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add('hidden'), 3500);
  }

  /* ── Sheets helpers ─────────────────────────────────────── */
  function isSheetsConfigured() {
    return SHEETS_WEBAPP_URL && SHEETS_WEBAPP_URL !== 'YOUR_APPS_SCRIPT_WEBAPP_URL_HERE';
  }

  async function sheetsRequest(params) {
    if (!isSheetsConfigured()) return null;
    try {
      const qs  = Object.entries(params)
        .map(([k, v]) => k + '=' + encodeURIComponent(typeof v === 'object' ? JSON.stringify(v) : v))
        .join('&');
      const res  = await fetch(SHEETS_WEBAPP_URL + '?' + qs);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (e) {
      console.error('[MFG SHEETS]', e);
      return null;
    }
  }

  /* ================================================================
     DROPDOWN LOADERS
     Primary source: Google Sheets (via Apps Script).
     Fallback: localStorage (Masters data saved locally).
  ================================================================ */

  /* ── Load Products dropdown ──────────────────────────────── */
  async function loadProducts() {
    const sel = document.getElementById('mfg_productName');
    const cur = sel.value;

    /* Try Sheets first */
    if (isSheetsConfigured()) {
      const res = await sheetsRequest({ action: 'getProductsForManufacturing' });
      if (Array.isArray(res) && res.length > 0) {
        populateSelect(sel, res, cur);
        return;
      }
    }

    /* Fallback: Masters localStorage — filter UPPER(Category) === "PRODUCT" */
    const allProducts = JSON.parse(localStorage.getItem('gmp_product') || '[]');
    const products    = allProducts
      .filter(p => !p.isDeleted && p.Status === 'Active' &&
                   typeof p.Category === 'string' &&
                   p.Category.trim().toUpperCase() === 'PRODUCT')
      .map(p => p.ProductName);

    if (products.length > 0) {
      populateSelect(sel, products, cur);
    } else {
      sel.innerHTML = '<option value="">-- Select Product --</option>' +
        '<option value="" disabled>⚠️ Add products with Category=PRODUCT in Masters</option>';
    }
  }

  /* ── Load Raw Materials dropdown ────────────────────────── */
  async function loadRawMaterials() {
    /* Try Sheets first */
    if (isSheetsConfigured()) {
      const res = await sheetsRequest({ action: 'getRawMaterials' });
      if (Array.isArray(res) && res.length > 0) {
        _cachedRawMaterials = res;
        return;
      }
    }

    /* Fallback: Raw Material Master localStorage */
    const allRM = JSON.parse(localStorage.getItem('gmp_rawmaterial') || '[]');
    _cachedRawMaterials = allRM
      .filter(r => !r.isDeleted && r.Status === 'Active')
      .map(r => r.ItemName || r.RawMaterialName || '')
      .filter(Boolean);
  }

  /* Cache for raw material names (loaded once on init) */
  let _cachedRawMaterials = [];

  /* ── Helper: populate a <select> with an array of option strings ── */
  function populateSelect(sel, options, restoreVal) {
    sel.innerHTML = '<option value="">-- Select --</option>';
    options.forEach(function (o) {
      const opt = document.createElement('option');
      opt.value = o; opt.textContent = o;
      sel.appendChild(opt);
    });
    if (restoreVal) sel.value = restoreVal;
  }

  /* ── Build a raw-material <select> from cached list ─────── */
  function buildRmSelect(selectedVal) {
    let html = '<option value="">-- Raw Material --</option>';
    _cachedRawMaterials.forEach(function (name) {
      html += `<option value="${esc(name)}" ${selectedVal === name ? 'selected' : ''}>${esc(name)}</option>`;
    });
    return html;
  }

  /* ── Build a unit <select> ──────────────────────────────── */
  function buildUnitSelect(selectedVal) {
    let html = '<option value="">-- Unit --</option>';
    UNITS.forEach(function (u) {
      html += `<option value="${u}" ${selectedVal === u ? 'selected' : ''}>${u}</option>`;
    });
    return html;
  }

  /* ── HTML escape helper ─────────────────────────────────── */
  function esc(s) {
    return String(s || '').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }

  /* ================================================================
     RAW MATERIAL ROWS (dynamic add / remove)
  ================================================================ */

  /* ── Add one raw material row to the list ────────────────── */
  function addRmRow(name, qty, unit) {
    const list = document.getElementById('mfg_rmList');
    const div  = document.createElement('div');
    div.className = 'mfg-rm-row';
    div.innerHTML = `
      <select class="form-input rm-name" style="min-width:0;">
        ${buildRmSelect(name || '')}
      </select>
      <input class="form-input rm-qty" type="number" min="0" step="0.001"
             placeholder="Qty" value="${esc(qty || '')}" />
      <select class="form-input rm-unit" style="min-width:0;">
        ${buildUnitSelect(unit || '')}
      </select>
      <button class="btn-rm-remove" title="Remove">✕</button>
    `;
    div.querySelector('.btn-rm-remove').addEventListener('click', function () {
      div.remove();
    });
    list.appendChild(div);
  }

  /* ── Collect all raw material rows ──────────────────────── */
  function collectRmRows() {
    const list  = document.getElementById('mfg_rmList');
    const rows  = list.querySelectorAll('.mfg-rm-row');
    const names = [], qtys = [], units = [];
    rows.forEach(function (row) {
      const name = row.querySelector('.rm-name').value.trim();
      const qty  = parseFloat(row.querySelector('.rm-qty').value)  || 0;
      const unit = row.querySelector('.rm-unit').value;
      if (name) { names.push(name); qtys.push(qty); units.push(unit); }
    });
    return { names, qtys, units };
  }

  /* ── Clear all raw material rows and add one empty row ───── */
  function resetRmRows() {
    document.getElementById('mfg_rmList').innerHTML = '';
    addRmRow('', '', '');
  }

  /* ================================================================
     FORM — collect, validate, clear, populate
  ================================================================ */

  /* ── Collect form data into an object ────────────────────── */
  function collectData() {
    const rm = collectRmRows();
    return {
      ProductName:          document.getElementById('mfg_productName').value.trim(),
      DateTime:             document.getElementById('mfg_dateTime').value,
      RawMaterialUsed:      JSON.stringify(rm.names),
      RawMaterialQuantity:  JSON.stringify(rm.qtys),
      RawMaterialUnit:      JSON.stringify(rm.units),
      TimeTaken:            document.getElementById('mfg_timeTaken').value.trim(),
      MadeBy:               document.getElementById('mfg_madeBy').value.trim(),
      YieldQuantity:        parseFloat(document.getElementById('mfg_yieldQty').value) || 0,
      YieldUnit:            document.getElementById('mfg_yieldUnit').value,
    };
  }

  /* ── Validate form ───────────────────────────────────────── */
  function validate(d) {
    hideFieldError('mfg_timeTakenErr');

    if (!d.ProductName) {
      toast('⚠️ Please select a Product Name.', 'error');
      document.getElementById('mfg_productName').focus();
      return false;
    }
    if (!d.DateTime) {
      toast('⚠️ Please select Date & Time.', 'error');
      document.getElementById('mfg_dateTime').focus();
      return false;
    }

    /* Validate raw material: at least one must have a name */
    const rm = collectRmRows();
    if (rm.names.length === 0) {
      toast('⚠️ Please add at least one Raw Material.', 'error');
      return false;
    }

    /* Time Taken format: hh:mm:ss */
    const timeRegex = /^\d{2}:\d{2}:\d{2}$/;
    if (!d.TimeTaken || !timeRegex.test(d.TimeTaken)) {
      showFieldError('mfg_timeTakenErr');
      toast('⚠️ Time Taken must be in hh:mm:ss format.', 'error');
      document.getElementById('mfg_timeTaken').focus();
      return false;
    }

    if (!d.MadeBy) {
      toast('⚠️ Please enter Made By (person name).', 'error');
      document.getElementById('mfg_madeBy').focus();
      return false;
    }
    if (!d.YieldQuantity || d.YieldQuantity <= 0) {
      toast('⚠️ Yield Quantity must be greater than 0.', 'error');
      document.getElementById('mfg_yieldQty').focus();
      return false;
    }
    if (!d.YieldUnit) {
      toast('⚠️ Please select a Yield Unit.', 'error');
      document.getElementById('mfg_yieldUnit').focus();
      return false;
    }

    return true;
  }

  function showFieldError(id) { const e = document.getElementById(id); if (e) e.classList.add('visible'); }
  function hideFieldError(id) { const e = document.getElementById(id); if (e) e.classList.remove('visible'); }

  /* ── Clear / reset form ──────────────────────────────────── */
  function clearForm() {
    _editId = null;
    hideFieldError('mfg_timeTakenErr');

    document.getElementById('mfg_productName').value = '';
    document.getElementById('mfg_dateTime').value    = defaultDateTime();
    document.getElementById('mfg_timeTaken').value   = '';
    document.getElementById('mfg_madeBy').value      = '';
    document.getElementById('mfg_yieldQty').value    = '';
    document.getElementById('mfg_yieldUnit').value   = '';

    resetRmRows();

    document.getElementById('mfg_saveBtn').textContent = '💾 Save Record';
    document.getElementById('mfg_editBadge').classList.remove('visible');

    /* Refresh product dropdown to catch new masters entries */
    loadProducts();
  }

  /* ── Default datetime string: current local datetime ─────── */
  function defaultDateTime() {
    const d   = new Date();
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  /* ── Populate form for editing ───────────────────────────── */
  function populateForm(rec) {
    _editId = rec._id;

    document.getElementById('mfg_productName').value = rec.ProductName  || '';
    document.getElementById('mfg_dateTime').value    = toDatetimeLocal(rec.DateTime);
    document.getElementById('mfg_timeTaken').value   = rec.TimeTaken    || '';
    document.getElementById('mfg_madeBy').value      = rec.MadeBy       || '';
    document.getElementById('mfg_yieldQty').value    = rec.YieldQuantity || '';
    document.getElementById('mfg_yieldUnit').value   = rec.YieldUnit    || '';

    /* Rebuild raw material rows */
    document.getElementById('mfg_rmList').innerHTML = '';
    const names = safeParseJSON(rec.RawMaterialUsed,   []);
    const qtys  = safeParseJSON(rec.RawMaterialQuantity,[]);
    const units = safeParseJSON(rec.RawMaterialUnit,   []);

    if (names.length > 0) {
      names.forEach(function (name, i) {
        addRmRow(name, qtys[i] || '', units[i] || '');
      });
    } else {
      addRmRow('', '', '');
    }

    document.getElementById('mfg_saveBtn').textContent = '✏️ Update Record';
    document.getElementById('mfg_editBadge').classList.add('visible');

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ── Convert stored datetime string → datetime-local value ── */
  function toDatetimeLocal(str) {
    if (!str) return defaultDateTime();
    /* If already in "YYYY-MM-DDTHH:mm" format */
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(str)) return str.slice(0, 16);
    /* Try parsing: "YYYY-MM-DD HH:mm:ss" */
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(str)) return str.slice(0, 10) + 'T' + str.slice(11, 16);
    return defaultDateTime();
  }

  /* ── Safe JSON parse with fallback ──────────────────────── */
  function safeParseJSON(str, fallback) {
    try { return JSON.parse(str); } catch (e) { return fallback; }
  }

  /* ================================================================
     SAVE RECORD
  ================================================================ */
  async function saveRecord() {
    const data = collectData();
    if (!validate(data)) return;

    const store = loadStore();
    let savedRecord, action;

    if (_editId) {
      action = 'UPDATE';
      const idx = store.findIndex(r => r._id === _editId);
      if (idx > -1) {
        store[idx] = auditUpdate(Object.assign(store[idx], data));
        savedRecord = store[idx];
      }
    } else {
      action = 'ADD';
      savedRecord = Object.assign({ _id: genId() }, data, auditCreate());
      store.push(savedRecord);
    }

    saveStore(store);
    renderTable();
    clearForm();
    toast(action === 'ADD' ? '✅ Production record saved!' : '✅ Production record updated!');

    /* Async Sheets write — non-blocking */
    if (savedRecord && isSheetsConfigured()) {
      const sheetAction = action === 'ADD'
        ? 'addManufacturingProduction'
        : 'updateManufacturingProduction';

      const params = action === 'ADD'
        ? {
            action: sheetAction,
            data: JSON.stringify(Object.assign({}, savedRecord, { CreatedBy: currentUser.name })),
          }
        : {
            action: sheetAction,
            id:     savedRecord.ProductionID || savedRecord._id,
            data:   JSON.stringify(Object.assign({}, savedRecord, { UpdatedBy: currentUser.name })),
          };

      const res = await sheetsRequest(params);
      if (!res || res.error) {
        toast('✅ Saved locally. ⚠️ Sheets write failed — check connection.', 'error');
      }
    }
  }

  /* ================================================================
     DELETE RECORD (Soft Delete)
  ================================================================ */
  function confirmDelete(id) {
    _deleteId = id;
    document.getElementById('mfg_deleteModal').classList.remove('hidden');
  }

  async function doDelete() {
    const store = loadStore();
    const idx   = store.findIndex(r => r._id === _deleteId);
    let deleted;

    if (idx > -1) {
      deleted = auditDelete(store[idx]);
    }

    saveStore(store);
    _deleteId = null;
    document.getElementById('mfg_deleteModal').classList.add('hidden');
    renderTable();
    toast('🗑️ Record deleted.');

    /* Async Sheets soft-delete */
    if (deleted && isSheetsConfigured() && deleted.ProductionID) {
      sheetsRequest({
        action:    'deleteManufacturingProduction',
        id:        deleted.ProductionID,
        deletedBy: currentUser.name,
      });
    }
  }

  /* ================================================================
     VIEW RECORD (modal)
  ================================================================ */
  function viewRecord(id) {
    const rec = loadStore().find(r => r._id === id);
    if (!rec) return;

    function vr(label, val) {
      return `<div class="view-row">
        <span class="view-label">${label}</span>
        <span class="view-val">${val || '—'}</span>
      </div>`;
    }

    /* Format raw materials nicely */
    const rmNames = safeParseJSON(rec.RawMaterialUsed,    []);
    const rmQtys  = safeParseJSON(rec.RawMaterialQuantity, []);
    const rmUnits = safeParseJSON(rec.RawMaterialUnit,     []);
    let rmHtml = '';
    if (rmNames.length > 0) {
      rmHtml = rmNames.map(function (name, i) {
        return `<div style="padding:4px 0;border-bottom:1px solid #f5f5f5;">
          <strong>${esc(name)}</strong>
          ${rmQtys[i] ? ' — ' + rmQtys[i] + ' ' + (rmUnits[i] || '') : ''}
        </div>`;
      }).join('');
    } else {
      rmHtml = '—';
    }

    const html = `
      <div style="grid-column:1/-1;">
        <div class="audit-title" style="margin-bottom:10px;">📦 Production Details</div>
        ${vr('Production ID', rec.ProductionID || '—')}
        ${vr('Product Name',  rec.ProductName)}
        ${vr('Date &amp; Time', rec.DateTime)}

        <div class="audit-title" style="margin:14px 0 6px;">🌾 Raw Materials Used</div>
        <div style="padding:8px 0;">${rmHtml}</div>

        <div class="audit-title" style="margin:14px 0 10px;">⚙️ Production Info</div>
        ${vr('Time Taken', rec.TimeTaken)}
        ${vr('Made By',    rec.MadeBy)}

        <div class="audit-title" style="margin:14px 0 10px;">📊 Yield</div>
        ${vr('Yield Quantity', rec.YieldQuantity)}
        ${vr('Yield Unit',     rec.YieldUnit)}

        <div class="audit-section" style="margin-top:14px;">
          <div class="audit-title">📋 Audit Information</div>
          ${vr('Created By', rec.CreatedBy)}    ${vr('Created On', rec.CreatedAt)}
          ${vr('Updated By', rec.UpdatedBy || '—')} ${vr('Updated On', rec.UpdatedAt || '—')}
        </div>
      </div>`;

    document.getElementById('mfg_viewBody').innerHTML = html;
    document.getElementById('mfg_viewModal').classList.remove('hidden');
  }

  /* ================================================================
     RENDER TABLE
  ================================================================ */
  function renderTable(searchQ, fromDate, toDate) {
    /* Persist filter state in closure for re-renders from search */
    renderTable._search  = searchQ  !== undefined ? searchQ  : (renderTable._search  || '');
    renderTable._from    = fromDate  !== undefined ? fromDate  : (renderTable._from   || '');
    renderTable._to      = toDate    !== undefined ? toDate    : (renderTable._to     || '');

    const q    = renderTable._search.toLowerCase();
    const from = renderTable._from;
    const to   = renderTable._to;

    const store = loadStore().filter(r => !r.isDeleted);
    const tbody = document.getElementById('mfg_tbody');
    let rows = store;

    /* Search filter */
    if (q) {
      rows = rows.filter(r =>
        (r.ProductName || '').toLowerCase().includes(q) ||
        (r.MadeBy      || '').toLowerCase().includes(q) ||
        (r.ProductionID|| '').toLowerCase().includes(q)
      );
    }

    /* Date range filter — compare against DateTime field date part */
    if (from) {
      rows = rows.filter(r => {
        const d = (r.DateTime || '').slice(0, 10);
        return d >= from;
      });
    }
    if (to) {
      rows = rows.filter(r => {
        const d = (r.DateTime || '').slice(0, 10);
        return d <= to;
      });
    }

    /* Update count badge */
    const badge = document.getElementById('mfg_countBadge');
    if (badge) badge.textContent = rows.length + (rows.length === 1 ? ' record' : ' records');

    if (!rows.length) {
      tbody.innerHTML = '<tr class="empty-row"><td colspan="9">No records found.</td></tr>';
      return;
    }

    tbody.innerHTML = rows.map(function (r, i) {
      /* Format raw materials as tags */
      const rmNames = safeParseJSON(r.RawMaterialUsed,    []);
      const rmQtys  = safeParseJSON(r.RawMaterialQuantity, []);
      const rmUnits = safeParseJSON(r.RawMaterialUnit,     []);
      const rmTagsHtml = rmNames.length > 0
        ? '<div class="rm-tags">' + rmNames.map(function (name, idx) {
            const detail = rmQtys[idx] ? rmQtys[idx] + ' ' + (rmUnits[idx] || '') : '';
            return `<span class="rm-tag">${esc(name)}${detail ? ' (' + detail + ')' : ''}</span>`;
          }).join('') + '</div>'
        : '—';

      /* Format DateTime nicely */
      const dtDisplay = formatDisplayDateTime(r.DateTime);

      return `<tr>
        <td>${i + 1}</td>
        <td><strong>${esc(r.ProductionID || '—')}</strong></td>
        <td>${esc(r.ProductName)}</td>
        <td style="white-space:nowrap;">${dtDisplay}</td>
        <td>${rmTagsHtml}</td>
        <td>${esc(r.TimeTaken)}</td>
        <td>${esc(r.MadeBy)}</td>
        <td><strong>${r.YieldQuantity}</strong> ${esc(r.YieldUnit)}</td>
        <td>
          <div class="action-btns">
            <button class="btn-view"   onclick="ManufacturingApp.view('${r._id}')"   title="View">👁️</button>
            <button class="btn-edit"   onclick="ManufacturingApp.edit('${r._id}')"   title="Edit">✏️</button>
            <button class="btn-delete" onclick="ManufacturingApp.del('${r._id}')"    title="Delete">🗑️</button>
          </div>
        </td>
      </tr>`;
    }).join('');
  }

  /* ── Format datetime for display ────────────────────────── */
  function formatDisplayDateTime(str) {
    if (!str) return '—';
    /* "YYYY-MM-DDTHH:mm" → "DD/MM/YYYY HH:mm" */
    const m = str.match(/^(\d{4})-(\d{2})-(\d{2})T?(\d{2}):(\d{2})/);
    if (m) return `${m[3]}/${m[2]}/${m[1]}<br/><span style="color:#888;font-size:0.82em;">${m[4]}:${m[5]}</span>`;
    return esc(str);
  }

  /* ================================================================
     INIT
  ================================================================ */
  function init(user) {
    currentUser = user;

    /* Set default datetime */
    const dtEl = document.getElementById('mfg_dateTime');
    if (dtEl) dtEl.value = defaultDateTime();

    /* Load dropdowns */
    loadRawMaterials().then(function () {
      /* Add first empty raw material row after RM list is loaded */
      resetRmRows();
    });
    loadProducts();

    /* Render existing records */
    renderTable();

    /* ── Event: Add raw material row ── */
    document.getElementById('mfg_addRmBtn').addEventListener('click', function () {
      addRmRow('', '', '');
    });

    /* ── Event: Save button ── */
    document.getElementById('mfg_saveBtn').addEventListener('click', saveRecord);

    /* ── Event: Clear button ── */
    document.getElementById('mfg_clearBtn').addEventListener('click', clearForm);

    /* ── Event: Search ── */
    document.getElementById('mfg_search').addEventListener('input', function () {
      renderTable(this.value);
    });

    /* ── Event: Date filters ── */
    document.getElementById('mfg_filterFrom').addEventListener('change', function () {
      renderTable(undefined, this.value, document.getElementById('mfg_filterTo').value);
    });
    document.getElementById('mfg_filterTo').addEventListener('change', function () {
      renderTable(undefined, document.getElementById('mfg_filterFrom').value, this.value);
    });
    document.getElementById('mfg_clearFilter').addEventListener('click', function () {
      document.getElementById('mfg_filterFrom').value = '';
      document.getElementById('mfg_filterTo').value   = '';
      renderTable(undefined, '', '');
    });

    /* ── Event: View modal close ── */
    document.getElementById('mfg_viewClose').addEventListener('click',    closeViewModal);
    document.getElementById('mfg_viewCloseBtn').addEventListener('click', closeViewModal);
    document.getElementById('mfg_viewModal').addEventListener('click', function (e) {
      if (e.target.id === 'mfg_viewModal') closeViewModal();
    });

    /* ── Event: Delete modal ── */
    document.getElementById('mfg_deleteConfirmBtn').addEventListener('click', doDelete);
    document.getElementById('mfg_deleteCancelBtn').addEventListener('click', function () {
      _deleteId = null;
      document.getElementById('mfg_deleteModal').classList.add('hidden');
    });
    document.getElementById('mfg_deleteModal').addEventListener('click', function (e) {
      if (e.target.id === 'mfg_deleteModal') {
        _deleteId = null;
        document.getElementById('mfg_deleteModal').classList.add('hidden');
      }
    });

    /* ── Event: ESC closes modals ── */
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        closeViewModal();
        document.getElementById('mfg_deleteModal').classList.add('hidden');
      }
    });

    /* ── Re-load products if Masters data changes in another tab ── */
    window.addEventListener('storage', function (e) {
      if (e.key === 'gmp_product') loadProducts();
    });
  }

  function closeViewModal() {
    document.getElementById('mfg_viewModal').classList.add('hidden');
  }

  /* ================================================================
     PUBLIC API
  ================================================================ */
  return {
    init,
    view: viewRecord,
    edit(id) {
      const rec = loadStore().find(r => r._id === id);
      if (rec) populateForm(rec);
    },
    del: confirmDelete,
    /* Expose for masters.js to call when products list is updated */
    refreshProducts: loadProducts,
  };

})();
