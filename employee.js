/**
 * ================================================================
 * GoldenDairyProducts — employee.js  (v2 — FIXED)
 *
 * FIX 1: Employee name dropdown no longer gets stuck on "Loading…"
 *   — Added 5-second hard timeout on Sheets fetch
 *   — Always falls back to localStorage (Masters → employee tab)
 *   — If both are empty, shows a clear message instead of spinning
 *
 * FIX 2: Back button, logout, header wiring now work because
 *   script.js now correctly calls initEmployeePage() which calls
 *   wireSubPageHeader() before handing off to this module's init().
 *
 * All other logic is unchanged.
 * ================================================================
 */

window.EmployeeAttendanceApp = (function () {

  /* ── Config — same URL as masters.js, milkprocurement.js, manufacturing.js ── */
  const SHEETS_WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbwo_oV7cJ11EA9rgeyJ1lNTFPzlLpdct8G7ZKxwUJ6nH9xY-lQJSdpipfKgw-dmYg2yLw/exec';
  const SHEET_NAME        = 'Employee Attendance';
  const EMP_MASTER_SHEET  = 'Employee Master';
  const EMP_NAME_COL      = 'EmployeeName';

  /* ── State ────────────────────────────────────────────────── */
  let currentUser = null;
  let _editId     = null;
  let _deleteId   = null;

  /* ── localStorage helpers ─────────────────────────────────── */
  function loadStore()     { return JSON.parse(localStorage.getItem('gmp_emp_attendance') || '[]'); }
  function saveStore(data) { localStorage.setItem('gmp_emp_attendance', JSON.stringify(data)); }

  /* ── Utilities ─────────────────────────────────────────────── */
  function genId()  { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function nowStr() { return new Date().toLocaleString('en-IN'); }

  function isoTimestamp() {
    const d   = new Date();
    const pad = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth()+1) + '-' + pad(d.getDate()) + ' ' +
           pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  function todayStr() {
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth()+1) + '-' + pad(d.getDate());
  }

  /* ── Audit helpers ─────────────────────────────────────────── */
  function auditCreate() {
    return {
      CreatedBy: currentUser.name, CreatedDateTime: nowStr(),
      UpdatedBy: '',               UpdatedDateTime: '',
      DeletedBy: '',               DeletedDateTime: '',
      isDeleted: false,
    };
  }
  function auditUpdate(rec) {
    rec.UpdatedBy = currentUser.name;
    rec.UpdatedDateTime = nowStr();
    return rec;
  }
  function auditDelete(rec) {
    rec.isDeleted       = true;
    rec.DeletedBy       = currentUser.name;
    rec.DeletedDateTime = nowStr();
    return rec;
  }

  /* ── Toast ─────────────────────────────────────────────────── */
  function toast(msg, type) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.className   = 'toast ' + (type || 'success');
    el.classList.remove('hidden');
    clearTimeout(el._t);
    el._t = setTimeout(function() { el.classList.add('hidden'); }, 3500);
  }

  /* ── HTML escape ───────────────────────────────────────────── */
  function esc(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  /* ================================================================
     GOOGLE SHEETS HELPERS
  ================================================================ */

  function isSheetsConfigured() {
    return SHEETS_WEBAPP_URL && SHEETS_WEBAPP_URL !== 'YOUR_APPS_SCRIPT_WEBAPP_URL_HERE';
  }

  /* Fetch with a hard timeout — returns null on timeout/error */
  function fetchWithTimeout(url, timeoutMs) {
    return new Promise(function(resolve) {
      var done = false;
      var timer = setTimeout(function() {
        if (!done) { done = true; resolve(null); }
      }, timeoutMs);

      fetch(url)
        .then(function(res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        })
        .then(function(json) {
          if (!done) { done = true; clearTimeout(timer); resolve(json); }
        })
        .catch(function(e) {
          console.warn('[EMP SHEETS] fetch error:', e.message);
          if (!done) { done = true; clearTimeout(timer); resolve(null); }
        });
    });
  }

  /* Append a row to Google Sheets (GET, CORS-safe) */
  function sheetsAppend(data, action) {
    if (!isSheetsConfigured()) return Promise.resolve(true);
    var auditPayload = {
      UserId:    currentUser.id,
      UserName:  currentUser.name,
      Action:    action,
      Timestamp: isoTimestamp(),
    };
    var payload = Object.assign({}, data, auditPayload);
    var url = SHEETS_WEBAPP_URL
      + '?action=write'
      + '&sheet=' + encodeURIComponent(SHEET_NAME)
      + '&data='  + encodeURIComponent(JSON.stringify(payload));
    return fetchWithTimeout(url, 10000).then(function(json) {
      if (!json || json.error) {
        console.error('[EMP SHEETS append] failed:', json ? json.error : 'timeout');
        return false;
      }
      return true;
    });
  }

  /* ================================================================
     EMPLOYEE NAME DROPDOWN — FIXED
     5-second timeout + guaranteed fallback, never gets stuck
  ================================================================ */

  function loadEmployeeNames() {
    var sel        = document.getElementById('emp_name');
    var refreshBtn = document.getElementById('emp_refreshNames');
    if (!sel) return Promise.resolve();

    /* Show loading state */
    if (refreshBtn) refreshBtn.classList.add('spinning');
    sel.innerHTML = '<option value="">⏳ Loading employees…</option>';
    sel.disabled  = true;

    var prev = sel.dataset.restore || '';

    function populateSelect(names) {
      sel.disabled = false;
      if (refreshBtn) refreshBtn.classList.remove('spinning');

      if (names.length > 0) {
        sel.innerHTML = '<option value="">-- Select Employee --</option>' +
          names.map(function(n) {
            return '<option value="' + esc(n) + '">' + esc(n) + '</option>';
          }).join('');
        if (prev) sel.value = prev;
      } else {
        sel.innerHTML =
          '<option value="">-- Select Employee --</option>' +
          '<option value="" disabled>⚠️ No employees found. Add them in Masters first.</option>';
      }
    }

    /* Try Sheets first (5-second timeout) */
    if (!isSheetsConfigured()) {
      return Promise.resolve().then(function() {
        populateSelect(getLocalEmployeeNames());
      });
    }

    var url = SHEETS_WEBAPP_URL
      + '?action=read'
      + '&sheet=' + encodeURIComponent(EMP_MASTER_SHEET);

    return fetchWithTimeout(url, 5000).then(function(res) {
      var names = [];

      if (res && !res.error && Array.isArray(res.headers) && Array.isArray(res.rows)) {
        var nameIdx    = res.headers.indexOf(EMP_NAME_COL);
        var statusIdx  = res.headers.indexOf('Status');
        var deletedIdx = res.headers.indexOf('isDeleted');

        if (nameIdx >= 0 && res.rows.length > 0) {
          names = res.rows
            .filter(function(row) {
              var status  = statusIdx  >= 0 ? String(row[statusIdx]  || '').trim().toUpperCase() : 'ACTIVE';
              var deleted = deletedIdx >= 0 ? row[deletedIdx] : false;
              var name    = String(row[nameIdx] || '').trim();
              return name && status === 'ACTIVE' && !deleted;
            })
            .map(function(row) { return String(row[nameIdx]).trim(); })
            .filter(function(v, i, a) { return v && a.indexOf(v) === i; });
        }
      }

      /* Fallback to localStorage if Sheets returned nothing */
      if (names.length === 0) names = getLocalEmployeeNames();

      populateSelect(names);
    });
  }

  function getLocalEmployeeNames() {
    var localEmps = JSON.parse(localStorage.getItem('gmp_employee') || '[]');
    return localEmps
      .filter(function(e) { return !e.isDeleted && e.Status === 'Active' && e.EmployeeName; })
      .map(function(e) { return e.EmployeeName; })
      .filter(function(v, i, a) { return a.indexOf(v) === i; });
  }

  /* ================================================================
     STAR RATING WIDGET
  ================================================================ */

  function initStarWidget(rowId, hiddenId, labelId) {
    var row    = document.getElementById(rowId);
    var hidden = document.getElementById(hiddenId);
    var label  = document.getElementById(labelId);
    if (!row || !hidden || !label) return;
    var stars  = row.querySelectorAll('.emp-star');
    var LABELS = ['', 'Poor', 'Fair', 'Good', 'Very Good', 'Excellent'];

    function paintStars(upTo) {
      stars.forEach(function(s) {
        var v = parseInt(s.dataset.val, 10);
        s.classList.toggle('selected', v <= upTo);
        s.classList.remove('hovered');
      });
    }

    row.addEventListener('mouseover', function(e) {
      var star = e.target.closest('.emp-star');
      if (!star) return;
      var hover = parseInt(star.dataset.val, 10);
      stars.forEach(function(s) {
        s.classList.toggle('hovered', parseInt(s.dataset.val, 10) <= hover);
      });
      label.textContent = LABELS[hover] || '';
    });

    row.addEventListener('mouseout', function() {
      stars.forEach(function(s) { s.classList.remove('hovered'); });
      var val = parseInt(hidden.value, 10) || 0;
      label.textContent = val ? LABELS[val] : 'Click a star to rate';
    });

    row.addEventListener('click', function(e) {
      var star = e.target.closest('.emp-star');
      if (!star) return;
      var val = parseInt(star.dataset.val, 10);
      hidden.value = val;
      paintStars(val);
      label.textContent = LABELS[val] || '';
    });
  }

  function setStarValue(rowId, hiddenId, labelId, val) {
    var row    = document.getElementById(rowId);
    var hidden = document.getElementById(hiddenId);
    var label  = document.getElementById(labelId);
    if (!row || !hidden || !label) return;
    var stars  = row.querySelectorAll('.emp-star');
    var LABELS = ['', 'Poor', 'Fair', 'Good', 'Very Good', 'Excellent'];
    var n = parseInt(val, 10) || 0;
    hidden.value = n ? String(n) : '';
    stars.forEach(function(s) {
      s.classList.toggle('selected', parseInt(s.dataset.val, 10) <= n);
      s.classList.remove('hovered');
    });
    label.textContent = n ? LABELS[n] : 'Click a star to rate';
  }

  /* ================================================================
     FORM HELPERS
  ================================================================ */

  function getAttendance() {
    var checked = document.querySelector('input[name="emp_attendance"]:checked');
    return checked ? checked.value : '';
  }

  function setAttendance(val) {
    document.querySelectorAll('input[name="emp_attendance"]').forEach(function(r) {
      r.checked = r.value === val;
    });
  }

  function collectForm() {
    return {
      EmployeeName: document.getElementById('emp_name').value.trim(),
      Date:         document.getElementById('emp_date').value,
      InTime:       document.getElementById('emp_inTime').value,
      OutTime:      document.getElementById('emp_outTime').value,
      Attendance:   getAttendance(),
      Behaviour:    document.getElementById('emp_behaviour').value,
      Working:      document.getElementById('emp_working').value,
    };
  }

  function validateForm(d) {
    if (!d.EmployeeName) return '⚠️ Please select an Employee Name.';
    if (!d.Date)         return '⚠️ Please select a Date.';
    if (!d.InTime)       return '⚠️ Please enter In Time.';
    if (!d.OutTime)      return '⚠️ Please enter Out Time.';
    if (!d.Attendance)   return '⚠️ Please select Attendance.';
    if (!d.Behaviour)    return '⚠️ Please rate Behaviour (1–5 stars).';
    if (!d.Working)      return '⚠️ Please rate Working (1–5 stars).';
    return '';
  }

  function clearForm() {
    _editId = null;
    var sel = document.getElementById('emp_name');
    if (sel) sel.dataset.restore = '';
    loadEmployeeNames();
    var dateEl = document.getElementById('emp_date');
    if (dateEl) dateEl.value = todayStr();
    var inEl = document.getElementById('emp_inTime');
    if (inEl) inEl.value = '';
    var outEl = document.getElementById('emp_outTime');
    if (outEl) outEl.value = '';
    document.querySelectorAll('input[name="emp_attendance"]').forEach(function(r) { r.checked = false; });
    setStarValue('emp_behaviourStars', 'emp_behaviour', 'emp_behaviourLabel', 0);
    setStarValue('emp_workingStars',   'emp_working',   'emp_workingLabel',   0);
    var badge = document.getElementById('emp_editBadge');
    if (badge) badge.classList.add('hidden');
  }

  function populateForm(rec) {
    _editId = rec._id;
    var sel = document.getElementById('emp_name');
    if (sel) {
      sel.dataset.restore = rec.EmployeeName || '';
      sel.value = rec.EmployeeName || '';
    }
    var dateEl = document.getElementById('emp_date');
    if (dateEl) dateEl.value = rec.Date || '';
    var inEl = document.getElementById('emp_inTime');
    if (inEl) inEl.value = rec.InTime || '';
    var outEl = document.getElementById('emp_outTime');
    if (outEl) outEl.value = rec.OutTime || '';
    setAttendance(rec.Attendance || '');
    /* Extract number from "4/5" format if needed */
    var bNum = parseInt(String(rec.Behaviour || '0'), 10);
    var wNum = parseInt(String(rec.Working   || '0'), 10);
    setStarValue('emp_behaviourStars', 'emp_behaviour', 'emp_behaviourLabel', bNum);
    setStarValue('emp_workingStars',   'emp_working',   'emp_workingLabel',   wNum);
    var badge = document.getElementById('emp_editBadge');
    if (badge) badge.classList.remove('hidden');
    if (sel) sel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ================================================================
     SAVE RECORD
  ================================================================ */
  function saveRecord() {
    var data  = collectForm();
    var error = validateForm(data);
    if (error) { toast(error, 'error'); return; }

    var btn = document.getElementById('emp_saveBtn');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ Saving…'; }

    var store = loadStore();
    var savedRecord, action;

    if (_editId) {
      action = 'UPDATE';
      var idx = store.findIndex(function(r) { return r._id === _editId; });
      if (idx > -1) {
        store[idx] = auditUpdate(Object.assign(store[idx], {
          EmployeeName: data.EmployeeName,
          Date:         data.Date,
          InTime:       data.InTime,
          OutTime:      data.OutTime,
          Attendance:   data.Attendance,
          Behaviour:    data.Behaviour + '/5',
          Working:      data.Working   + '/5',
        }));
        savedRecord = store[idx];
      }
    } else {
      action = 'ADD';
      var recordData = Object.assign({}, data, {
        Behaviour: data.Behaviour + '/5',
        Working:   data.Working   + '/5',
      });
      savedRecord = Object.assign({ _id: genId() }, recordData, auditCreate());
      store.push(savedRecord);
    }

    saveStore(store);

    if (btn) { btn.disabled = false; btn.textContent = '💾 Save Record'; }

    renderTable();
    clearForm();
    toast(action === 'ADD' ? '✅ Attendance recorded!' : '✅ Record updated!');

    /* Async Sheets write */
    if (savedRecord) {
      var sheetPayload = Object.assign({}, savedRecord);
      delete sheetPayload._id;
      delete sheetPayload.isDeleted;

      sheetsAppend(sheetPayload, action).then(function(ok) {
        if (!ok) toast('✅ Saved locally. ⚠️ Sheets write failed — check connection.', 'error');
      });
    }
  }

  /* ================================================================
     DELETE RECORD
  ================================================================ */
  function confirmDelete(id) {
    _deleteId = id;
    var modal = document.getElementById('emp_deleteModal');
    if (modal) modal.classList.remove('hidden');
  }

  function doDelete() {
    var store = loadStore();
    var idx   = store.findIndex(function(r) { return r._id === _deleteId; });
    if (idx > -1) auditDelete(store[idx]);
    saveStore(store);
    renderTable();
    _deleteId = null;
    var modal = document.getElementById('emp_deleteModal');
    if (modal) modal.classList.add('hidden');
    toast('🗑️ Record deleted.');
  }

  /* ================================================================
     VIEW RECORD MODAL
  ================================================================ */
  function viewRecord(id) {
    var rec = loadStore().find(function(r) { return r._id === id; });
    if (!rec) return;

    function vr(label, value) {
      return '<div class="view-row">' +
        '<span class="view-label">' + esc(label) + '</span>' +
        '<span class="view-val">'   + (esc(value) || '—') + '</span>' +
        '</div>';
    }

    var html =
      vr('Employee Name', rec.EmployeeName) +
      vr('Date',          rec.Date)         +
      vr('In Time',       rec.InTime)       +
      vr('Out Time',      rec.OutTime)      +
      vr('Attendance',    rec.Attendance)   +
      vr('Behaviour',     rec.Behaviour)    +
      vr('Working',       rec.Working)      +
      '<div class="audit-section" style="margin-top:14px;">' +
        '<div class="audit-title">📋 Audit Information</div>' +
        vr('Created By', rec.CreatedBy) +
        vr('Created On', rec.CreatedDateTime) +
        vr('Updated By', rec.UpdatedBy       || '—') +
        vr('Updated On', rec.UpdatedDateTime || '—') +
      '</div>';

    var body  = document.getElementById('emp_viewBody');
    var modal = document.getElementById('emp_viewModal');
    if (body)  body.innerHTML = html;
    if (modal) modal.classList.remove('hidden');
  }

  function closeViewModal() {
    var modal = document.getElementById('emp_viewModal');
    if (modal) modal.classList.add('hidden');
  }

  /* ================================================================
     RENDER TABLE
  ================================================================ */

  function starsHtml(valueStr) {
    var match = String(valueStr || '').match(/^(\d+)/);
    var n     = match ? Math.min(parseInt(match[1], 10), 5) : 0;
    var html  = '<span class="star-display">';
    for (var i = 1; i <= 5; i++) {
      html += i <= n ? '★' : '<span class="empty-star">★</span>';
    }
    return html + '</span>';
  }

  function attBadge(att) {
    var cls = 'att-half';
    if (att === 'Present') cls = 'att-present';
    else if (att === 'Absent') cls = 'att-absent';
    return '<span class="att-badge ' + cls + '">' + esc(att) + '</span>';
  }

  function renderTable(searchQ, fromDate, toDate) {
    renderTable._search = searchQ  !== undefined ? searchQ  : (renderTable._search || '');
    renderTable._from   = fromDate !== undefined ? fromDate : (renderTable._from   || '');
    renderTable._to     = toDate   !== undefined ? toDate   : (renderTable._to     || '');

    var q    = renderTable._search.toLowerCase();
    var from = renderTable._from;
    var to   = renderTable._to;

    var tbody = document.getElementById('emp_tbody');
    if (!tbody) return;

    var rows = loadStore().filter(function(r) { return !r.isDeleted; });

    if (q) {
      rows = rows.filter(function(r) {
        return (r.EmployeeName || '').toLowerCase().includes(q) ||
               (r.Attendance   || '').toLowerCase().includes(q) ||
               (r.Date         || '').includes(q);
      });
    }
    if (from) rows = rows.filter(function(r) { return (r.Date || '') >= from; });
    if (to)   rows = rows.filter(function(r) { return (r.Date || '') <= to; });

    rows = rows.slice().sort(function(a, b) {
      return (b.Date || '').localeCompare(a.Date || '');
    });

    var badge = document.getElementById('emp_countBadge');
    if (badge) badge.textContent = rows.length + (rows.length === 1 ? ' record' : ' records');

    if (!rows.length) {
      tbody.innerHTML = '<tr class="empty-row"><td colspan="9">No records found.</td></tr>';
      return;
    }

    tbody.innerHTML = rows.map(function(r, i) {
      return '<tr>' +
        '<td>' + (i + 1) + '</td>' +
        '<td style="white-space:nowrap;">' + esc(r.Date) + '</td>' +
        '<td><strong>' + esc(r.EmployeeName) + '</strong></td>' +
        '<td>' + esc(r.InTime  || '—') + '</td>' +
        '<td>' + esc(r.OutTime || '—') + '</td>' +
        '<td>' + attBadge(r.Attendance) + '</td>' +
        '<td>' + starsHtml(r.Behaviour) + ' <span style="color:#888;font-size:0.78rem;">' + esc(r.Behaviour) + '</span></td>' +
        '<td>' + starsHtml(r.Working)   + ' <span style="color:#888;font-size:0.78rem;">' + esc(r.Working)   + '</span></td>' +
        '<td><div class="action-btns">' +
          '<button class="btn-view"   onclick="EmployeeAttendanceApp.view(\'' + r._id + '\')" title="View">👁️</button>' +
          '<button class="btn-edit"   onclick="EmployeeAttendanceApp.edit(\'' + r._id + '\')" title="Edit">✏️</button>' +
          '<button class="btn-delete" onclick="EmployeeAttendanceApp.del(\''  + r._id + '\')" title="Delete">🗑️</button>' +
        '</div></td>' +
      '</tr>';
    }).join('');
  }

  /* ================================================================
     INIT
  ================================================================ */
  function init(user) {
    currentUser = user;

    var dateEl = document.getElementById('emp_date');
    if (dateEl) dateEl.value = todayStr();

    initStarWidget('emp_behaviourStars', 'emp_behaviour', 'emp_behaviourLabel');
    initStarWidget('emp_workingStars',   'emp_working',   'emp_workingLabel');

    loadEmployeeNames();
    renderTable();

    var refreshBtn = document.getElementById('emp_refreshNames');
    if (refreshBtn) refreshBtn.addEventListener('click', function() { loadEmployeeNames(); });

    var saveBtn = document.getElementById('emp_saveBtn');
    if (saveBtn) saveBtn.addEventListener('click', saveRecord);

    var clearBtn = document.getElementById('emp_clearBtn');
    if (clearBtn) clearBtn.addEventListener('click', clearForm);

    var searchEl = document.getElementById('emp_search');
    if (searchEl) searchEl.addEventListener('input', function() { renderTable(this.value); });

    var filterFrom = document.getElementById('emp_filterFrom');
    var filterTo   = document.getElementById('emp_filterTo');
    if (filterFrom) filterFrom.addEventListener('change', function() {
      renderTable(undefined, this.value, filterTo ? filterTo.value : '');
    });
    if (filterTo) filterTo.addEventListener('change', function() {
      renderTable(undefined, filterFrom ? filterFrom.value : '', this.value);
    });
    var clearFilterBtn = document.getElementById('emp_clearFilter');
    if (clearFilterBtn) clearFilterBtn.addEventListener('click', function() {
      if (filterFrom) filterFrom.value = '';
      if (filterTo)   filterTo.value   = '';
      renderTable(undefined, '', '');
    });

    var viewClose    = document.getElementById('emp_viewClose');
    var viewCloseBtn = document.getElementById('emp_viewCloseBtn');
    var viewModal    = document.getElementById('emp_viewModal');
    if (viewClose)    viewClose.addEventListener('click',    closeViewModal);
    if (viewCloseBtn) viewCloseBtn.addEventListener('click', closeViewModal);
    if (viewModal)    viewModal.addEventListener('click', function(e) {
      if (e.target.id === 'emp_viewModal') closeViewModal();
    });

    var delConfirmBtn = document.getElementById('emp_deleteConfirmBtn');
    var delCancelBtn  = document.getElementById('emp_deleteCancelBtn');
    var delModal      = document.getElementById('emp_deleteModal');
    if (delConfirmBtn) delConfirmBtn.addEventListener('click', doDelete);
    if (delCancelBtn)  delCancelBtn.addEventListener('click', function() {
      _deleteId = null;
      if (delModal) delModal.classList.add('hidden');
    });
    if (delModal) delModal.addEventListener('click', function(e) {
      if (e.target.id === 'emp_deleteModal') {
        _deleteId = null;
        delModal.classList.add('hidden');
      }
    });

    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape') {
        closeViewModal();
        if (delModal) delModal.classList.add('hidden');
      }
    });

    window.addEventListener('storage', function(e) {
      if (e.key === 'gmp_employee') loadEmployeeNames();
    });
  }

  /* ================================================================
     PUBLIC API
  ================================================================ */
  return {
    init: init,
    view: viewRecord,
    edit: function(id) {
      var rec = loadStore().find(function(r) { return r._id === id; });
      if (rec) populateForm(rec);
    },
    del: confirmDelete,
    refreshEmployeeNames: loadEmployeeNames,
  };

})();