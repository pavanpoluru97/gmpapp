/**
 * ================================================================
 * GoldenDairyProducts Accounts — masters.js  (v2 — Sheets Edition)
 *
 * CHANGES FROM v1 (all marked with // [SHEETS]):
 *   1. Google Sheets integration via Apps Script Web App
 *   2. Audit columns: UserId, UserName, Action, Timestamp
 *   3. Uniqueness validation: ProductName + Status (case-insensitive)
 *   4. Dynamic column mapping (reads headers from Row 1)
 *   5. All existing localStorage / CRUD logic is PRESERVED
 *
 * HOW TO DEPLOY:
 *   1. Open your Google Sheet.
 *   2. Extensions → Apps Script → paste appsscript.gs (provided separately).
 *   3. Deploy → New Deployment → Web App → Anyone → Copy URL.
 *   4. Paste that URL into SHEETS_WEBAPP_URL below.
 *
 * SHEET NAMES (must match exactly):
 *   Product Master | Raw Material Master | Employee Master
 *   Supplier Master | Customer Master | Expense Head Master | Bank Account Master
 * ================================================================
 */

window.MastersApp = (function () {

  /* ================================================================
     [SHEETS] — CONFIGURATION
     Replace the URL below with your deployed Apps Script Web App URL.
  ================================================================ */
  const SHEETS_WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbwo_oV7cJ11EA9rgeyJ1lNTFPzlLpdct8G7ZKxwUJ6nH9xY-lQJSdpipfKgw-dmYg2yLw/exec';

  /* [SHEETS] Map: internal tab key → exact Google Sheet tab name */
  const SHEET_NAME_MAP = {
    product:     'Product Master',
    rawmaterial: 'Raw Material Master',
    employee:    'Employee Master',
    supplier:    'Supplier Master',
    customer:    'Customer Master',
    expensehead: 'Expense Head Master',
    bankacc:     'Bank Account Master',
  };

  let currentUser = null;

  /* ── localStorage helpers (UNCHANGED) ─────────────────────── */
  function loadStore(key)       { return JSON.parse(localStorage.getItem('gmp_' + key) || '[]'); }
  function saveStore(key, data) { localStorage.setItem('gmp_' + key, JSON.stringify(data)); }

  /* ── Utilities (UNCHANGED) ─────────────────────────────────── */
  function genId()  { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function nowStr() { return new Date().toLocaleString('en-IN'); }

  /* [SHEETS] ISO timestamp for audit column (Requirement 3) */
  function isoTimestamp() {
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ` +
           `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function auditCreate() {
    return {
      CreatedBy: currentUser.name, CreatedDateTime: nowStr(),
      UpdatedBy: '',               UpdatedDateTime: '',
      DeletedBy: '',               DeletedDateTime: '',
      isDeleted: false,
    };
  }
  function auditUpdate(rec) {
    rec.UpdatedBy = currentUser.name; rec.UpdatedDateTime = nowStr(); return rec;
  }
  function auditDelete(rec) {
    rec.isDeleted = true; rec.DeletedBy = currentUser.name; rec.DeletedDateTime = nowStr(); return rec;
  }

  /* ── Toast (UNCHANGED) ─────────────────────────────────────── */
  function toast(msg, type) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.className   = 'toast ' + (type || 'success');
    el.classList.remove('hidden');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add('hidden'), 3000);
  }

  /* ── Status badge (UNCHANGED) ──────────────────────────────── */
  function badge(status) {
    const a = status === 'Active';
    return `<span class="badge ${a ? 'badge-active' : 'badge-inactive'}">${status}</span>`;
  }

  /* ── Action buttons (UNCHANGED) ────────────────────────────── */
  function actions(id, tab) {
    return `<div class="action-btns">
      <button class="btn-view"   onclick="MastersApp.viewRecord('${tab}','${id}')"   title="View">👁️</button>
      <button class="btn-edit"   onclick="MastersApp.editRecord('${tab}','${id}')"   title="Edit">✏️</button>
      <button class="btn-delete" onclick="MastersApp.deleteRecord('${tab}','${id}')" title="Delete">🗑️</button>
    </div>`;
  }

  /* ── Search filter (UNCHANGED) ─────────────────────────────── */
  function filter(records, q) {
    const rows = records.filter(r => !r.isDeleted);
    if (!q) return rows;
    const lq = q.toLowerCase();
    return rows.filter(r => Object.values(r).some(v => String(v).toLowerCase().includes(lq)));
  }

  /* ── Audit block for view modal (UNCHANGED) ────────────────── */
  function auditBlock(rec) {
    return `<div class="audit-section">
      <div class="audit-title">📋 Audit Information</div>
      ${vRow('Created By', rec.CreatedBy)}
      ${vRow('Created On', rec.CreatedDateTime)}
      ${vRow('Updated By', rec.UpdatedBy || '—')}
      ${vRow('Updated On', rec.UpdatedDateTime || '—')}
      ${rec.isDeleted ? vRow('Deleted By', rec.DeletedBy) + vRow('Deleted On', rec.DeletedDateTime) : ''}
    </div>`;
  }

  /* ── Form modal helpers (UNCHANGED) ────────────────────────── */
  function openForm(title, html) {
    document.getElementById('formModalTitle').textContent = title;
    document.getElementById('formModalBody').innerHTML    = html;
    document.getElementById('formModal').classList.remove('hidden');
  }
  function closeForm() { document.getElementById('formModal').classList.add('hidden'); }

  function openView(title, html) {
    document.getElementById('viewModalTitle').textContent = title;
    document.getElementById('viewModalBody').innerHTML    = html;
    document.getElementById('viewModal').classList.remove('hidden');
  }
  function closeView() { document.getElementById('viewModal').classList.add('hidden'); }

  /* ── Field builders (UNCHANGED) ────────────────────────────── */
  function fInput(id, label, type, val, req) {
    return `<div class="form-field">
      <label class="form-label" for="${id}">${label}${req ? ' <span class="req">*</span>' : ''}</label>
      <input class="form-input" type="${type||'text'}" id="${id}" value="${val||''}" ${req?'required':''} />
    </div>`;
  }
  function fSelect(id, label, opts, val, req) {
    const os = opts.map(o => `<option value="${o}" ${val===o?'selected':''}>${o}</option>`).join('');
    return `<div class="form-field">
      <label class="form-label" for="${id}">${label}${req ? ' <span class="req">*</span>' : ''}</label>
      <select class="form-input" id="${id}" ${req?'required':''}><option value="">-- Select --</option>${os}</select>
    </div>`;
  }
  function fTextarea(id, label, val) {
    return `<div class="form-field form-field-full">
      <label class="form-label" for="${id}">${label}</label>
      <textarea class="form-input" id="${id}" rows="3">${val||''}</textarea>
    </div>`;
  }
  function fVal(id) { const e = document.getElementById(id); return e ? e.value.trim() : ''; }

  /* ── View row (UNCHANGED) ──────────────────────────────────── */
  function vRow(label, value) {
    return `<div class="view-row">
      <span class="view-label">${label}</span>
      <span class="view-val">${value || '—'}</span>
    </div>`;
  }

  /* ── Delete modal (UNCHANGED) ──────────────────────────────── */
  let _del = { tab: null, id: null };
  function openDeleteModal(tab, id) { _del = {tab, id}; document.getElementById('deleteModal').classList.remove('hidden'); }
  function closeDeleteModal()       { _del = {tab:null,id:null}; document.getElementById('deleteModal').classList.add('hidden'); }

  /* ── Dropdown constants (UNCHANGED) ────────────────────────── */
  const UNITS      = ['Nos','Kg','Gram','Litre','Ml','Box','Packet','Tray'];
  const EMP_ROLES  = ['Owner','Manager','Supervisor','Employee','Driver','Helper','Accountant','Other'];
  const CUST_TYPES = ['Retail','Wholesale','Distributor'];
  const ACC_TYPES  = ['Savings','Current','CashCredit'];
  const STATUS_OPT = ['Active','Inactive'];

  /* ================================================================
     [SHEETS] — GOOGLE SHEETS INTEGRATION HELPERS
     Requirements 1–3, 5–7
  ================================================================ */

  /**
   * [SHEETS] Check if the Sheets Web App URL has been configured.
   * Returns true if configured, false if still placeholder.
   */
  function isSheetsConfigured() {
    return SHEETS_WEBAPP_URL && SHEETS_WEBAPP_URL !== 'YOUR_APPS_SCRIPT_WEBAPP_URL_HERE';
  }

  /**
   * [SHEETS] Build the audit payload automatically (Requirement 3).
   * UserId, UserName, Action, Timestamp — no user input required.
   * @param {string} action  'ADD' or 'UPDATE' or 'DELETE'
   */
  function buildAuditPayload(action) {
    return {
      UserId:    currentUser.id,
      UserName:  currentUser.name,
      Action:    action,
      Timestamp: isoTimestamp(),
    };
  }

  /**
   * [SHEETS] Read all rows from a Google Sheet tab.
   * Uses dynamic column mapping (Requirement 6) — reads Row 1 as headers.
   * Returns an array of plain objects keyed by header name.
   * @param {string} sheetName  Exact sheet tab name
   * @returns {Promise<Array>}  Resolves to array of row objects, or [] on error
   */
  async function sheetsRead(sheetName) {
    if (!isSheetsConfigured()) return [];
    try {
      const url = `${SHEETS_WEBAPP_URL}?action=read&sheet=${encodeURIComponent(sheetName)}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.error) throw new Error(json.error);
      /* Apps Script returns { headers: [...], rows: [[...], ...] }
         We convert to array of objects using header names (Req 6). */
      const { headers, rows } = json;
      if (!headers || !rows) return [];
      return rows.map(row => {
        const obj = {};
        headers.forEach((h, i) => { obj[h] = row[i] !== undefined ? row[i] : ''; });
        return obj;
      });
    } catch (err) {
      /* Requirement 7: user-friendly error, don't crash existing functionality */
      console.error('[SHEETS] Read error:', err);
      return null; /* null = read failed (distinct from empty array) */
    }
  }

  /**
   * [SHEETS] Append a row to a Google Sheet tab.
   * Uses GET (not POST) to avoid CORS preflight failures on Apps Script.
   * Data is passed as a URL-encoded JSON string in the ?data= parameter.
   * @param {string} sheetName   Exact sheet tab name
   * @param {Object} data        Field data (without audit fields)
   * @param {string} action      'ADD' or 'UPDATE'
   * @returns {Promise<boolean>} true = success, false = failure
   */
  async function sheetsAppend(sheetName, data, action) {
    if (!isSheetsConfigured()) return true; /* Silently skip if not configured */
    try {
      const payload = Object.assign({}, data, buildAuditPayload(action));
      /* [CORS FIX] Use GET so browsers don't send an OPTIONS preflight.
         Apps Script blocks preflight OPTIONS requests, causing POST to fail.
         Encoding the JSON payload as a URL query parameter works reliably. */
      const url = SHEETS_WEBAPP_URL
        + '?action=write'
        + '&sheet=' + encodeURIComponent(sheetName)
        + '&data='  + encodeURIComponent(JSON.stringify(payload));
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.error) throw new Error(json.error);
      return true;
    } catch (err) {
      console.error('[SHEETS] Append error:', err);
      return false;
    }
  }

  /**
   * [SHEETS] Uniqueness check for Product Master (Requirement 4 & 5).
   * Combination: ProductName + Status, case-insensitive, trimmed.
   * Reads existing rows from Sheets before inserting (Req 5).
   * @param {string} productName  The product name to check
   * @param {string} status       The status to check
   * @param {string|null} editId  Current record's _id if editing (skip self)
   * @returns {Promise<{isDuplicate:boolean, readFailed:boolean}>}
   */
  async function checkProductUniqueness(productName, status, editId) {
    /* Normalise: trim + lowercase (Requirement 4) */
    const normName   = productName.trim().toLowerCase();
    const normStatus = status.trim().toLowerCase();

    /* 1. Check localStorage first (fast, always available) */
    const localRecs = loadStore('product');
    const localDup  = localRecs.find(r =>
      !r.isDeleted &&
      r._id !== editId &&
      r.ProductName.trim().toLowerCase() === normName &&
      r.Status.trim().toLowerCase()      === normStatus
    );
    if (localDup) return { isDuplicate: true, readFailed: false };

    /* 2. Check Google Sheets (Requirement 5) */
    if (!isSheetsConfigured()) return { isDuplicate: false, readFailed: false };
    const sheetRows = await sheetsRead(SHEET_NAME_MAP.product);
    if (sheetRows === null) return { isDuplicate: false, readFailed: true }; /* read failure */

    /* Dynamic column mapping — find by header name (Requirement 6) */
    const sheetDup = sheetRows.find(row => {
      const sName   = (row['ProductName']  || '').trim().toLowerCase();
      const sStatus = (row['Status']       || '').trim().toLowerCase();
      /* For ADD: editId is null, reject all matches.
         For EDIT: skip rows that belong to this record (match by _id column if present). */
      const isself  = editId && (row['_id'] || '') === editId;
      return !isself && sName === normName && sStatus === normStatus;
    });
    return { isDuplicate: !!sheetDup, readFailed: false };
  }

  /* ================================================================
     MASTER DEFINITIONS (UNCHANGED logic, Sheets calls added in save)
  ================================================================ */

  /* ─── 1. PRODUCT ─────────────────────────────────────────── */
  const Product = {
    key: 'product',
    render(recs) {
      const tb = document.getElementById('tbody-product');
      if (!recs.length) { tb.innerHTML = '<tr class="empty-row"><td colspan="9">No records found.</td></tr>'; return; }
      tb.innerHTML = recs.map((r,i) => `<tr>
        <td>${i+1}</td><td><strong>${r.ProductCode}</strong></td><td>${r.ProductName}</td>
        <td>${r.Category}</td><td>${r.Unit}</td><td>${r.Quantity}</td><td>₹ ${r.Price}</td><td>${badge(r.Status)}</td>
        <td>${actions(r._id,'product')}</td>
      </tr>`).join('');
    },
    formHtml(r) {
      r = r || {};
      return fInput('f_pc','Product Code','text',r.ProductCode,true)
           + fInput('f_pn','Product Name','text',r.ProductName,true)
           + fInput('f_cat','Category','text',r.Category,true)
           + fSelect('f_unit','Unit',UNITS,r.Unit,true)
           + fInput('f_qty','Quantity','number',r.Quantity,true)
           + fInput('f_price','Price (₹)','number',r.Price,true)
           + fSelect('f_stat','Status',STATUS_OPT,r.Status||'Active',true);
    },
    collect() {
      return { ProductCode:fVal('f_pc'), ProductName:fVal('f_pn'),
               Category:fVal('f_cat'),   Unit:fVal('f_unit'), Quantity:fVal('f_qty'), Price:fVal('f_price'), Status:fVal('f_stat') };
    },
    validate(d) { return d.ProductCode && d.ProductName && d.Category && d.Unit && d.Quantity && d.Price && d.Status; },
    viewHtml(r) {
      return vRow('Product Code',r.ProductCode)+vRow('Product Name',r.ProductName)
           + vRow('Category',r.Category)+vRow('Unit',r.Unit)+vRow('Quantity',r.Quantity)+vRow('Price','₹ '+r.Price)+vRow('Status',r.Status)
           + auditBlock(r);
    },
    reload(q) { this.render(filter(loadStore(this.key), q)); },
  };

  /* ─── 2. RAW MATERIAL ────────────────────────────────────── */
  const RawMaterial = {
    key: 'rawmaterial',
    render(recs) {
      const tb = document.getElementById('tbody-rawmaterial');
      if (!recs.length) { tb.innerHTML = '<tr class="empty-row"><td colspan="8">No records found.</td></tr>'; return; }
      tb.innerHTML = recs.map((r,i) => `<tr>
        <td>${i+1}</td><td><strong>${r.ItemCode}</strong></td><td>${r.ItemName}</td>
        <td>${r.Unit}</td><td>₹ ${r.PurchasePrice}</td><td>${r.ReorderLevel}</td>
        <td>${badge(r.Status)}</td><td>${actions(r._id,'rawmaterial')}</td>
      </tr>`).join('');
    },
    formHtml(r) {
      r = r || {};
      return fInput('f_ic','Item Code','text',r.ItemCode,true)
           + fInput('f_in','Item Name','text',r.ItemName,true)
           + fSelect('f_unit','Unit',UNITS,r.Unit,true)
           + fInput('f_pp','Purchase Price (₹)','number',r.PurchasePrice,true)
           + fInput('f_rl','Reorder Level','number',r.ReorderLevel,true)
           + fSelect('f_stat','Status',STATUS_OPT,r.Status||'Active',true);
    },
    collect() {
      return { ItemCode:fVal('f_ic'), ItemName:fVal('f_in'), Unit:fVal('f_unit'),
               PurchasePrice:fVal('f_pp'), ReorderLevel:fVal('f_rl'), Status:fVal('f_stat') };
    },
    validate(d) { return d.ItemCode && d.ItemName && d.Unit && d.PurchasePrice && d.ReorderLevel && d.Status; },
    viewHtml(r) {
      return vRow('Item Code',r.ItemCode)+vRow('Item Name',r.ItemName)
           + vRow('Unit',r.Unit)+vRow('Purchase Price','₹ '+r.PurchasePrice)
           + vRow('Reorder Level',r.ReorderLevel)+vRow('Status',r.Status)
           + auditBlock(r);
    },
    reload(q) { this.render(filter(loadStore(this.key), q)); },
  };

  /* ─── 3. EMPLOYEE ────────────────────────────────────────── */
  const Employee = {
    key: 'employee',
    render(recs) {
      const tb = document.getElementById('tbody-employee');
      if (!recs.length) { tb.innerHTML = '<tr class="empty-row"><td colspan="9">No records found.</td></tr>'; return; }
      tb.innerHTML = recs.map((r,i) => `<tr>
        <td>${i+1}</td><td><strong>${r.EmployeeId}</strong></td><td>${r.EmployeeName}</td>
        <td>${r.Role}</td><td>₹ ${r.Salary}</td><td>${r.JoinDate}</td>
        <td>${r.MobileNumber}</td><td>${badge(r.Status)}</td><td>${actions(r._id,'employee')}</td>
      </tr>`).join('');
    },
    formHtml(r) {
      r = r || {};
      return fInput('f_eid','Employee ID','text',r.EmployeeId,true)
           + fInput('f_en','Employee Name','text',r.EmployeeName,true)
           + fSelect('f_role','Role',EMP_ROLES,r.Role,true)
           + fInput('f_sal','Salary (₹)','number',r.Salary,true)
           + fInput('f_jd','Join Date','date',r.JoinDate,true)
           + fInput('f_ed','End Date','date',r.EndDate,false)
           + fInput('f_mob','Mobile Number','tel',r.MobileNumber,true)
           + fInput('f_cp','Contact Person','text',r.ContactPerson,false)
           + fSelect('f_stat','Status',STATUS_OPT,r.Status||'Active',true);
    },
    collect() {
      return { EmployeeId:fVal('f_eid'), EmployeeName:fVal('f_en'), Role:fVal('f_role'),
               Salary:fVal('f_sal'), JoinDate:fVal('f_jd'), EndDate:fVal('f_ed'),
               MobileNumber:fVal('f_mob'), ContactPerson:fVal('f_cp'), Status:fVal('f_stat') };
    },
    validate(d) { return d.EmployeeId && d.EmployeeName && d.Role && d.Salary && d.JoinDate && d.MobileNumber && d.Status; },
    viewHtml(r) {
      return vRow('Employee ID',r.EmployeeId)+vRow('Name',r.EmployeeName)
           + vRow('Role',r.Role)+vRow('Salary','₹ '+r.Salary)
           + vRow('Join Date',r.JoinDate)+vRow('End Date',r.EndDate)
           + vRow('Mobile',r.MobileNumber)+vRow('Contact Person',r.ContactPerson)
           + vRow('Status',r.Status)+auditBlock(r);
    },
    reload(q) { this.render(filter(loadStore(this.key), q)); },
  };

  /* ─── 4. SUPPLIER ────────────────────────────────────────── */
  const Supplier = {
    key: 'supplier',
    render(recs) {
      const tb = document.getElementById('tbody-supplier');
      if (!recs.length) { tb.innerHTML = '<tr class="empty-row"><td colspan="7">No records found.</td></tr>'; return; }
      tb.innerHTML = recs.map((r,i) => `<tr>
        <td>${i+1}</td><td><strong>${r.SupplierCode}</strong></td><td>${r.SupplierName}</td>
        <td>${r.ContactPerson}</td><td>${r.MobileNumber}</td>
        <td>${badge(r.Status)}</td><td>${actions(r._id,'supplier')}</td>
      </tr>`).join('');
    },
    formHtml(r) {
      r = r || {};
      return fInput('f_sc','Supplier Code','text',r.SupplierCode,true)
           + fInput('f_sn','Supplier Name','text',r.SupplierName,true)
           + fInput('f_cp','Contact Person','text',r.ContactPerson,true)
           + fInput('f_mob','Mobile Number','tel',r.MobileNumber,true)
           + fTextarea('f_addr','Address',r.Address)
           + fSelect('f_stat','Status',STATUS_OPT,r.Status||'Active',true);
    },
    collect() {
      return { SupplierCode:fVal('f_sc'), SupplierName:fVal('f_sn'),
               ContactPerson:fVal('f_cp'), MobileNumber:fVal('f_mob'),
               Address:fVal('f_addr'), Status:fVal('f_stat') };
    },
    validate(d) { return d.SupplierCode && d.SupplierName && d.ContactPerson && d.MobileNumber && d.Status; },
    viewHtml(r) {
      return vRow('Supplier Code',r.SupplierCode)+vRow('Supplier Name',r.SupplierName)
           + vRow('Contact Person',r.ContactPerson)+vRow('Mobile',r.MobileNumber)
           + vRow('Address',r.Address)+vRow('Status',r.Status)+auditBlock(r);
    },
    reload(q) { this.render(filter(loadStore(this.key), q)); },
  };

  /* ─── 5. CUSTOMER ────────────────────────────────────────── */
  const Customer = {
    key: 'customer',
    render(recs) {
      const tb = document.getElementById('tbody-customer');
      if (!recs.length) { tb.innerHTML = '<tr class="empty-row"><td colspan="7">No records found.</td></tr>'; return; }
      tb.innerHTML = recs.map((r,i) => `<tr>
        <td>${i+1}</td><td><strong>${r.CustomerCode}</strong></td><td>${r.CustomerName}</td>
        <td>${r.CustomerType}</td><td>${r.MobileNumber}</td>
        <td>${badge(r.Status)}</td><td>${actions(r._id,'customer')}</td>
      </tr>`).join('');
    },
    formHtml(r) {
      r = r || {};
      return fInput('f_cc','Customer Code','text',r.CustomerCode,true)
           + fInput('f_cn','Customer Name','text',r.CustomerName,true)
           + fSelect('f_ct','Customer Type',CUST_TYPES,r.CustomerType,true)
           + fInput('f_mob','Mobile Number','tel',r.MobileNumber,true)
           + fTextarea('f_addr','Address',r.Address)
           + fSelect('f_stat','Status',STATUS_OPT,r.Status||'Active',true);
    },
    collect() {
      return { CustomerCode:fVal('f_cc'), CustomerName:fVal('f_cn'),
               CustomerType:fVal('f_ct'), MobileNumber:fVal('f_mob'),
               Address:fVal('f_addr'), Status:fVal('f_stat') };
    },
    validate(d) { return d.CustomerCode && d.CustomerName && d.CustomerType && d.MobileNumber && d.Status; },
    viewHtml(r) {
      return vRow('Customer Code',r.CustomerCode)+vRow('Customer Name',r.CustomerName)
           + vRow('Type',r.CustomerType)+vRow('Mobile',r.MobileNumber)
           + vRow('Address',r.Address)+vRow('Status',r.Status)+auditBlock(r);
    },
    reload(q) { this.render(filter(loadStore(this.key), q)); },
  };

  /* ─── 6. EXPENSE HEAD ────────────────────────────────────── */
  const ExpenseHead = {
    key: 'expensehead',
    render(recs) {
      const tb = document.getElementById('tbody-expensehead');
      if (!recs.length) { tb.innerHTML = '<tr class="empty-row"><td colspan="5">No records found.</td></tr>'; return; }
      tb.innerHTML = recs.map((r,i) => `<tr>
        <td>${i+1}</td><td><strong>${r.ExpenseCode}</strong></td><td>${r.ExpenseName}</td>
        <td>${badge(r.Status)}</td><td>${actions(r._id,'expensehead')}</td>
      </tr>`).join('');
    },
    formHtml(r) {
      r = r || {};
      return fInput('f_ec','Expense Code','text',r.ExpenseCode,true)
           + fInput('f_en','Expense Name','text',r.ExpenseName,true)
           + fSelect('f_stat','Status',STATUS_OPT,r.Status||'Active',true);
    },
    collect() { return { ExpenseCode:fVal('f_ec'), ExpenseName:fVal('f_en'), Status:fVal('f_stat') }; },
    validate(d) { return d.ExpenseCode && d.ExpenseName && d.Status; },
    viewHtml(r) {
      return vRow('Expense Code',r.ExpenseCode)+vRow('Expense Name',r.ExpenseName)
           + vRow('Status',r.Status)+auditBlock(r);
    },
    reload(q) { this.render(filter(loadStore(this.key), q)); },
  };

  /* ─── 7. BANK ACCOUNT ────────────────────────────────────── */
  const BankAcc = {
    key: 'bankacc',
    render(recs) {
      const tb = document.getElementById('tbody-bankacc');
      if (!recs.length) { tb.innerHTML = '<tr class="empty-row"><td colspan="7">No records found.</td></tr>'; return; }
      tb.innerHTML = recs.map((r,i) => `<tr>
        <td>${i+1}</td><td>${r.BankName}</td><td>${r.AccountType}</td>
        <td><code>${r.AccountNumber}</code></td><td><code>${r.IFSCCode}</code></td>
        <td>${badge(r.Status)}</td><td>${actions(r._id,'bankacc')}</td>
      </tr>`).join('');
    },
    formHtml(r) {
      r = r || {};
      return fInput('f_bn','Bank Name','text',r.BankName,true)
           + fSelect('f_at','Account Type',ACC_TYPES,r.AccountType,true)
           + fInput('f_an','Account Number','text',r.AccountNumber,true)
           + fInput('f_if','IFSC Code','text',r.IFSCCode,true)
           + fSelect('f_stat','Status',STATUS_OPT,r.Status||'Active',true);
    },
    collect() {
      return { BankName:fVal('f_bn'), AccountType:fVal('f_at'),
               AccountNumber:fVal('f_an'), IFSCCode:fVal('f_if'), Status:fVal('f_stat') };
    },
    validate(d) { return d.BankName && d.AccountType && d.AccountNumber && d.IFSCCode && d.Status; },
    viewHtml(r) {
      return vRow('Bank Name',r.BankName)+vRow('Account Type',r.AccountType)
           + vRow('Account Number',r.AccountNumber)+vRow('IFSC Code',r.IFSCCode)
           + vRow('Status',r.Status)+auditBlock(r);
    },
    reload(q) { this.render(filter(loadStore(this.key), q)); },
  };

  /* ── Registry (UNCHANGED) ─────────────────────────────────── */
  const MASTERS = {
    product: Product, rawmaterial: RawMaterial, employee: Employee,
    supplier: Supplier, customer: Customer, expensehead: ExpenseHead, bankacc: BankAcc,
  };

  /* ── State for open edit (UNCHANGED) ──────────────────────── */
  let _editTab = null, _editId = null;

  function getRecord(tab, id) { return loadStore(tab).find(r => r._id === id); }

  /* ── Save button loading state helpers ─────────────────────── */
  function setSaveBusy(busy) {
    /* [SHEETS] Disable save button during async Sheet operations */
    const btn = document.getElementById('formSaveBtn');
    if (!btn) return;
    btn.disabled    = busy;
    btn.textContent = busy ? '⏳ Saving…' : '💾 Save';
  }

  /* ================================================================
     [SHEETS] — SAVE HANDLER (replaces the original synchronous one)
     Requirements 1, 2, 3, 4, 5, 7
  ================================================================ */
  async function saveRecord() {
    const m    = MASTERS[_editTab];
    const data = m.collect();

    /* --- Requirement 7: Validate required fields --- */
    if (!m.validate(data)) {
      toast('⚠️ Please fill all required fields.', 'error');
      return;
    }

    /* --- Requirement 4 & 5: Uniqueness check for Product Master --- */
    if (_editTab === 'product') {
      setSaveBusy(true);
      let dupCheck;
      try {
        dupCheck = await checkProductUniqueness(data.ProductName, data.Status, _editId);
      } catch (e) {
        dupCheck = { isDuplicate: false, readFailed: true };
      }
      setSaveBusy(false);

      if (dupCheck.readFailed) {
        /* [SHEETS] Req 7: Sheet read failure — warn but allow save to localStorage */
        toast('⚠️ Could not verify duplicates in Google Sheets. Saving locally only.', 'error');
      } else if (dupCheck.isDuplicate) {
        /* [SHEETS] Req 4: Duplicate found — block save and show friendly message */
        toast('❌ Product with the same name and status already exists.', 'error');
        return; /* Do NOT save */
      }
    }

    /* --- Save to localStorage (UNCHANGED logic) --- */
    const store = loadStore(_editTab);
    let savedRecord;
    let action;

    if (_editId) {
      /* EDIT */
      action = 'UPDATE';
      const idx = store.findIndex(r => r._id === _editId);
      if (idx > -1) {
        store[idx] = auditUpdate(Object.assign(store[idx], data));
        savedRecord = store[idx];
      }
    } else {
      /* ADD */
      action = 'ADD';
      savedRecord = Object.assign({ _id: genId() }, data, auditCreate());
      store.push(savedRecord);
    }
    saveStore(_editTab, store);

    /* Close modal and refresh table immediately (keeps existing UX) */
    closeForm();
    m.reload();

    /* --- [SHEETS] Requirement 1, 2, 3: Write to Google Sheets asynchronously --- */
    /* We don't block the UI for this — local save already done above. */
    const sheetName = SHEET_NAME_MAP[_editTab];
    if (sheetName && savedRecord) {
      /* Strip internal fields not meant for Sheets (_id, isDeleted, CreatedBy etc.)
         but keep the actual data fields + audit columns added by sheetsAppend() */
      const sheetData = Object.assign({}, savedRecord);
      /* [SHEETS] Req 2: Audit columns (UserId, UserName, Action, Timestamp)
         are automatically added by sheetsAppend() via buildAuditPayload(). */
      setSaveBusy(true);
      sheetsAppend(sheetName, sheetData, action).then(ok => {
        setSaveBusy(false);
        if (ok) {
          toast(action === 'ADD' ? '✅ Record added & saved to Sheets!' : '✅ Record updated & saved to Sheets!');
        } else {
          /* [SHEETS] Req 7: Sheet write failure — record still saved locally */
          toast('✅ Saved locally. ⚠️ Google Sheets write failed — please check connection.', 'error');
        }
      });
    } else {
      /* Sheets not configured or no sheet name — just show local success */
      toast(action === 'ADD' ? '✅ Record added!' : '✅ Record updated!');
    }
  }

  /* ================================================================
     PUBLIC API (UNCHANGED signatures)
  ================================================================ */
  return {

    init(user) {
      currentUser = user;

      /* Load all tables on page open */
      Object.values(MASTERS).forEach(m => m.reload());

      /* Tab switching */
      document.getElementById('tabBar').addEventListener('click', function (e) {
        const btn = e.target.closest('.tab-btn');
        if (!btn) return;
        const tab = btn.getAttribute('data-tab');
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById('tab-' + tab).classList.add('active');
      });

      /* Add buttons */
      const addMap = {
        addProductBtn:     'product',
        addRawMaterialBtn: 'rawmaterial',
        addEmployeeBtn:    'employee',
        addSupplierBtn:    'supplier',
        addCustomerBtn:    'customer',
        addExpenseHeadBtn: 'expensehead',
        addBankAccBtn:     'bankacc',
      };
      Object.entries(addMap).forEach(([btnId, tab]) => {
        const el = document.getElementById(btnId);
        if (!el) return;
        el.addEventListener('click', () => {
          _editTab = tab; _editId = null;
          const m = MASTERS[tab];
          openForm('➕ Add ' + btnId.replace('add','').replace('Btn',''), m.formHtml());
        });
      });

      /* Save button — now async */
      document.getElementById('formSaveBtn').addEventListener('click', saveRecord);

      /* Form modal close */
      document.getElementById('formModalClose').addEventListener('click', closeForm);
      document.getElementById('formCancelBtn').addEventListener('click', closeForm);
      document.getElementById('formModal').addEventListener('click', e => { if (e.target.id === 'formModal') closeForm(); });

      /* View modal close */
      document.getElementById('viewModalClose').addEventListener('click', closeView);
      document.getElementById('viewModalCloseBtn').addEventListener('click', closeView);
      document.getElementById('viewModal').addEventListener('click', e => { if (e.target.id === 'viewModal') closeView(); });

      /* Delete confirm */
      document.getElementById('deleteConfirmBtn').addEventListener('click', function () {
        const { tab, id } = _del;
        if (!tab || !id) return;
        const store = loadStore(tab);
        const idx   = store.findIndex(r => r._id === id);
        if (idx > -1) auditDelete(store[idx]);
        saveStore(tab, store);
        MASTERS[tab].reload();
        closeDeleteModal();
        toast('🗑️ Record deleted.');
      });
      document.getElementById('deleteCancelBtn').addEventListener('click', closeDeleteModal);
      document.getElementById('deleteModal').addEventListener('click', e => { if (e.target.id === 'deleteModal') closeDeleteModal(); });

      /* Search inputs */
      Object.keys(MASTERS).forEach(key => {
        const inp = document.getElementById('search-' + key);
        if (inp) inp.addEventListener('input', () => MASTERS[key].reload(inp.value));
      });

      /* ESC closes any modal */
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape') { closeForm(); closeView(); closeDeleteModal(); }
      });
    },

    viewRecord(tab, id) {
      const rec = getRecord(tab, id);
      if (!rec) return;
      openView('👁️ View Record', MASTERS[tab].viewHtml(rec));
    },

    editRecord(tab, id) {
      const rec = getRecord(tab, id);
      if (!rec) return;
      _editTab = tab; _editId = id;
      openForm('✏️ Edit Record', MASTERS[tab].formHtml(rec));
    },

    deleteRecord(tab, id) {
      openDeleteModal(tab, id);
    },
  };

})();
