/**
 * ================================================================
 * GoldenDairyProducts — sales.js
 *
 * Sales Module.
 * Follows the exact same patterns as manufacturing.js:
 *   - localStorage for offline / instant UX
 *   - Google Sheets via Apps Script Web App for persistence
 *   - Same audit helpers, toast, and modal patterns
 *
 * SHEETS WEBAPP URL: same URL used by masters.js, manufacturing.js
 * SHEET NAME: Sales (created by setupSalesSheet() in Apps Script)
 * ================================================================
 */

window.SalesApp = (function () {

  /* ── Sheets config ─────────────────────────────────────────
     Same Web App URL used across all modules.
  ──────────────────────────────────────────────────────────── */
  const SHEETS_WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbwo_oV7cJ11EA9rgeyJ1lNTFPzlLpdct8G7ZKxwUJ6nH9xY-lQJSdpipfKgw-dmYg2yLw/exec';
  const SHEET_NAME        = 'Sales';

  /* ── Supported units ────────────────────────────────────── */
  const UNITS = ['Kg', 'Gram', 'Litre', 'Ml', 'Box', 'Pack', 'Piece','Nos'];

  /* ── Unit conversion map ────────────────────────────────── */
  /* Converts any unit to a canonical base unit for comparison.
     Kg  ↔ Gram  (base: Gram)
     Litre ↔ Ml  (base: Ml)
     Box / Pack / Piece → no conversion (use as-is)           */
  const UNIT_TO_BASE = {
    'Kg':    { base: 'Gram',  factor: 1000 },
    'Gram':  { base: 'Gram',  factor: 1    },
    'Litre': { base: 'Ml',    factor: 1000 },
    'Ml':    { base: 'Ml',    factor: 1    },
    'Box':   { base: 'Box',   factor: 1    },
    'Pack':  { base: 'Pack',  factor: 1    },
    'Piece': { base: 'Piece', factor: 1    },
    'Nos':   { base: 'Nos', factor: 1    },
  };

  /* ── State ──────────────────────────────────────────────── */
  let currentUser    = null;
  let _deleteId      = null;
  let _cachedProduct = null;   /* { name, masterQty, masterUnit, masterPrice } */

  /* ── localStorage helpers ────────────────────────────────── */
  function loadStore()     { return JSON.parse(localStorage.getItem('gmp_sales') || '[]'); }
  function saveStore(data) { localStorage.setItem('gmp_sales', JSON.stringify(data)); }

  /* ── Utilities ───────────────────────────────────────────── */
  function genId()  { return 'SL-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase(); }
  function nowStr() { return new Date().toLocaleString('en-IN'); }

  function todayISO() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  /* ── Audit helpers (identical to manufacturing.js) ───────── */
  function auditCreate() {
    return {
      CreatedBy: currentUser.name, CreatedAt: nowStr(),
      UpdatedBy: '',               UpdatedAt: '',
      isDeleted: false,
    };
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
      console.error('[SALES SHEETS]', e);
      return null;
    }
  }

  /* ================================================================
     UNIT CONVERSION UTILITY
     Centralised, reusable.

     convertToBase(quantity, unit)
       → quantity expressed in the base unit for that unit family.

     priceForQuantity(userQty, userUnit, masterQty, masterUnit, masterPrice)
       → calculated price for the entered quantity given master pricing.
  ================================================================ */

  /**
   * Convert a quantity to its canonical base unit amount.
   * @param {number} qty
   * @param {string} unit  — must be a key in UNIT_TO_BASE
   * @returns {{ baseQty: number, baseUnit: string }}
   */
  function convertToBase(qty, unit) {
    const map = UNIT_TO_BASE[unit];
    if (!map) return { baseQty: qty, baseUnit: unit };
    return { baseQty: qty * map.factor, baseUnit: map.base };
  }

  /**
   * Determine whether two units belong to the same conversion family.
   * e.g. 'Kg' and 'Gram' → true; 'Kg' and 'Litre' → false.
   */
  function sameFamily(unitA, unitB) {
    const a = UNIT_TO_BASE[unitA];
    const b = UNIT_TO_BASE[unitB];
    if (!a || !b) return false;
    return a.base === b.base;
  }

  /**
   * Calculate the price for the user's entered quantity.
   *
   * Formula:
   *   Calculated Price = (userQtyInBase / masterQtyInBase) × masterPrice
   *
   * For non-convertible units (Box, Pack, Piece) direct multiplication is used.
   *
   * @param {number} userQty
   * @param {string} userUnit
   * @param {number} masterQty
   * @param {string} masterUnit
   * @param {number} masterPrice
   * @returns {number|null}  null when units are incompatible
   */
  function priceForQuantity(userQty, userUnit, masterQty, masterUnit, masterPrice) {
    /* Normalise unit names for comparison (trim, case-insensitive matching
       done by the dropdown so this is a safeguard) */
    if (!userUnit || !masterUnit) return null;

    /* Same unit → direct proportion */
    if (userUnit === masterUnit) {
      return (userQty / masterQty) * masterPrice;
    }

    /* Different but convertible units */
    if (sameFamily(userUnit, masterUnit)) {
      const user   = convertToBase(userQty,   userUnit);
      const master = convertToBase(masterQty, masterUnit);
      return (user.baseQty / master.baseQty) * masterPrice;
    }

    /* Incompatible units */
    return null;
  }

  /* ================================================================
     DROPDOWN LOADERS
  ================================================================ */

  /* ── Load Products for Sales dropdown ──────────────────────
     Condition: Category === 'Product' (case-insensitive),
                Status  === 'Active',
                isDeleted !== true.
     Also fetches master price/qty/unit for auto-population.
  ──────────────────────────────────────────────────────────── */
  let _productMasterCache = [];   /* [{ name, qty, unit, price }] */

  async function loadProducts() {
    const sel = document.getElementById('sales_product');
    const cur = sel.value;

    /* Try Sheets first — dedicated action returns filtered list */
    if (isSheetsConfigured()) {
      const res = await sheetsRequest({ action: 'getSalesProducts' });
      if (Array.isArray(res) && res.length > 0) {
        _productMasterCache = res;   /* [{name, qty, unit, price}] */
        populateProductSelect(sel, res, cur);
        return;
      }
    }

    /* Fallback: Products from localStorage (masters module saves here) */
    const allProducts = JSON.parse(localStorage.getItem('gmp_product') || '[]');
    const filtered    = allProducts.filter(p =>
      !p.isDeleted &&
      p.Status === 'Active' &&
      typeof p.Category === 'string' &&
      p.Category.trim().toUpperCase() === 'PRODUCT'
    );

    _productMasterCache = filtered.map(p => ({
      name:  p.ProductName,
      qty:   parseFloat(p.Quantity) || 1,
      unit:  p.Unit || '',
      price: parseFloat(p.Price)    || 0,
    }));

    if (_productMasterCache.length > 0) {
      populateProductSelect(sel, _productMasterCache, cur);
    } else {
      sel.innerHTML =
        '<option value="">-- Select Product --</option>' +
        '<option value="" disabled>⚠️ Add active products with Category=Product in Masters</option>';
    }
  }

  function populateProductSelect(sel, products, preserve) {
    const names = products.map(p => (typeof p === 'string' ? p : p.name));
    sel.innerHTML =
      '<option value="">-- Select Product --</option>' +
      names.map(n => `<option value="${n}"${n === preserve ? ' selected' : ''}>${n}</option>`).join('');
  }

  /* ================================================================
     PRICE AUTO-POPULATION & SALE PRICE CALCULATION
  ================================================================ */

  function getMasterForProduct(name) {
    if (!name) return null;
    return _productMasterCache.find(p =>
      (typeof p === 'string' ? p : p.name) === name
    ) || null;
  }

  /** Called whenever product, qty, unit, or discount changes */
  function recalculate() {
    const productName = document.getElementById('sales_product').value;
    const qtyRaw      = document.getElementById('sales_qty').value;
    const unit        = document.getElementById('sales_unit').value;
    const discountRaw = document.getElementById('sales_discount').value;

    const masterPriceEl  = document.getElementById('sales_masterPrice');
    const masterHintEl   = document.getElementById('sales_masterPriceHint');
    const salePriceEl    = document.getElementById('sales_salePrice');
    const salePriceErrEl = document.getElementById('sales_salePriceErr');

    /* ── Master price population ── */
    const master = getMasterForProduct(productName);
    if (master && typeof master === 'object') {
      _cachedProduct = master;
      masterPriceEl.value = `₹${master.price} / ${master.qty} ${master.unit}`;
      masterHintEl.textContent = `Master: ${master.qty} ${master.unit} = ₹${master.price}`;
    } else {
      _cachedProduct = null;
      masterPriceEl.value      = '';
      masterHintEl.textContent = '';
    }

    /* ── Sale price calculation ── */
    salePriceErrEl.classList.remove('visible');
    salePriceEl.classList.remove('error');

    const qty      = parseFloat(qtyRaw);
    const discount = parseFloat(discountRaw) || 0;

    if (!_cachedProduct || isNaN(qty) || qty <= 0 || !unit) {
      salePriceEl.textContent = '₹ --';
      return;
    }

    const calcPrice = priceForQuantity(qty, unit, _cachedProduct.qty, _cachedProduct.unit, _cachedProduct.price);

    if (calcPrice === null) {
      salePriceEl.textContent = '₹ --';
      masterHintEl.textContent = `⚠️ Unit "${unit}" is not compatible with master unit "${_cachedProduct.unit}"`;
      return;
    }

    const finalPrice = calcPrice - discount;

    if (finalPrice < 0) {
      salePriceEl.textContent = '₹ --';
      salePriceEl.classList.add('error');
      salePriceErrEl.classList.add('visible');
      return;
    }

    salePriceEl.textContent = '₹ ' + finalPrice.toFixed(2);
  }

  /* ================================================================
     FORM CLEAR
  ================================================================ */
  function clearForm() {
    document.getElementById('sales_date').value        = todayISO();
    document.getElementById('sales_product').value     = '';
    document.getElementById('sales_qty').value         = '';
    document.getElementById('sales_unit').value        = '';
    document.getElementById('sales_discount').value    = '0';
    document.getElementById('sales_paymentMode').value = '';
    document.getElementById('sales_person').value      = '';

    document.getElementById('sales_masterPrice').value = '';
    document.getElementById('sales_masterPriceHint').textContent = '';
    document.getElementById('sales_salePrice').textContent       = '₹ --';
    document.getElementById('sales_salePrice').classList.remove('error');
    document.getElementById('sales_salePriceErr').classList.remove('visible');
    document.getElementById('sales_editBadge').classList.remove('visible');
    hideValidationMsg();

    _cachedProduct = null;
  }

  /* ================================================================
     VALIDATION
  ================================================================ */

  function showValidationMsg(msg) {
    const el = document.getElementById('sales_validationMsg');
    el.textContent = '⚠️ ' + msg;
    el.classList.remove('hidden');
  }
  function hideValidationMsg() {
    document.getElementById('sales_validationMsg').classList.add('hidden');
  }

  function validateForm() {
    const date     = document.getElementById('sales_date').value.trim();
    const product  = document.getElementById('sales_product').value.trim();
    const qtyRaw   = document.getElementById('sales_qty').value;
    const unit     = document.getElementById('sales_unit').value;
    const discount = parseFloat(document.getElementById('sales_discount').value) || 0;
    const payment  = document.getElementById('sales_paymentMode').value;
    const person   = document.getElementById('sales_person').value.trim();

    if (!date)    { showValidationMsg('Please select a Date.'); return false; }
    if (!product) { showValidationMsg('Please select a Product.'); return false; }

    const qty = parseFloat(qtyRaw);
    if (isNaN(qty) || qty <= 0) {
      showValidationMsg('Quantity must be greater than 0.');
      return false;
    }
    if (!unit) { showValidationMsg('Please select a Unit.'); return false; }

    if (isNaN(discount) || discount < 0) {
      showValidationMsg('Discount cannot be negative.');
      return false;
    }

    if (!payment) { showValidationMsg('Please select a Payment Mode.'); return false; }

    if (!person || person.length < 2) {
      showValidationMsg('Sales Person name must be at least 2 characters.');
      return false;
    }

    /* Check final sale price */
    const salePriceText = document.getElementById('sales_salePrice').textContent;
    if (salePriceText === '₹ --') {
      showValidationMsg('Cannot calculate Sale Price. Check product, quantity, and unit compatibility.');
      return false;
    }
    const finalPrice = parseFloat(salePriceText.replace('₹', '').trim());
    if (isNaN(finalPrice) || finalPrice < 0) {
      showValidationMsg('Final Sale Price cannot be negative. Reduce the discount.');
      return false;
    }

    hideValidationMsg();
    return true;
  }

  /* ================================================================
     SAVE RECORD
  ================================================================ */
  async function saveRecord() {
    if (!validateForm()) return;

    const saveBtn = document.getElementById('sales_saveBtn');
    saveBtn.disabled = true;
    saveBtn.textContent = '⏳ Saving…';

    const date     = document.getElementById('sales_date').value;
    const product  = document.getElementById('sales_product').value.trim();
    const qty      = parseFloat(document.getElementById('sales_qty').value);
    const unit     = document.getElementById('sales_unit').value;
    const discount = parseFloat(document.getElementById('sales_discount').value) || 0;
    const payment  = document.getElementById('sales_paymentMode').value;
    const person   = document.getElementById('sales_person').value.trim();

    const finalPrice = parseFloat(
      document.getElementById('sales_salePrice').textContent.replace('₹', '').trim()
    );

    const master    = _cachedProduct || {};
    const timestamp = nowStr();

    const record = {
      id:            genId(),
      Timestamp:     timestamp,
      Date:          date,
      ProductName:   product,
      EnteredQty:    qty,
      EnteredUnit:   unit,
      MasterQty:     master.qty   || '',
      MasterUnit:    master.unit  || '',
      MasterPrice:   master.price || '',
      Discount:      discount,
      FinalSalePrice: finalPrice,
      PaymentMode:   payment,
      SalesPerson:   person,
      ...auditCreate(),
      UserId:        currentUser.id,
      UserName:      currentUser.name,
    };

    /* Save to localStorage first (instant) */
    const store = loadStore();
    store.push(record);
    saveStore(store);
    renderTable();
    toast('✅ Sale record saved!', 'success');
    clearForm();

    /* Persist to Google Sheets asynchronously */
    if (isSheetsConfigured()) {
      const sheetRow = {
        Timestamp:        record.Timestamp,
        Date:             record.Date,
        ProductName:      record.ProductName,
        EnteredQuantity:  record.EnteredQty,
        EnteredUnit:      record.EnteredUnit,
        MasterQuantity:   record.MasterQty,
        MasterUnit:       record.MasterUnit,
        MasterPrice:      record.MasterPrice,
        Discount:         record.Discount,
        FinalSalePrice:   record.FinalSalePrice,
        PaymentMode:      record.PaymentMode,
        SalesPerson:      record.SalesPerson,
        CreatedBy:        record.CreatedBy,
        CreatedDateTime:  record.CreatedAt,
      };

      const res = await sheetsRequest({
        action: 'write',
        sheet:  SHEET_NAME,
        data:   sheetRow,
      });

      if (!res || res.status !== 'ok') {
        console.warn('[SALES] Sheets write may have failed; data is safe in localStorage.');
      }
    }

    saveBtn.disabled = false;
    saveBtn.textContent = '💾 Save Record';
  }

  /* ================================================================
     RENDER TABLE
  ================================================================ */
  function renderTable(searchTerm, fromDate, toDate) {
    /* Preserve current filter values when called without arguments */
    if (searchTerm === undefined) searchTerm = (document.getElementById('sales_search') || {}).value || '';
    if (fromDate   === undefined) fromDate   = (document.getElementById('sales_filterFrom') || {}).value || '';
    if (toDate     === undefined) toDate     = (document.getElementById('sales_filterTo')   || {}).value || '';

    let rows = loadStore().filter(r => !r.isDeleted);

    /* Search filter */
    const term = searchTerm.toLowerCase().trim();
    if (term) {
      rows = rows.filter(r =>
        (r.ProductName  || '').toLowerCase().includes(term) ||
        (r.SalesPerson  || '').toLowerCase().includes(term) ||
        (r.PaymentMode  || '').toLowerCase().includes(term) ||
        (r.id           || '').toLowerCase().includes(term)
      );
    }

    /* Date range filter */
    if (fromDate) {
      rows = rows.filter(r => r.Date >= fromDate);
    }
    if (toDate) {
      rows = rows.filter(r => r.Date <= toDate);
    }

    /* Sort: newest first */
    rows = rows.slice().reverse();

    const tbody = document.getElementById('sales_tbody');
    const badge = document.getElementById('sales_countBadge');
    badge.textContent = rows.length + ' record' + (rows.length !== 1 ? 's' : '');

    if (!rows.length) {
      tbody.innerHTML = '<tr class="empty-row"><td colspan="11">No records found.</td></tr>';
      return;
    }

    tbody.innerHTML = rows.map((r, i) => {
      const payClass = r.PaymentMode === 'Cash' ? 'pay-cash' : 'pay-upi';
      const payEmoji = r.PaymentMode === 'Cash' ? '💵' : '📱';
      return `
        <tr>
          <td>${i + 1}</td>
          <td><strong>${r.id}</strong></td>
          <td>${r.Date}</td>
          <td>${r.ProductName}</td>
          <td>${r.EnteredQty} ${r.EnteredUnit}</td>
          <td>₹${r.MasterPrice} / ${r.MasterQty} ${r.MasterUnit}</td>
          <td>₹${r.Discount}</td>
          <td class="sale-price-cell">₹${r.FinalSalePrice}</td>
          <td><span class="pay-badge ${payClass}">${payEmoji} ${r.PaymentMode}</span></td>
          <td>${r.SalesPerson}</td>
          <td>
            <button class="btn-action btn-view"   onclick="SalesApp.viewRecord('${r.id}')">👁️</button>
            <button class="btn-action btn-delete" onclick="SalesApp.confirmDelete('${r.id}')">🗑️</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  /* ================================================================
     VIEW RECORD MODAL
  ================================================================ */
  function viewRecord(id) {
    const rec = loadStore().find(r => r.id === id);
    if (!rec) return;

    function vRow(label, value) {
      return `<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #f0f0f0;">
        <span style="font-weight:800;color:#888;font-size:0.82rem;text-transform:uppercase;">${label}</span>
        <span style="font-weight:700;color:#1a1a1a;">${value || '—'}</span>
      </div>`;
    }

    document.getElementById('sales_viewBody').innerHTML =
      vRow('Sale ID',        rec.id) +
      vRow('Date',           rec.Date) +
      vRow('Product',        rec.ProductName) +
      vRow('Quantity',       rec.EnteredQty + ' ' + rec.EnteredUnit) +
      vRow('Master Price',   '₹' + rec.MasterPrice + ' / ' + rec.MasterQty + ' ' + rec.MasterUnit) +
      vRow('Discount',       '₹' + rec.Discount) +
      vRow('Final Sale Price', '₹' + rec.FinalSalePrice) +
      vRow('Payment Mode',   rec.PaymentMode) +
      vRow('Sales Person',   rec.SalesPerson) +
      vRow('Created By',     rec.CreatedBy) +
      vRow('Created At',     rec.CreatedAt);

    document.getElementById('sales_viewModal').classList.remove('hidden');
  }

  /* ================================================================
     DELETE RECORD
  ================================================================ */
  function confirmDelete(id) {
    _deleteId = id;
    document.getElementById('sales_deleteModal').classList.remove('hidden');
  }

  function executeDelete() {
    if (!_deleteId) return;
    const store  = loadStore();
    const idx    = store.findIndex(r => r.id === _deleteId);
    if (idx >= 0) {
      auditDelete(store[idx]);
      saveStore(store);
    }
    _deleteId = null;
    document.getElementById('sales_deleteModal').classList.add('hidden');
    renderTable();
    toast('🗑️ Record deleted.', 'success');
  }

  /* ================================================================
     INIT
  ================================================================ */
  function init(user) {
    currentUser = user;

    /* Set today's date as default */
    document.getElementById('sales_date').value = todayISO();

    /* Load products dropdown */
    loadProducts();

    /* Render existing records */
    renderTable();

    /* ── Event: Product change → populate master price ── */
    document.getElementById('sales_product').addEventListener('change', function () {
      recalculate();
    });

    /* ── Event: Quantity / Unit / Discount → recalculate ── */
    ['sales_qty', 'sales_unit', 'sales_discount'].forEach(function (id) {
      document.getElementById(id).addEventListener('input',  recalculate);
      document.getElementById(id).addEventListener('change', recalculate);
    });

    /* ── Event: Save ── */
    document.getElementById('sales_saveBtn').addEventListener('click', saveRecord);

    /* ── Event: Clear ── */
    document.getElementById('sales_clearBtn').addEventListener('click', clearForm);

    /* ── Event: Search ── */
    document.getElementById('sales_search').addEventListener('input', function () {
      renderTable(this.value);
    });

    /* ── Event: Date filters ── */
    document.getElementById('sales_filterFrom').addEventListener('change', function () {
      renderTable(undefined, this.value, document.getElementById('sales_filterTo').value);
    });
    document.getElementById('sales_filterTo').addEventListener('change', function () {
      renderTable(undefined, document.getElementById('sales_filterFrom').value, this.value);
    });
    document.getElementById('sales_clearFilter').addEventListener('click', function () {
      document.getElementById('sales_filterFrom').value = '';
      document.getElementById('sales_filterTo').value   = '';
      renderTable();
    });

    /* ── Event: View modal close ── */
    document.getElementById('sales_viewClose').addEventListener('click', function () {
      document.getElementById('sales_viewModal').classList.add('hidden');
    });
    document.getElementById('sales_viewCloseBtn').addEventListener('click', function () {
      document.getElementById('sales_viewModal').classList.add('hidden');
    });

    /* ── Event: Delete modal ── */
    document.getElementById('sales_deleteConfirmBtn').addEventListener('click', executeDelete);
    document.getElementById('sales_deleteCancelBtn').addEventListener('click', function () {
      _deleteId = null;
      document.getElementById('sales_deleteModal').classList.add('hidden');
    });

    /* ── Listen for product master changes from other tabs ── */
    window.addEventListener('storage', function (e) {
      if (e.key === 'gmp_product') loadProducts();
    });
  }

  /* ── Public API ─────────────────────────────────────────── */
  return {
    init:           init,
    viewRecord:     viewRecord,
    confirmDelete:  confirmDelete,
    refreshProducts: loadProducts,
  };

})();
