/**
 * ================================================================
 * GoldenDairyProducts — orders.js
 *
 * Implements TWO sub-modules:
 *   1. Orders         — Orders & Advances management
 *   2. DailyCustomers — Daily Customer Deliveries
 *
 * Architecture mirrors manufacturing.js / employee.js:
 *   - localStorage for offline / instant UX
 *   - Google Sheets via Apps Script Web App for persistence
 *   - Dedicated ADD / UPDATE / DELETE sheet actions with full audit
 *   - Same audit helpers, toast, and modal patterns
 *
 * SHEET NAMES: Orders | DailyCustomers
 * ================================================================
 */

window.OrdersModule = (function () {

  /* ── Sheets config ─────────────────────────────────────────── */
  const SHEETS_WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbwo_oV7cJ11EA9rgeyJ1lNTFPzlLpdct8G7ZKxwUJ6nH9xY-lQJSdpipfKgw-dmYg2yLw/exec';

  /* ── Units ──────────────────────────────────────────────────── */
  const UNITS = ['Kg', 'Grams', 'Litres', 'Millilitres', 'Pieces'];

  /* ── Shared state ───────────────────────────────────────────── */
  let currentUser = null;

  /* ── localStorage helpers ────────────────────────────────────── */
  function loadStore(key)       { return JSON.parse(localStorage.getItem('gmp_' + key) || '[]'); }
  function saveStore(key, data) { localStorage.setItem('gmp_' + key, JSON.stringify(data)); }

  /* ── Utilities ──────────────────────────────────────────────── */
  function genId(prefix) {
    return (prefix || 'REC') + '-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase();
  }
  function nowStr()   { return new Date().toLocaleString('en-IN'); }
  function todayISO() {
    const d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function isoTimestamp() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }
  function pad(n) { return String(n).padStart(2, '0'); }

  /* ── Audit helpers ──────────────────────────────────────────── */
  function auditCreate() {
    return {
      CreatedBy:       currentUser.name,
      CreatedDateTime: nowStr(),
      UpdatedBy:       '',
      UpdatedDateTime: '',
      DeletedBy:       '',
      DeletedDateTime: '',
      isDeleted:       false,
    };
  }
  function auditUpdate(rec) {
    rec.UpdatedBy       = currentUser.name;
    rec.UpdatedDateTime = nowStr();
    return rec;
  }
  function auditDelete(rec) {
    rec.isDeleted       = true;
    rec.DeletedBy       = currentUser.name;
    rec.DeletedDateTime = nowStr();
    return rec;
  }

  /* ── Toast ──────────────────────────────────────────────────── */
  function toast(msg, type) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.className   = 'toast ' + (type || 'success');
    el.classList.remove('hidden');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add('hidden'), 3500);
  }

  /* ── HTML escape ────────────────────────────────────────────── */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/"/g, '&quot;')
      .replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /* ── Sheets helpers ─────────────────────────────────────────── */
  function isSheetsConfigured() {
    return SHEETS_WEBAPP_URL && SHEETS_WEBAPP_URL !== 'YOUR_APPS_SCRIPT_WEBAPP_URL_HERE';
  }

  function fetchWithTimeout(url, ms) {
    return new Promise(function (resolve) {
      const timer = setTimeout(function () { resolve(null); }, ms || 10000);
      fetch(url)
        .then(function (res) { return res.ok ? res.json() : null; })
        .then(function (json) { clearTimeout(timer); resolve(json); })
        .catch(function ()   { clearTimeout(timer); resolve(null); });
    });
  }

  async function sheetsRequest(params) {
    if (!isSheetsConfigured()) return null;
    try {
      const qs  = Object.entries(params)
        .map(([k, v]) => k + '=' + encodeURIComponent(typeof v === 'object' ? JSON.stringify(v) : v))
        .join('&');
      return await fetchWithTimeout(SHEETS_WEBAPP_URL + '?' + qs, 10000);
    } catch (e) {
      console.error('[ORDERS SHEETS]', e);
      return null;
    }
  }

  /* ── View modal helpers ─────────────────────────────────────── */
  function vSection(title, rows) {
    return `<div class="ord-view-section">
      <div class="ord-view-section-title">${title}</div>${rows}
    </div>`;
  }
  function vRow(label, value) {
    return `<div class="ord-view-row">
      <span class="ord-view-label">${esc(label)}</span>
      <span class="ord-view-value">${value != null && value !== '' ? esc(String(value)) : '—'}</span>
    </div>`;
  }

  /* ================================================================
     MODULE TAB SWITCHING
  ================================================================ */
  function initModuleTabs() {
    const bar  = document.getElementById('ord_tabBar');
    const tabs = bar.querySelectorAll('.tab-btn');
    tabs.forEach(function (btn) {
      btn.addEventListener('click', function () {
        tabs.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const target = btn.getAttribute('data-tab');
        document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
        const panel = document.getElementById('tab-' + target);
        if (panel) panel.classList.add('active');
      });
    });
  }

  /* ================================================================
     EMPLOYEE / PRODUCT LOADERS — shared by both sub-modules
  ================================================================ */

  /* ── All active employees (for Orders "Delivery By") ─────────── */
  async function loadEmployeesForOrders(selId) {
    const sel = document.getElementById(selId);
    if (!sel) return;
    const cur = sel.value;
    let employees = [];

    if (isSheetsConfigured()) {
      const res = await sheetsRequest({ action: 'getOrderEmployees' });
      if (Array.isArray(res) && res.length > 0) {
        employees = res;
      }
    }

    if (!employees.length) {
      employees = loadStore('employee')
        .filter(e => !e.isDeleted && String(e.Status || '').toUpperCase() === 'ACTIVE')
        .map(e => ({ name: e.EmployeeName || e.Name || '', role: e.Role || '' }));
    }

    sel.innerHTML = '<option value="">-- Select Person --</option>';
    employees.forEach(function (e) {
      const nm = (e.name || '').trim();
      if (!nm) return;
      const opt = document.createElement('option');
      opt.value = nm; opt.textContent = nm;
      if (nm === cur) opt.selected = true;
      sel.appendChild(opt);
    });
    if (!sel.value && cur) {
      const opt = document.createElement('option');
      opt.value = cur; opt.textContent = cur; opt.selected = true;
      sel.appendChild(opt);
    }
  }

  /* ── Delivery-role employees (for Daily Customers) ────────────── */
  async function loadDeliveryPersons(selId, filterSelId) {
    const sel  = document.getElementById(selId);
    const fsel = filterSelId ? document.getElementById(filterSelId) : null;
    if (!sel) return;
    const cur = sel.value;
    let persons = [];

    if (isSheetsConfigured()) {
      const res = await sheetsRequest({ action: 'getDeliveryPersons' });
      if (Array.isArray(res) && res.length > 0) persons = res;
    }

    if (!persons.length) {
      persons = loadStore('employee')
        .filter(e => !e.isDeleted &&
                     String(e.Status || '').toUpperCase() === 'ACTIVE' &&
                     String(e.Role   || '').toUpperCase() === 'DELIVERY')
        .map(e => ({ name: e.EmployeeName || e.Name || '' }));
    }

    function fillSel(el, addAll) {
      el.innerHTML = addAll ? '<option value="">All Persons</option>' : '<option value="">-- Select Delivery Person --</option>';
      persons.forEach(function (p) {
        const nm = (p.name || '').trim();
        if (!nm) return;
        const opt = document.createElement('option');
        opt.value = nm; opt.textContent = nm;
        if (nm === cur && !addAll) opt.selected = true;
        el.appendChild(opt);
      });
    }

    fillSel(sel, false);
    if (!sel.value && cur) {
      const opt = document.createElement('option');
      opt.value = cur; opt.textContent = cur; opt.selected = true;
      sel.appendChild(opt);
    }
    if (fsel) fillSel(fsel, true);
  }

  /* ── Products (Category <> MilkType) ─────────────────────────── */
  let _orderProductCache = [];

  async function loadOrderProducts() {
    if (isSheetsConfigured()) {
      const res = await sheetsRequest({ action: 'getOrderProducts' });
      if (Array.isArray(res) && res.length > 0) {
        _orderProductCache = res.filter(p =>
          String(p.category || '').toUpperCase() !== 'MILKTYPE'
        );
        return _orderProductCache;
      }
    }
    const all = loadStore('product');
    _orderProductCache = all
      .filter(p => !p.isDeleted &&
                   String(p.Status   || '').toUpperCase() === 'ACTIVE' &&
                   String(p.Category || '').toUpperCase() !== 'MILKTYPE')
      .map(p => ({ name: p.ProductName || '' }));
    return _orderProductCache;
  }

  /* ================================================================
     ██████╗ ██████╗ ██████╗ ███████╗██████╗ ███████╗
    ██╔═══██╗██╔══██╗██╔══██╗██╔════╝██╔══██╗██╔════╝
    ██║   ██║██████╔╝██║  ██║█████╗  ██████╔╝███████╗
    ██║   ██║██╔══██╗██║  ██║██╔══╝  ██╔══██╗╚════██║
    ╚██████╔╝██║  ██║██████╔╝███████╗██║  ██║███████║
     ╚═════╝ ╚═╝  ╚═╝╚═════╝ ╚══════╝╚═╝  ╚═╝╚══════╝
    SUB-MODULE 1 — ORDERS
  ================================================================ */
  const Orders = (function () {

    const SHEET_NAME = 'Orders';
    let _editId   = null;
    let _deleteId = null;

    /* ── localStorage ────────────────────────────────────────── */
    function loadStore2()     { return loadStore('orders'); }
    function saveStore2(data) { saveStore('orders', data); }

    /* ── Unit options HTML ───────────────────────────────────── */
    function unitOpts(val) {
      return UNITS.map(u => `<option value="${u}" ${u === val ? 'selected' : ''}>${u}</option>`).join('');
    }

    /* ── Product select options HTML ─────────────────────────── */
    function buildProductOpts(val) {
      if (!_orderProductCache.length) return '<option value="">⚠️ No products loaded</option>';
      return _orderProductCache.map(function (p) {
        const n = p.name || '';
        return `<option value="${esc(n)}" ${n === val ? 'selected' : ''}>${esc(n)}</option>`;
      }).join('');
    }

    /* ── Product row DOM ─────────────────────────────────────── */
    function addProductRow(name, qty, unit) {
      const list = document.getElementById('ord_productList');
      const div  = document.createElement('div');
      div.className = 'ord-product-row';

      // If cache is empty, trigger a reload and re-run after it resolves
      if (!_orderProductCache.length) {
        loadOrderProducts().then(function () { addProductRow(name, qty, unit); });
        return;
      }

      div.innerHTML = `
        <div class="ord-product-row-top">
          <div class="form-field" style="margin:0;flex:1;">
            <label class="form-label">Product <span class="req">*</span></label>
            <select class="form-input ord-prod-name">
              <option value="">-- Select Product --</option>
              ${buildProductOpts(name || '')}
            </select>
          </div>
          <button class="btn-remove-product-row" title="Remove product">✕</button>
        </div>
        <div class="ord-product-row-bottom">
          <div class="form-field" style="margin:0;">
            <label class="form-label">Quantity <span class="req">*</span></label>
            <input class="form-input ord-prod-qty" type="number" min="0.001" step="0.001"
                   placeholder="Qty" value="${esc(qty || '')}" />
          </div>
          <div class="form-field" style="margin:0;">
            <label class="form-label">Unit <span class="req">*</span></label>
            <select class="form-input ord-prod-unit">
              <option value="">-- Unit --</option>
              ${unitOpts(unit || '')}
            </select>
          </div>
        </div>
      `;
      div.querySelector('.btn-remove-product-row').addEventListener('click', () => div.remove());
      list.appendChild(div);
    }

    function collectProductRows() {
      const rows = document.querySelectorAll('#ord_productList .ord-product-row');
      const names = [], qtys = [], units = [];
      rows.forEach(function (row) {
        const name = row.querySelector('.ord-prod-name').value.trim();
        const qty  = parseFloat(row.querySelector('.ord-prod-qty').value) || 0;
        const unit = row.querySelector('.ord-prod-unit').value;
        if (name) { names.push(name); qtys.push(qty); units.push(unit); }
      });
      return { names, qtys, units };
    }

    function resetProductRows() {
      document.getElementById('ord_productList').innerHTML = '';
      addProductRow('', '', '');
    }

    function rebuildProductRows(names, qtys, units) {
      document.getElementById('ord_productList').innerHTML = '';
      if (!names || !names.length) { addProductRow('', '', ''); return; }
      names.forEach((n, i) => addProductRow(n, qtys[i], units[i]));
    }

    /* ── Balance auto-calc ───────────────────────────────────── */
    function recalcBalance() {
      const price   = parseFloat(document.getElementById('ord_priceAccepted').value) || 0;
      const advance = parseFloat(document.getElementById('ord_advancePaid').value)   || 0;
      const balance = price - advance;
      const display = document.getElementById('ord_balanceDisplay');
      display.textContent = '₹ ' + balance.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      display.classList.toggle('negative', balance < 0);
    }

    /* ── Collect form data ───────────────────────────────────── */
    function collectForm() {
      const { names, qtys, units } = collectProductRows();
      const price   = parseFloat(document.getElementById('ord_priceAccepted').value) || 0;
      const advance = parseFloat(document.getElementById('ord_advancePaid').value)   || 0;
      return {
        DateOfEntry:    nowStr(),
        OrderedDate:    document.getElementById('ord_orderedDate').value,
        DeliveryDate:   document.getElementById('ord_deliveryDate').value,
        CustomerName:   document.getElementById('ord_customerName').value.trim(),
        MobileNumber:   document.getElementById('ord_mobile').value.trim(),
        Address:        document.getElementById('ord_address').value.trim(),
        ProductNames:   names.join('|'),
        ProductQtys:    qtys.join('|'),
        ProductUnits:   units.join('|'),
        PriceAccepted:  price,
        AdvancePaid:    advance,
        BalancePayment: price - advance,
        DeliveryBy:     document.getElementById('ord_deliveryBy').value,
        DeliveryStatus: document.getElementById('ord_deliveryStatus').value,
        CancelOrder:    document.getElementById('ord_cancelOrder').value,
        ReturnQty:      document.getElementById('ord_returnQty').value.trim(),
        ReturnUnit:     document.getElementById('ord_returnUnit').value,
        ReturnRemarks:  document.getElementById('ord_returnRemarks').value.trim(),
        _names: names, _qtys: qtys, _units: units,
      };
    }

    /* ── Validate ────────────────────────────────────────────── */
    function validate(data) {
      if (!data.CustomerName) return 'Customer Name is required.';
      return null;
    }

    /* ── Validation msg ──────────────────────────────────────── */
    function showValidation(msg) {
      const el = document.getElementById('ord_validationMsg');
      el.textContent = '⚠️ ' + msg;
      el.classList.remove('hidden');
      setTimeout(() => el.classList.add('hidden'), 5000);
    }

    /* ── Clear form ──────────────────────────────────────────── */
    function clearForm() {
      document.getElementById('ord_orderedDate').value    = todayISO();
      document.getElementById('ord_deliveryDate').value   = '';
      document.getElementById('ord_customerName').value   = '';
      document.getElementById('ord_mobile').value         = '';
      document.getElementById('ord_address').value        = '';
      document.getElementById('ord_priceAccepted').value  = '';
      document.getElementById('ord_advancePaid').value    = '0';
      document.getElementById('ord_deliveryStatus').value = 'No';
      document.getElementById('ord_cancelOrder').value    = 'No';
      document.getElementById('ord_returnQty').value      = '';
      document.getElementById('ord_returnUnit').value     = '';
      document.getElementById('ord_returnRemarks').value  = '';
      document.getElementById('ord_balanceDisplay').textContent = '₹ --';
      document.getElementById('ord_balanceDisplay').classList.remove('negative');
      resetProductRows();
      _editId = null;
      document.getElementById('ord_editBadge').classList.remove('visible');
      document.getElementById('ord_validationMsg').classList.add('hidden');
    }

    /* ── Populate form for edit ──────────────────────────────── */
    function populateForm(rec) {
      document.getElementById('ord_orderedDate').value    = rec.OrderedDate   || '';
      document.getElementById('ord_deliveryDate').value   = rec.DeliveryDate  || '';
      document.getElementById('ord_customerName').value   = rec.CustomerName  || '';
      document.getElementById('ord_mobile').value         = rec.MobileNumber  || '';
      document.getElementById('ord_address').value        = rec.Address       || '';
      document.getElementById('ord_priceAccepted').value  = rec.PriceAccepted || '';
      document.getElementById('ord_advancePaid').value    = rec.AdvancePaid   || '0';
      document.getElementById('ord_deliveryStatus').value = rec.DeliveryStatus || 'No';
      document.getElementById('ord_cancelOrder').value    = rec.CancelOrder    || 'No';
      document.getElementById('ord_returnQty').value      = rec.ReturnQty     || '';
      document.getElementById('ord_returnUnit').value     = rec.ReturnUnit    || '';
      document.getElementById('ord_returnRemarks').value  = rec.ReturnRemarks || '';

      const names = (rec.ProductNames || '').split('|').filter(Boolean);
      const qtys  = (rec.ProductQtys  || '').split('|').map(Number);
      const units = (rec.ProductUnits || '').split('|');
      rebuildProductRows(names, qtys, units);

      const delBy = document.getElementById('ord_deliveryBy');
      if (rec.DeliveryBy) {
        let found = false;
        for (const opt of delBy.options) { if (opt.value === rec.DeliveryBy) { delBy.value = rec.DeliveryBy; found = true; break; } }
        if (!found) { const opt = document.createElement('option'); opt.value = rec.DeliveryBy; opt.textContent = rec.DeliveryBy; opt.selected = true; delBy.appendChild(opt); }
      }

      recalcBalance();
      document.getElementById('ord_editBadge').classList.add('visible');
      document.getElementById('ord_formBody').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    /* ── Build Sheets payload ────────────────────────────────── */
    function buildSheetPayload(rec) {
      return {
        OrderID:         rec._id,
        DateOfEntry:     rec.DateOfEntry,
        OrderedDate:     rec.OrderedDate,
        DeliveryDate:    rec.DeliveryDate,
        CustomerName:    rec.CustomerName,
        MobileNumber:    rec.MobileNumber,
        Address:         rec.Address,
        ProductNames:    rec.ProductNames,
        ProductQtys:     rec.ProductQtys,
        ProductUnits:    rec.ProductUnits,
        PriceAccepted:   rec.PriceAccepted,
        AdvancePaid:     rec.AdvancePaid,
        BalancePayment:  rec.BalancePayment,
        DeliveryBy:      rec.DeliveryBy,
        DeliveryStatus:  rec.DeliveryStatus,
        CancelOrder:     rec.CancelOrder     || 'No',
        ReturnQty:       rec.ReturnQty,
        ReturnUnit:      rec.ReturnUnit,
        ReturnRemarks:   rec.ReturnRemarks,
        CreatedBy:       rec.CreatedBy,
        CreatedDateTime: rec.CreatedDateTime,
        UpdatedBy:       rec.UpdatedBy       || '',
        UpdatedDateTime: rec.UpdatedDateTime || '',
        DeletedBy:       rec.DeletedBy       || '',
        DeletedDateTime: rec.DeletedDateTime || '',
        isDeleted:       rec.isDeleted       || false,
        UserId:          currentUser.id,
        UserName:        currentUser.name,
        Timestamp:       isoTimestamp(),
      };
    }

    /* ── Save order ──────────────────────────────────────────── */
    async function saveOrder() {
      const btn  = document.getElementById('ord_saveBtn');
      const data = collectForm();
      const err  = validate(data);
      if (err) { showValidation(err); return; }

      btn.disabled = true; btn.textContent = '⏳ Saving…';

      const store = loadStore2();
      let rec, action;

      if (_editId) {
        action = 'UPDATE';
        const idx = store.findIndex(r => r._id === _editId);
        if (idx < 0) { toast('Record not found.', 'error'); btn.disabled = false; btn.textContent = '💾 Save Order'; return; }
        Object.assign(store[idx], data);
        delete store[idx]._names; delete store[idx]._qtys; delete store[idx]._units;
        auditUpdate(store[idx]);
        rec = store[idx];
      } else {
        action = 'ADD';
        rec = Object.assign({ _id: genId('ORD') }, data, auditCreate());
        delete rec._names; delete rec._qtys; delete rec._units;
        store.push(rec);
      }

      saveStore2(store);
      renderTable();
      clearForm();
      toast(action === 'ADD' ? '✅ Order saved!' : '✅ Order updated!');

      btn.disabled = false; btn.textContent = '💾 Save Order';

      /* ── Async Sheets write (non-blocking) ── */
      if (isSheetsConfigured()) {
        const payload = buildSheetPayload(rec);
        const params = action === 'ADD'
          ? { action: 'addOrder',    data: JSON.stringify(payload) }
          : { action: 'updateOrder', id:   rec._id, data: JSON.stringify(payload) };
        const res = await sheetsRequest(params);
        if (!res || res.error) {
          toast('✅ Saved locally. ⚠️ Sheets write failed — check connection.', 'error');
        }
      }
    }

    /* ── Render table ────────────────────────────────────────── */
    function renderTable() {
      const tbody  = document.getElementById('ord_tbody');
      const badge  = document.getElementById('ord_countBadge');
      const search = (document.getElementById('ord_search').value       || '').toLowerCase();
      const fCust  = (document.getElementById('ord_fCustomer').value    || '').toLowerCase();
      const fMob   = (document.getElementById('ord_fMobile').value      || '').toLowerCase();
      const fDel   = document.getElementById('ord_fDeliveryDate').value;
      const fStat  = document.getElementById('ord_fStatus').value;
      const fOrd   = document.getElementById('ord_fOrderedDate').value;

      let rows = loadStore2().filter(r => !r.isDeleted);
      if (search) rows = rows.filter(r => Object.values(r).some(v => String(v).toLowerCase().includes(search)));
      if (fCust)  rows = rows.filter(r => String(r.CustomerName  || '').toLowerCase().includes(fCust));
      if (fMob)   rows = rows.filter(r => String(r.MobileNumber  || '').toLowerCase().includes(fMob));
      if (fDel)   rows = rows.filter(r => r.DeliveryDate === fDel);
      if (fStat)  rows = rows.filter(r => r.DeliveryStatus === fStat);
      if (fOrd)   rows = rows.filter(r => r.OrderedDate === fOrd);

      if (badge) badge.textContent = rows.length + (rows.length === 1 ? ' record' : ' records');

      if (!rows.length) {
        tbody.innerHTML = '<tr class="empty-row"><td colspan="14">No records found.</td></tr>';
        return;
      }

      tbody.innerHTML = rows.map(function (r, i) {
        const names  = (r.ProductNames || '').split('|').filter(Boolean);
        const chips  = names.map(n => `<span class="ord-product-chip">${esc(n)}</span>`).join('');
        const bal    = parseFloat(r.BalancePayment) || 0;
        const balCls = bal < 0 ? ' negative' : '';
        const statCls = r.DeliveryStatus === 'Yes' ? 'ord-status-yes' : 'ord-status-no';
        return `<tr>
          <td>${i + 1}</td>
          <td style="font-size:0.75rem;color:#888;">${esc(r._id)}</td>
          <td>${esc(r.OrderedDate   || '—')}</td>
          <td style="font-weight:800;">${esc(r.CustomerName || '—')}</td>
          <td>${esc(r.MobileNumber  || '—')}</td>
          <td style="max-width:180px;">${chips || '—'}</td>
          <td>₹${(r.PriceAccepted || 0).toLocaleString('en-IN')}</td>
          <td>₹${(r.AdvancePaid   || 0).toLocaleString('en-IN')}</td>
          <td class="ord-balance-cell${balCls}">₹${bal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
          <td>${esc(r.DeliveryDate || '—')}</td>
          <td>${esc(r.DeliveryBy   || '—')}</td>
          <td><span class="ord-status-badge ${statCls}">${r.DeliveryStatus === 'Yes' ? '✅ Yes' : '⏳ No'}</span></td>
          <td><span class="ord-status-badge ${r.CancelOrder === 'Yes' ? 'ord-cancel-yes' : 'ord-cancel-no'}">${r.CancelOrder === 'Yes' ? '🚫 Yes' : '— No'}</span></td>
          <td>
            <div class="action-btns">
              <button class="btn-view"   title="View"   onclick="OrdersModule.viewOrder('${r._id}')">👁️</button>
              <button class="btn-edit"   title="Edit"   onclick="OrdersModule.editOrder('${r._id}')">✏️</button>
              <button class="btn-delete" title="Delete" onclick="OrdersModule.deleteOrder('${r._id}')">🗑️</button>
            </div>
          </td>
        </tr>`;
      }).join('');
    }

    /* ── Reports ─────────────────────────────────────────────── */
    function showReport(type) {
      const modal    = document.getElementById('ord_reportModal');
      const titleEl  = document.getElementById('ord_reportTitle');
      const bodyEl   = document.getElementById('ord_reportBody');
      const allOrders = loadStore2().filter(r => !r.isDeleted);
      let title = '', rows = [];

      if (type === 'pending') {
        title = '📦 Pending Deliveries';
        rows  = allOrders.filter(r => r.DeliveryStatus !== 'Yes');
        bodyEl.innerHTML = buildOrderReportTable(rows,
          [{ label: 'Total Pending', val: rows.length },
           { label: 'Total Balance (₹)', val: '₹ ' + rows.reduce((s, r) => s + (parseFloat(r.BalancePayment) || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 }) }]);
      } else if (type === 'delivered') {
        title = '✅ Delivered Orders';
        rows  = allOrders.filter(r => r.DeliveryStatus === 'Yes');
        bodyEl.innerHTML = buildOrderReportTable(rows, [{ label: 'Total Delivered', val: rows.length }]);
      } else if (type === 'balance') {
        title = '💰 Outstanding Balance Payments';
        rows  = allOrders.filter(r => (parseFloat(r.BalancePayment) || 0) > 0);
        const total = rows.reduce((s, r) => s + (parseFloat(r.BalancePayment) || 0), 0);
        bodyEl.innerHTML = buildOrderReportTable(rows,
          [{ label: 'Outstanding Orders', val: rows.length },
           { label: 'Total Outstanding (₹)', val: '₹ ' + total.toLocaleString('en-IN', { minimumFractionDigits: 2 }) }]);
      } else if (type === 'returns') {
        title = '↩️ Returns Summary';
        rows  = allOrders.filter(r => r.ReturnQty && parseFloat(r.ReturnQty) > 0);
        bodyEl.innerHTML = buildReturnsReport(rows);
      }

      titleEl.textContent = title;
      modal.classList.remove('hidden');
    }

    function buildOrderReportTable(rows, summaryCards) {
      const summaryHtml = `<div class="ord-report-summary">${summaryCards.map(c =>
        `<div class="ord-summary-card"><div class="ord-summary-card-label">${esc(c.label)}</div><div class="ord-summary-card-val">${esc(String(c.val))}</div></div>`
      ).join('')}</div>`;

      if (!rows.length) return summaryHtml + '<p style="color:#888;text-align:center;padding:20px;">No records found.</p>';

      return summaryHtml + `<div style="overflow-x:auto;"><table class="ord-report-table">
        <thead><tr><th>#</th><th>Ordered Date</th><th>Customer</th><th>Mobile</th>
        <th>Products</th><th>Price (₹)</th><th>Advance (₹)</th>
        <th>Balance (₹)</th><th>Delivery Date</th><th>Status</th></tr></thead>
        <tbody>${rows.map(function (r, i) {
          const names = (r.ProductNames || '').split('|').filter(Boolean).join(', ');
          const bal   = parseFloat(r.BalancePayment) || 0;
          return `<tr>
            <td>${i + 1}</td><td>${esc(r.OrderedDate || '—')}</td>
            <td style="font-weight:800;">${esc(r.CustomerName || '—')}</td>
            <td>${esc(r.MobileNumber || '—')}</td><td>${esc(names || '—')}</td>
            <td>₹${(r.PriceAccepted || 0).toLocaleString('en-IN')}</td>
            <td>₹${(r.AdvancePaid   || 0).toLocaleString('en-IN')}</td>
            <td style="font-weight:900;color:${bal < 0 ? '#c62828' : '#00695c'};">₹${bal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
            <td>${esc(r.DeliveryDate || '—')}</td>
            <td>${r.DeliveryStatus === 'Yes' ? '✅ Yes' : '⏳ Pending'}</td>
          </tr>`;
        }).join('')}</tbody></table></div>`;
    }

    function buildReturnsReport(rows) {
      const totalQty = rows.reduce((s, r) => s + (parseFloat(r.ReturnQty) || 0), 0);
      const summaryHtml = `<div class="ord-report-summary">
        <div class="ord-summary-card"><div class="ord-summary-card-label">Total Returns</div><div class="ord-summary-card-val">${rows.length}</div></div>
        <div class="ord-summary-card"><div class="ord-summary-card-label">Total Qty Returned</div><div class="ord-summary-card-val">${totalQty}</div></div>
      </div>`;
      if (!rows.length) return summaryHtml + '<p style="color:#888;text-align:center;padding:20px;">No returns found.</p>';
      return summaryHtml + `<div style="overflow-x:auto;"><table class="ord-report-table">
        <thead><tr><th>#</th><th>Customer</th><th>Products</th><th>Return Qty</th><th>Unit</th><th>Return Remarks</th></tr></thead>
        <tbody>${rows.map(function (r, i) {
          const names = (r.ProductNames || '').split('|').filter(Boolean).join(', ');
          return `<tr><td>${i+1}</td><td style="font-weight:800;">${esc(r.CustomerName||'—')}</td>
            <td>${esc(names||'—')}</td><td>${esc(r.ReturnQty)}</td>
            <td>${esc(r.ReturnUnit||'—')}</td><td>${esc(r.ReturnRemarks||'—')}</td></tr>`;
        }).join('')}</tbody></table></div>`;
    }

    /* ── View modal ──────────────────────────────────────────── */
    function viewRecord(id) {
      const rec = loadStore2().find(r => r._id === id);
      if (!rec) return;
      const names    = (rec.ProductNames || '').split('|').filter(Boolean);
      const qtys     = (rec.ProductQtys  || '').split('|');
      const units    = (rec.ProductUnits || '').split('|');
      const prodList = names.map((n, i) => `${n} — ${qtys[i] || '?'} ${units[i] || ''}`).join('\n') || '—';
      const bal      = parseFloat(rec.BalancePayment) || 0;

      document.getElementById('ord_viewBody').innerHTML =
        vSection('📋 Order Information',
          vRow('Order ID',     rec._id)            +
          vRow('Date of Entry',rec.DateOfEntry)     +
          vRow('Ordered Date', rec.OrderedDate)     +
          vRow('Delivery Date',rec.DeliveryDate)) +
        vSection('🧑 Customer',
          vRow('Customer Name',rec.CustomerName)    +
          vRow('Mobile Number',rec.MobileNumber)    +
          vRow('Address',      rec.Address))        +
        vSection('📦 Products Ordered',
          `<div class="ord-view-row" style="grid-template-columns:1fr;">
            <pre style="font-size:0.88rem;font-weight:700;white-space:pre-wrap;margin:0;">${esc(prodList)}</pre>
          </div>`) +
        vSection('💰 Financials',
          vRow('Price Accepted (₹)', '₹ ' + (rec.PriceAccepted || 0).toLocaleString('en-IN')) +
          vRow('Advance Paid (₹)',   '₹ ' + (rec.AdvancePaid   || 0).toLocaleString('en-IN')) +
          vRow('Balance Payment (₹)','₹ ' + bal.toLocaleString('en-IN', { minimumFractionDigits: 2 }))) +
        vSection('🚚 Delivery',
          vRow('Delivery By',    rec.DeliveryBy) +
          vRow('Delivery Status',rec.DeliveryStatus === 'Yes' ? '✅ Delivered' : '⏳ Pending') +
          vRow('Cancel Order',   rec.CancelOrder === 'Yes' ? '🚫 Yes' : '— No')) +
        (rec.ReturnQty ? vSection('↩️ Returns',
          vRow('Returned Quantity', rec.ReturnQty + ' ' + (rec.ReturnUnit || '')) +
          vRow('Return Remarks',    rec.ReturnRemarks)) : '') +
        vSection('📋 Audit',
          vRow('Created By',      rec.CreatedBy)              +
          vRow('Created At',      rec.CreatedDateTime)        +
          vRow('Updated By',      rec.UpdatedBy       || '—') +
          vRow('Updated At',      rec.UpdatedDateTime || '—') +
          (rec.isDeleted ? vRow('Deleted By', rec.DeletedBy) + vRow('Deleted At', rec.DeletedDateTime) : ''));

      document.getElementById('ord_viewModal').classList.remove('hidden');
    }

    /* ── Init ────────────────────────────────────────────────── */
    function init() {
      document.getElementById('ord_orderedDate').value = todayISO();
      loadEmployeesForOrders('ord_deliveryBy');

      // Load products FIRST so _orderProductCache is ready before any dropdown is built
      loadOrderProducts().then(function () {
        resetProductRows();
        // Refresh all product selects (covers rows added before cache was ready)
        document.querySelectorAll('#ord_productList .ord-prod-name').forEach(function (sel) {
          const cur = sel.value;
          sel.innerHTML = '<option value="">-- Select Product --</option>' + buildProductOpts(cur);
        });
      });

      ['ord_priceAccepted', 'ord_advancePaid'].forEach(id =>
        document.getElementById(id).addEventListener('input', recalcBalance));

      document.getElementById('ord_addProductBtn').addEventListener('click', () => addProductRow('', '', ''));
      document.getElementById('ord_saveBtn').addEventListener('click', saveOrder);
      document.getElementById('ord_clearBtn').addEventListener('click', clearForm);

      ['ord_search', 'ord_fCustomer', 'ord_fMobile', 'ord_fDeliveryDate', 'ord_fStatus', 'ord_fOrderedDate'].forEach(function (id) {
        const el = document.getElementById(id);
        if (el) { el.addEventListener('input', renderTable); el.addEventListener('change', renderTable); }
      });

      document.getElementById('ord_clearFilter').addEventListener('click', function () {
        ['ord_fCustomer', 'ord_fMobile', 'ord_fDeliveryDate', 'ord_fStatus', 'ord_fOrderedDate'].forEach(id => {
          const el = document.getElementById(id); if (el) el.value = '';
        });
        renderTable();
      });

      ['ord_rptPending', 'ord_rptDelivered', 'ord_rptBalance', 'ord_rptReturns'].forEach(function (btnId) {
        const typeMap = { ord_rptPending: 'pending', ord_rptDelivered: 'delivered', ord_rptBalance: 'balance', ord_rptReturns: 'returns' };
        const btn = document.getElementById(btnId);
        if (btn) btn.addEventListener('click', () => showReport(typeMap[btnId]));
      });

      // View modal
      ['ord_viewClose', 'ord_viewCloseBtn'].forEach(id =>
        document.getElementById(id).addEventListener('click', () => document.getElementById('ord_viewModal').classList.add('hidden')));
      document.getElementById('ord_viewModal').addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.classList.add('hidden'); });

      // Delete modal
      document.getElementById('ord_deleteConfirmBtn').addEventListener('click', async function () {
        if (!_deleteId) return;
        const store = loadStore2();
        const idx   = store.findIndex(r => r._id === _deleteId);
        let deleted = null;
        if (idx >= 0) { auditDelete(store[idx]); saveStore2(store); deleted = store[idx]; }
        const id = _deleteId;
        _deleteId = null;
        document.getElementById('ord_deleteModal').classList.add('hidden');
        renderTable();
        toast('🗑️ Order deleted.');

        /* Async Sheets soft-delete */
        if (deleted && isSheetsConfigured()) {
          const res = await sheetsRequest({
            action:    'deleteOrder',
            id:        id,
            deletedBy: currentUser.name,
            timestamp: isoTimestamp(),
          });
          if (!res || res.error) toast('🗑️ Deleted locally. ⚠️ Sheets update failed.', 'error');
        }
      });
      document.getElementById('ord_deleteCancelBtn').addEventListener('click', () => {
        _deleteId = null; document.getElementById('ord_deleteModal').classList.add('hidden');
      });
      document.getElementById('ord_deleteModal').addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.classList.add('hidden'); });

      // Report modal
      ['ord_reportClose', 'ord_reportCloseBtn'].forEach(id =>
        document.getElementById(id).addEventListener('click', () => document.getElementById('ord_reportModal').classList.add('hidden')));
      document.getElementById('ord_reportModal').addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.classList.add('hidden'); });

      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          ['ord_viewModal', 'ord_deleteModal', 'ord_reportModal', 'dc_viewModal', 'dc_deleteModal'].forEach(id => {
            const el = document.getElementById(id); if (el) el.classList.add('hidden');
          });
        }
      });

      renderTable();
    }

    return {
      init, renderTable,
      viewRecord,
      editRecord: function (id) {
        const rec = loadStore2().find(r => r._id === id);
        if (!rec) return;
        _editId = id;
        populateForm(rec);
      },
      deleteRecord: function (id) {
        _deleteId = id;
        document.getElementById('ord_deleteModal').classList.remove('hidden');
      },
    };

  })();

  /* ================================================================
    ██████╗  █████╗ ██╗██╗  ██╗   ██╗
    ██╔══██╗██╔══██╗██║██║  ╚██╗ ██╔╝
    ██║  ██║███████║██║██║   ╚████╔╝
    ██║  ██║██╔══██║██║██║    ╚██╔╝
    ██████╔╝██║  ██║██║███████╗██║
    ╚═════╝ ╚═╝  ╚═╝╚═╝╚══════╝╚═╝
    SUB-MODULE 2 — DAILY CUSTOMERS
  ================================================================ */
  const DailyCustomers = (function () {

    const SHEET_NAME = 'DailyCustomers';
    let _editId   = null;
    let _deleteId = null;

    /* ── localStorage ────────────────────────────────────────── */
    function loadStore2()     { return loadStore('dailycustomers'); }
    function saveStore2(data) { saveStore('dailycustomers', data); }

    /* ── Load products into DC dropdown ─────────────────────── */
    async function loadDCProducts() {
      const sel  = document.getElementById('dc_product');
      const fsel = document.getElementById('dc_fProduct');
      const cur  = sel.value;
      let products = [];

      if (isSheetsConfigured()) {
        const res = await sheetsRequest({ action: 'getOrderProducts' });
        if (Array.isArray(res) && res.length > 0)
          products = res.filter(p => String(p.category || '').toUpperCase() !== 'MILKTYPE');
      }
      if (!products.length) {
        products = loadStore('product')
          .filter(p => !p.isDeleted &&
                       String(p.Status   || '').toUpperCase() === 'ACTIVE' &&
                       String(p.Category || '').toUpperCase() !== 'MILKTYPE')
          .map(p => ({ name: p.ProductName || '' }));
      }

      function fill(el, addAll) {
        el.innerHTML = addAll ? '<option value="">All Products</option>' : '<option value="">-- Select Product --</option>';
        products.forEach(function (p) {
          const nm = (p.name || '').trim();
          if (!nm) return;
          const opt = document.createElement('option');
          opt.value = nm; opt.textContent = nm;
          if (!addAll && nm === cur) opt.selected = true;
          el.appendChild(opt);
        });
      }
      fill(sel, false);
      if (fsel) fill(fsel, true);
    }

    /* ── Order value auto-calc ───────────────────────────────── */
    function recalcOrderValue() {
      const qty   = parseFloat(document.getElementById('dc_qty').value)          || 0;
      const price = parseFloat(document.getElementById('dc_productPrice').value) || 0;
      const disp  = document.getElementById('dc_orderValueDisplay');
      disp.textContent = '₹ ' + (qty * price).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    /* ── Collect form ────────────────────────────────────────── */
    function collectForm() {
      const qty   = parseFloat(document.getElementById('dc_qty').value)          || 0;
      const price = parseFloat(document.getElementById('dc_productPrice').value) || 0;
      return {
        DateOfEntry:     document.getElementById('dc_dateOfEntry').value,
        DeliveryTime:    document.getElementById('dc_deliveryTime').value,
        CustomerName:    document.getElementById('dc_customerName').value.trim(),
        DeliveryAddress: document.getElementById('dc_deliveryAddress').value.trim(),
        Product:         document.getElementById('dc_product').value,
        Quantity:        qty,
        Unit:            document.getElementById('dc_unit').value,
        ProductPrice:    price,
        OrderValue:      qty * price,
        DeliveryPerson:  document.getElementById('dc_deliveryPerson').value,
        QualityTest:     document.getElementById('dc_qualityTest').value,
      };
    }

    /* ── Validate ────────────────────────────────────────────── */
    function validate(data) {
      if (!data.CustomerName) return 'Customer Name is required.';
      return null;
    }

    /* ── Validation msg ──────────────────────────────────────── */
    function showValidation(msg) {
      const el = document.getElementById('dc_validationMsg');
      el.textContent = '⚠️ ' + msg;
      el.classList.remove('hidden');
      setTimeout(() => el.classList.add('hidden'), 5000);
    }

    /* ── Clear form ──────────────────────────────────────────── */
    function clearForm() {
      document.getElementById('dc_dateOfEntry').value     = todayISO();
      document.getElementById('dc_deliveryTime').value    = '';
      document.getElementById('dc_customerName').value    = '';
      document.getElementById('dc_deliveryAddress').value = '';
      document.getElementById('dc_product').value         = '';
      document.getElementById('dc_qty').value             = '';
      document.getElementById('dc_unit').value            = '';
      document.getElementById('dc_productPrice').value    = '';
      document.getElementById('dc_qualityTest').value     = '';
      document.getElementById('dc_orderValueDisplay').textContent = '₹ --';
      _editId = null;
      document.getElementById('dc_editBadge').classList.remove('visible');
      document.getElementById('dc_validationMsg').classList.add('hidden');
      // Reset delivery person
      const dp = document.getElementById('dc_deliveryPerson');
      if (dp) dp.value = '';
    }

    /* ── Populate form for edit ──────────────────────────────── */
    function populateForm(rec) {
      document.getElementById('dc_dateOfEntry').value     = rec.DateOfEntry     || '';
      document.getElementById('dc_deliveryTime').value    = rec.DeliveryTime    || '';
      document.getElementById('dc_customerName').value    = rec.CustomerName    || '';
      document.getElementById('dc_deliveryAddress').value = rec.DeliveryAddress || '';
      document.getElementById('dc_product').value         = rec.Product         || '';
      document.getElementById('dc_qty').value             = rec.Quantity        || '';
      document.getElementById('dc_unit').value            = rec.Unit            || '';
      document.getElementById('dc_productPrice').value    = rec.ProductPrice    || '';
      document.getElementById('dc_qualityTest').value     = rec.QualityTest     || '';

      const dp = document.getElementById('dc_deliveryPerson');
      if (dp && rec.DeliveryPerson) {
        let found = false;
        for (const opt of dp.options) { if (opt.value === rec.DeliveryPerson) { dp.value = rec.DeliveryPerson; found = true; break; } }
        if (!found) { const opt = document.createElement('option'); opt.value = rec.DeliveryPerson; opt.textContent = rec.DeliveryPerson; opt.selected = true; dp.appendChild(opt); }
      }

      recalcOrderValue();
      document.getElementById('dc_editBadge').classList.add('visible');
      document.getElementById('dc_formBody').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    /* ── Build Sheets payload ────────────────────────────────── */
    function buildSheetPayload(rec) {
      return {
        DCID:            rec._id,
        DateOfEntry:     rec.DateOfEntry,
        DeliveryTime:    rec.DeliveryTime,
        CustomerName:    rec.CustomerName,
        DeliveryAddress: rec.DeliveryAddress,
        Product:         rec.Product,
        Quantity:        rec.Quantity,
        Unit:            rec.Unit,
        ProductPrice:    rec.ProductPrice,
        OrderValue:      rec.OrderValue,
        DeliveryPerson:  rec.DeliveryPerson,
        QualityTest:     rec.QualityTest,
        CreatedBy:       rec.CreatedBy,
        CreatedDateTime: rec.CreatedDateTime,
        UpdatedBy:       rec.UpdatedBy       || '',
        UpdatedDateTime: rec.UpdatedDateTime || '',
        DeletedBy:       rec.DeletedBy       || '',
        DeletedDateTime: rec.DeletedDateTime || '',
        isDeleted:       rec.isDeleted       || false,
        UserId:          currentUser.id,
        UserName:        currentUser.name,
        Timestamp:       isoTimestamp(),
      };
    }

    /* ── Save record ─────────────────────────────────────────── */
    async function saveRecord() {
      const btn  = document.getElementById('dc_saveBtn');
      const data = collectForm();
      const err  = validate(data);
      if (err) { showValidation(err); return; }

      btn.disabled = true; btn.textContent = '⏳ Saving…';

      const store = loadStore2();
      let rec, action;

      if (_editId) {
        action = 'UPDATE';
        const idx = store.findIndex(r => r._id === _editId);
        if (idx < 0) { toast('Record not found.', 'error'); btn.disabled = false; btn.textContent = '💾 Save Record'; return; }
        Object.assign(store[idx], data);
        auditUpdate(store[idx]);
        rec = store[idx];
      } else {
        action = 'ADD';
        rec = Object.assign({ _id: genId('DC') }, data, auditCreate());
        store.push(rec);
      }

      saveStore2(store);
      renderTable();
      clearForm();
      toast(action === 'ADD' ? '✅ Record saved!' : '✅ Record updated!');
      btn.disabled = false; btn.textContent = '💾 Save Record';

      /* ── Async Sheets write (non-blocking) ── */
      if (isSheetsConfigured()) {
        const payload = buildSheetPayload(rec);
        const params = action === 'ADD'
          ? { action: 'addDailyCustomer',    data: JSON.stringify(payload) }
          : { action: 'updateDailyCustomer', id: rec._id, data: JSON.stringify(payload) };
        const res = await sheetsRequest(params);
        if (!res || res.error) {
          toast('✅ Saved locally. ⚠️ Sheets write failed — check connection.', 'error');
        }
      }
    }

    /* ── Render table ────────────────────────────────────────── */
    function renderTable() {
      const tbody  = document.getElementById('dc_tbody');
      const badge  = document.getElementById('dc_countBadge');
      const search = (document.getElementById('dc_search').value || '').toLowerCase();
      const fDate  = document.getElementById('dc_fDate').value;
      const fCust  = (document.getElementById('dc_fCustomer').value || '').toLowerCase();
      const fPers  = document.getElementById('dc_fDeliveryPerson').value;
      const fProd  = document.getElementById('dc_fProduct').value;

      let rows = loadStore2().filter(r => !r.isDeleted);
      if (search) rows = rows.filter(r => Object.values(r).some(v => String(v).toLowerCase().includes(search)));
      if (fDate)  rows = rows.filter(r => r.DateOfEntry === fDate);
      if (fCust)  rows = rows.filter(r => String(r.CustomerName || '').toLowerCase().includes(fCust));
      if (fPers)  rows = rows.filter(r => r.DeliveryPerson === fPers);
      if (fProd)  rows = rows.filter(r => r.Product === fProd);

      if (badge) badge.textContent = rows.length + (rows.length === 1 ? ' record' : ' records');

      if (!rows.length) {
        tbody.innerHTML = '<tr class="empty-row"><td colspan="11">No records found.</td></tr>';
        return;
      }

      tbody.innerHTML = rows.map(function (r, i) {
        const qBadge = buildQualityBadge(r.QualityTest);
        return `<tr>
          <td>${i + 1}</td>
          <td style="font-size:0.75rem;color:#888;">${esc(r._id)}</td>
          <td>${esc(r.DateOfEntry || '—')}</td>
          <td style="font-weight:800;">${esc(r.CustomerName || '—')}</td>
          <td>${esc(r.Product || '—')}</td>
          <td>${esc(r.Quantity || 0)} ${esc(r.Unit || '')}</td>
          <td>₹${(r.ProductPrice || 0).toLocaleString('en-IN')}</td>
          <td style="font-weight:900;color:#0d3e91;">₹${(r.OrderValue || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
          <td>${esc(r.DeliveryPerson || '—')}</td>
          <td>${qBadge}</td>
          <td><div class="action-btns">
            <button class="btn-view"   title="View"   onclick="OrdersModule.viewDC('${r._id}')">👁️</button>
            <button class="btn-edit"   title="Edit"   onclick="OrdersModule.editDC('${r._id}')">✏️</button>
            <button class="btn-delete" title="Delete" onclick="OrdersModule.deleteDC('${r._id}')">🗑️</button>
          </div></td>
        </tr>`;
      }).join('');
    }

    function buildQualityBadge(q) {
      const map = { 'Passed': 'dc-q-passed', 'Failed': 'dc-q-failed', 'Pending': 'dc-q-pending', 'Not Required': 'dc-q-na' };
      return q ? `<span class="dc-quality-badge ${map[q] || 'dc-q-na'}">${esc(q)}</span>` : '—';
    }

    /* ── Reports ─────────────────────────────────────────────── */
    function showReport(type) {
      const modal   = document.getElementById('ord_reportModal');
      const titleEl = document.getElementById('ord_reportTitle');
      const bodyEl  = document.getElementById('ord_reportBody');
      const allRecs = loadStore2().filter(r => !r.isDeleted);
      let title = '';

      if (type === 'daily') {
        title = '📅 Daily Delivery Report';
        const byDate = {};
        allRecs.forEach(r => { const d = r.DateOfEntry || 'Unknown'; (byDate[d] = byDate[d] || []).push(r); });
        bodyEl.innerHTML = `<div class="ord-report-summary">
          <div class="ord-summary-card"><div class="ord-summary-card-label">Total Records</div><div class="ord-summary-card-val">${allRecs.length}</div></div>
        </div>` + Object.keys(byDate).sort().reverse().map(function (d) {
          const recs = byDate[d], total = recs.reduce((s, r) => s + (r.OrderValue || 0), 0);
          return `<div style="margin-bottom:14px;">
            <div style="font-weight:900;color:#009688;margin-bottom:6px;">📅 ${esc(d)} — ${recs.length} deliveries — ₹${total.toLocaleString('en-IN',{minimumFractionDigits:2})}</div>
            <table class="ord-report-table"><thead><tr><th>Customer</th><th>Product</th><th>Qty</th><th>Price</th><th>Order Value</th><th>Delivery Person</th></tr></thead>
            <tbody>${recs.map(r => `<tr><td>${esc(r.CustomerName)}</td><td>${esc(r.Product)}</td><td>${esc(r.Quantity)} ${esc(r.Unit)}</td>
              <td>₹${r.ProductPrice}</td><td>₹${(r.OrderValue||0).toLocaleString('en-IN',{minimumFractionDigits:2})}</td><td>${esc(r.DeliveryPerson||'—')}</td></tr>`).join('')}
            </tbody></table></div>`;
        }).join('') || '<p style="color:#888;text-align:center;padding:20px;">No records.</p>';
      }
      else if (type === 'customer') {
        title = '🧑 Customer-wise Delivery Report';
        const byC = {};
        allRecs.forEach(r => { const c = r.CustomerName||'Unknown'; byC[c] = byC[c] || { count:0,total:0 }; byC[c].count++; byC[c].total += r.OrderValue||0; });
        const totalRev = allRecs.reduce((s,r) => s+(r.OrderValue||0), 0);
        bodyEl.innerHTML = `<div class="ord-report-summary">
          <div class="ord-summary-card"><div class="ord-summary-card-label">Customers</div><div class="ord-summary-card-val">${Object.keys(byC).length}</div></div>
          <div class="ord-summary-card"><div class="ord-summary-card-label">Total Revenue</div><div class="ord-summary-card-val">₹${totalRev.toLocaleString('en-IN',{minimumFractionDigits:2})}</div></div>
        </div><div style="overflow-x:auto;"><table class="ord-report-table"><thead><tr><th>#</th><th>Customer</th><th>Deliveries</th><th>Revenue (₹)</th></tr></thead>
        <tbody>${Object.entries(byC).sort((a,b)=>b[1].total-a[1].total).map(([c,d],i) =>
          `<tr><td>${i+1}</td><td style="font-weight:800;">${esc(c)}</td><td>${d.count}</td><td style="font-weight:900;color:#00695c;">₹${d.total.toLocaleString('en-IN',{minimumFractionDigits:2})}</td></tr>`
        ).join('')}</tbody></table></div>`;
      }
      else if (type === 'product') {
        title = '📦 Product-wise Delivery Report';
        const byP = {};
        allRecs.forEach(r => { const p=r.Product||'Unknown'; byP[p]=byP[p]||{count:0,totalQty:0,totalVal:0,unit:r.Unit}; byP[p].count++; byP[p].totalQty+=parseFloat(r.Quantity)||0; byP[p].totalVal+=parseFloat(r.OrderValue)||0; });
        bodyEl.innerHTML = `<div class="ord-report-summary">
          <div class="ord-summary-card"><div class="ord-summary-card-label">Products</div><div class="ord-summary-card-val">${Object.keys(byP).length}</div></div>
        </div><div style="overflow-x:auto;"><table class="ord-report-table"><thead><tr><th>#</th><th>Product</th><th>Deliveries</th><th>Total Qty</th><th>Revenue (₹)</th></tr></thead>
        <tbody>${Object.entries(byP).sort((a,b)=>b[1].totalVal-a[1].totalVal).map(([p,d],i) =>
          `<tr><td>${i+1}</td><td style="font-weight:800;">${esc(p)}</td><td>${d.count}</td><td>${d.totalQty.toLocaleString('en-IN')} ${esc(d.unit||'')}</td><td style="font-weight:900;color:#00695c;">₹${d.totalVal.toLocaleString('en-IN',{minimumFractionDigits:2})}</td></tr>`
        ).join('')}</tbody></table></div>`;
      }
      else if (type === 'revdaily') {
        title = '💰 Daily Revenue Report';
        const byDate = {};
        allRecs.forEach(r => { const d=r.DateOfEntry||'Unknown'; byDate[d]=(byDate[d]||0)+(r.OrderValue||0); });
        const totalRev = Object.values(byDate).reduce((s,v)=>s+v, 0);
        bodyEl.innerHTML = `<div class="ord-report-summary">
          <div class="ord-summary-card"><div class="ord-summary-card-label">Total Revenue</div><div class="ord-summary-card-val">₹${totalRev.toLocaleString('en-IN',{minimumFractionDigits:2})}</div></div>
        </div><div style="overflow-x:auto;"><table class="ord-report-table"><thead><tr><th>#</th><th>Date</th><th>Revenue (₹)</th></tr></thead>
        <tbody>${Object.entries(byDate).sort((a,b)=>b[0].localeCompare(a[0])).map(([d,v],i) =>
          `<tr><td>${i+1}</td><td>${esc(d)}</td><td style="font-weight:900;color:#00695c;">₹${v.toLocaleString('en-IN',{minimumFractionDigits:2})}</td></tr>`
        ).join('')}</tbody><tfoot><tr><td></td><td><strong>Total</strong></td><td><strong>₹${totalRev.toLocaleString('en-IN',{minimumFractionDigits:2})}</strong></td></tr></tfoot>
        </table></div>`;
      }
      else if (type === 'revmonthly') {
        title = '📆 Monthly Revenue Report';
        const byMonth = {};
        allRecs.forEach(r => { const m=(r.DateOfEntry||'').slice(0,7)||'Unknown'; byMonth[m]=(byMonth[m]||0)+(r.OrderValue||0); });
        const totalRev = Object.values(byMonth).reduce((s,v)=>s+v, 0);
        bodyEl.innerHTML = `<div class="ord-report-summary">
          <div class="ord-summary-card"><div class="ord-summary-card-label">Total Revenue</div><div class="ord-summary-card-val">₹${totalRev.toLocaleString('en-IN',{minimumFractionDigits:2})}</div></div>
        </div><div style="overflow-x:auto;"><table class="ord-report-table"><thead><tr><th>#</th><th>Month</th><th>Revenue (₹)</th></tr></thead>
        <tbody>${Object.entries(byMonth).sort((a,b)=>b[0].localeCompare(a[0])).map(([m,v],i) =>
          `<tr><td>${i+1}</td><td>${esc(m)}</td><td style="font-weight:900;color:#00695c;">₹${v.toLocaleString('en-IN',{minimumFractionDigits:2})}</td></tr>`
        ).join('')}</tbody><tfoot><tr><td></td><td><strong>Total</strong></td><td><strong>₹${totalRev.toLocaleString('en-IN',{minimumFractionDigits:2})}</strong></td></tr></tfoot>
        </table></div>`;
      }

      titleEl.textContent = title;
      modal.classList.remove('hidden');
    }

    /* ── View record modal ───────────────────────────────────── */
    function viewRecord(id) {
      const rec = loadStore2().find(r => r._id === id);
      if (!rec) return;
      document.getElementById('dc_viewBody').innerHTML =
        vSection('📋 Delivery Information',
          vRow('DC ID',        rec._id)           +
          vRow('Date of Entry',rec.DateOfEntry)    +
          vRow('Delivery Time',rec.DeliveryTime))  +
        vSection('🧑 Customer',
          vRow('Customer Name',    rec.CustomerName)    +
          vRow('Delivery Address', rec.DeliveryAddress)) +
        vSection('📦 Product & Quantity',
          vRow('Product Delivered', rec.Product)         +
          vRow('Quantity',         `${rec.Quantity} ${rec.Unit}`)) +
        vSection('💰 Pricing',
          vRow('Product Price (₹)', '₹ ' + (rec.ProductPrice || 0).toLocaleString('en-IN')) +
          vRow('Order Value (₹)',   '₹ ' + (rec.OrderValue   || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 }))) +
        vSection('🚚 Delivery Person & Quality',
          vRow('Delivery Person', rec.DeliveryPerson) +
          vRow('Quality Test',    rec.QualityTest))   +
        vSection('📋 Audit',
          vRow('Created By',  rec.CreatedBy)              +
          vRow('Created At',  rec.CreatedDateTime)        +
          vRow('Updated By',  rec.UpdatedBy       || '—') +
          vRow('Updated At',  rec.UpdatedDateTime || '—') +
          (rec.isDeleted ? vRow('Deleted By', rec.DeletedBy) + vRow('Deleted At', rec.DeletedDateTime) : ''));

      document.getElementById('dc_viewModal').classList.remove('hidden');
    }

    /* ── Init ────────────────────────────────────────────────── */
    function init() {
      document.getElementById('dc_dateOfEntry').value = todayISO();
      loadDCProducts();
      loadDeliveryPersons('dc_deliveryPerson', 'dc_fDeliveryPerson');

      ['dc_qty', 'dc_productPrice'].forEach(id =>
        document.getElementById(id).addEventListener('input', recalcOrderValue));

      document.getElementById('dc_saveBtn').addEventListener('click', saveRecord);
      document.getElementById('dc_clearBtn').addEventListener('click', clearForm);

      ['dc_search', 'dc_fDate', 'dc_fCustomer', 'dc_fDeliveryPerson', 'dc_fProduct'].forEach(function (id) {
        const el = document.getElementById(id);
        if (el) { el.addEventListener('input', renderTable); el.addEventListener('change', renderTable); }
      });

      document.getElementById('dc_clearFilter').addEventListener('click', function () {
        ['dc_fDate', 'dc_fCustomer', 'dc_fDeliveryPerson', 'dc_fProduct'].forEach(id => {
          const el = document.getElementById(id); if (el) el.value = '';
        });
        renderTable();
      });

      const dcReports = { dc_rptDaily:'daily', dc_rptCustomer:'customer', dc_rptProduct:'product', dc_rptRevDaily:'revdaily', dc_rptRevMonthly:'revmonthly' };
      Object.entries(dcReports).forEach(([btnId, type]) => {
        const btn = document.getElementById(btnId);
        if (btn) btn.addEventListener('click', () => showReport(type));
      });

      // View modal
      ['dc_viewClose', 'dc_viewCloseBtn'].forEach(id =>
        document.getElementById(id).addEventListener('click', () => document.getElementById('dc_viewModal').classList.add('hidden')));
      document.getElementById('dc_viewModal').addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.classList.add('hidden'); });

      // Delete modal
      document.getElementById('dc_deleteConfirmBtn').addEventListener('click', async function () {
        if (!_deleteId) return;
        const store = loadStore2();
        const idx   = store.findIndex(r => r._id === _deleteId);
        let deleted = null;
        if (idx >= 0) { auditDelete(store[idx]); saveStore2(store); deleted = store[idx]; }
        const id = _deleteId;
        _deleteId = null;
        document.getElementById('dc_deleteModal').classList.add('hidden');
        renderTable();
        toast('🗑️ Record deleted.');

        if (deleted && isSheetsConfigured()) {
          const res = await sheetsRequest({
            action:    'deleteDailyCustomer',
            id:        id,
            deletedBy: currentUser.name,
            timestamp: isoTimestamp(),
          });
          if (!res || res.error) toast('🗑️ Deleted locally. ⚠️ Sheets update failed.', 'error');
        }
      });
      document.getElementById('dc_deleteCancelBtn').addEventListener('click', () => {
        _deleteId = null; document.getElementById('dc_deleteModal').classList.add('hidden');
      });
      document.getElementById('dc_deleteModal').addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.classList.add('hidden'); });

      renderTable();
    }

    return {
      init, renderTable,
      viewRecord,
      editRecord: function (id) {
        const rec = loadStore2().find(r => r._id === id);
        if (!rec) return;
        _editId = id;
        // Switch to Daily Customers tab
        document.querySelectorAll('#ord_tabBar .tab-btn').forEach(b => b.classList.remove('active'));
        const dcTab = document.querySelector('#ord_tabBar [data-tab="dailycustomers"]');
        if (dcTab) dcTab.classList.add('active');
        document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
        document.getElementById('tab-dailycustomers').classList.add('active');
        populateForm(rec);
      },
      deleteRecord: function (id) {
        _deleteId = id;
        document.getElementById('dc_deleteModal').classList.remove('hidden');
      },
    };

  })();

  /* ================================================================
     PUBLIC API
  ================================================================ */
  function init(user) {
    currentUser = user;
    initModuleTabs();
    Orders.init();
    DailyCustomers.init();
  }

  return {
    init,
    viewOrder:   id => Orders.viewRecord(id),
    editOrder:   id => Orders.editRecord(id),
    deleteOrder: id => Orders.deleteRecord(id),
    viewDC:      id => DailyCustomers.viewRecord(id),
    editDC:      id => DailyCustomers.editRecord(id),
    deleteDC:    id => DailyCustomers.deleteRecord(id),
  };

})();