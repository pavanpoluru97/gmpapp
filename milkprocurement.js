/**
 * ================================================================
 * GoldenDairyProducts — milkprocurement.js  (FIXED v2)
 *
 * FIX 1 — Type dropdown: only shows Products where
 *          UPPER(Category) = UPPER("MilkType"), loaded dynamically
 *          from localStorage gmp_product (Masters → Product tab).
 *
 * FIX 2 — Separator difference sign corrected:
 *          diff = milkToMachine − cream − skimMilk
 *          diff > 0  →  Loss   (more went in than came out)
 *          diff < 0  →  Gain   (outputs > inputs, unlikely but labelled)
 *          diff = 0  →  Balanced
 *
 * All other logic is unchanged.
 * ================================================================
 */

window.MilkProcurementApp = (function () {

  /* ── Sheets config ─────────────────────────────────────────
     Paste your Apps Script Web App URL here
  ──────────────────────────────────────────────────────────── */
  const SHEETS_WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbwo_oV7cJ11EA9rgeyJ1lNTFPzlLpdct8G7ZKxwUJ6nH9xY-lQJSdpipfKgw-dmYg2yLw/exec';
  const SHEET_NAME = 'Milk Procurement';

  /* ── Kg ↔ Litre conversion ──────────────────────────────── */
  const KG_TO_LITRE  = 0.97;
  const LITRE_TO_KG  = 1 / KG_TO_LITRE;

  /* ── CATEGORY CONSTANT used for filtering ───────────────── */
  const MILK_TYPE_CATEGORY = 'MilkType';   /* must match masters Category value */

  let currentUser  = null;
  let _editId      = null;
  let _deleteId    = null;
  let _qtyUnit     = 'Kg';
  let _machineUnit = 'Kg';

  /* ── localStorage helpers ────────────────────────────────── */
  function loadStore()       { return JSON.parse(localStorage.getItem('gmp_milkprocurement') || '[]'); }
  function saveStore(data)   { localStorage.setItem('gmp_milkprocurement', JSON.stringify(data)); }

  /* ── Utilities ───────────────────────────────────────────── */
  function genId()   { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function nowStr()  { return new Date().toLocaleString('en-IN'); }
  function round2(n) { return Math.round(n * 100)  / 100;  }
  function round3(n) { return Math.round(n * 1000) / 1000; }

  /* ── Audit helpers ───────────────────────────────────────── */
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
  async function sheetsAppend(data, action) {
    if (!isSheetsConfigured()) return true;
    try {
      const isoTs = (function() {
        const d = new Date(); const p = n => String(n).padStart(2,'0');
        return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
      })();
      const payload = Object.assign({}, data, {
        UserId:    currentUser.id,
        UserName:  currentUser.name,
        Action:    action,
        Timestamp: isoTs,
      });
      const url = SHEETS_WEBAPP_URL
        + '?action=write'
        + '&sheet=' + encodeURIComponent(SHEET_NAME)
        + '&data='  + encodeURIComponent(JSON.stringify(payload));
      const res  = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      if (json.error) throw new Error(json.error);
      return true;
    } catch (e) {
      console.error('[MP SHEETS]', e);
      return false;
    }
  }

  /* ================================================================
     FIX 1 — loadProductTypes()
     Only includes active products whose Category (case-insensitive)
     equals "MilkType".  Falls back to hardcoded defaults ONLY when
     the masters list is completely empty (first-time setup).
  ================================================================ */
  function loadProductTypes() {
    const currentVal = document.getElementById('mp_type').value; /* preserve selection on refresh */

    /* Pull all products from Masters localStorage */
    const allProducts = JSON.parse(localStorage.getItem('gmp_product') || '[]');

    /* Filter: active + category === "MilkType" (case-insensitive) */
    const milkTypes = allProducts.filter(function (p) {
      return !p.isDeleted
        && p.Status === 'Active'
        && typeof p.Category === 'string'
        && p.Category.trim().toUpperCase() === MILK_TYPE_CATEGORY.toUpperCase();
    });

    const sel = document.getElementById('mp_type');
    sel.innerHTML = '<option value="">-- Select Type --</option>';

    if (milkTypes.length > 0) {
      /* Render only the filtered MilkType products */
      milkTypes.forEach(function (p) {
        const opt = document.createElement('option');
        opt.value       = p.ProductName;
        opt.textContent = p.ProductName;
        sel.appendChild(opt);
      });
    } else {
      /* Fallback: no products with category "MilkType" found yet.
         Show a placeholder so the user knows to add them in Masters. */
      const placeholder = document.createElement('option');
      placeholder.value    = '';
      placeholder.disabled = true;
      placeholder.textContent = '⚠️ Add MilkType products in Masters first';
      sel.appendChild(placeholder);
    }

    /* Restore previously selected value if it is still in the list */
    if (currentVal) sel.value = currentVal;
  }

  /* ── Milk Marks calculation ──────────────────────────────── */
  function calcMilkMarks(fat, snf, visual, smell) {
    fat = parseFloat(fat) || 0;
    snf = parseFloat(snf) || 0;
    let base = 0, baseDesc = '';

    if      (fat >= 5.5 && snf >= 8.2)                     { base = 8; baseDesc = 'Fat ≥5.5 & SNF ≥8.2 → 8 marks'; }
    else if (fat  > 4   && fat  < 5.5 && snf >= 8.2)       { base = 7; baseDesc = 'Fat 4–5.5 & SNF ≥8.2 → 7 marks'; }
    else if (fat >= 5.5 && snf >= 8.0 && snf < 8.2)        { base = 6; baseDesc = 'Fat ≥5.5 & SNF 8.0–8.2 → 6 marks'; }
    else if (fat <= 4   && snf <= 8)                        { base = 0; baseDesc = 'Fat ≤4 & SNF ≤8 → 0 marks'; }
    else                                                    { base = 0; baseDesc = 'Does not meet criteria → 0 marks'; }

    const visualBonus = (visual === 'OK') ? 1 : 0;
    const smellBonus  = (smell  === 'OK') ? 1 : 0;
    const total       = base + visualBonus + smellBonus;

    return {
      total,
      breakdown: baseDesc
        + (visualBonus ? ' +1 (Visual OK)' : '')
        + (smellBonus  ? ' +1 (Smell OK)'  : ''),
    };
  }

  /* ── Update Milk Marks display ───────────────────────────── */
  function updateMarks() {
    const fat    = document.getElementById('mp_fat').value;
    const snf    = document.getElementById('mp_snf').value;
    const visual = document.getElementById('mp_visual').value;
    const smell  = document.getElementById('mp_smell').value;

    if (!fat || !snf) {
      document.getElementById('mp_marks_value').textContent     = '—';
      document.getElementById('mp_marks_breakdown').textContent = '';
      return;
    }
    const result = calcMilkMarks(fat, snf, visual, smell);
    document.getElementById('mp_marks_value').textContent     = result.total + ' / 10';
    document.getElementById('mp_marks_breakdown').textContent = result.breakdown;
  }

  /* ── Update Qty calc display ─────────────────────────────── */
  function updateQtyCalc() {
    const val = parseFloat(document.getElementById('mp_qty').value) || 0;
    let kg, litre;
    if (_qtyUnit === 'Kg') { kg = val;  litre = round2(val * KG_TO_LITRE); }
    else                   { litre = val; kg = round2(val * LITRE_TO_KG);  }
    document.getElementById('mp_qty_primary').textContent   = kg    + ' Kg';
    document.getElementById('mp_qty_secondary').textContent = litre + ' Litres';
    updateLeftOver();
  }

  /* ── Update Machine qty calc ─────────────────────────────── */
  function updateMachineCalc() {
    const val = parseFloat(document.getElementById('mp_tomachine').value) || 0;
    let kg, litre;
    if (_machineUnit === 'Kg') { kg = val;  litre = round2(val * KG_TO_LITRE); }
    else                       { litre = val; kg = round2(val * LITRE_TO_KG);  }
    document.getElementById('mp_tomachine_primary').textContent   = kg    + ' Kg';
    document.getElementById('mp_tomachine_secondary').textContent = litre + ' Litres';
    updateDifference();
    updateLeftOver();
  }

  /* ── Update Skimmed milk calc ────────────────────────────── */
  function updateSkimmedCalc() {
    const kg    = parseFloat(document.getElementById('mp_skimmed').value) || 0;
    const litre = round2(kg * KG_TO_LITRE);
    document.getElementById('mp_skimmed_primary').textContent   = kg    + ' Kg';
    document.getElementById('mp_skimmed_secondary').textContent = litre + ' Litres';
    updateDifference();
  }

  /* ================================================================
     FIX 2 — updateDifference()
     Formula:  diff = milkToMachine − cream − skimMilk
     Sign interpretation:
       diff > 0  →  Loss      (more went in than came out)
       diff < 0  →  Gain      (outputs exceed inputs — unusual)
       diff = 0  →  Balanced
  ================================================================ */
  function updateDifference() {
    const machineVal = parseFloat(document.getElementById('mp_tomachine').value) || 0;
    const machineKg  = _machineUnit === 'Kg'
      ? machineVal
      : round2(machineVal * LITRE_TO_KG);

    const cream   = parseFloat(document.getElementById('mp_cream').value)   || 0;
    const skimmed = parseFloat(document.getElementById('mp_skimmed').value) || 0;

    /* Core formula: what went into machine minus what came out */
    const diff = round2(machineKg - cream - skimmed);

    const valEl    = document.getElementById('mp_diff_value');
    const statusEl = document.getElementById('mp_diff_status');

    if (!document.getElementById('mp_tomachine').value) {
      valEl.textContent    = '—';
      statusEl.textContent = '';
      statusEl.className   = 'mp-diff-status';
      return;
    }

    valEl.textContent = Math.abs(diff) + ' Kg';

    /* FIX: positive diff means inputs > outputs → Loss (milk unaccounted for) */
    if (diff > 0) {
      statusEl.textContent = '📉 Loss';
      statusEl.className   = 'mp-diff-status loss';
    } else if (diff < 0) {
      /* Outputs exceed inputs — rare but labelled as Gain */
      statusEl.textContent = '📈 Gain';
      statusEl.className   = 'mp-diff-status gain';
    } else {
      statusEl.textContent = '⚖️ Balanced';
      statusEl.className   = 'mp-diff-status balanced';
    }
  }

  /* ── Update Left Over ────────────────────────────────────── */
  function updateLeftOver() {
    const procuredVal = parseFloat(document.getElementById('mp_qty').value)       || 0;
    const machineVal  = parseFloat(document.getElementById('mp_tomachine').value) || 0;

    const procuredKg = _qtyUnit     === 'Kg' ? procuredVal : round2(procuredVal * LITRE_TO_KG);
    const machineKg  = _machineUnit === 'Kg' ? machineVal  : round2(machineVal  * LITRE_TO_KG);

    const leftKg     = round2(procuredKg - machineKg);
    const leftLitre  = round2(leftKg * KG_TO_LITRE);

    document.getElementById('lo_kg').textContent    = leftKg    + ' Kg';
    document.getElementById('lo_litre').textContent = leftLitre + ' Litres';
  }

  /* ── Get Kg value regardless of unit ────────────────────── */
  function getQtyKg() {
    const val = parseFloat(document.getElementById('mp_qty').value) || 0;
    return _qtyUnit === 'Kg' ? val : round2(val * LITRE_TO_KG);
  }
  function getMachineKg() {
    const val = parseFloat(document.getElementById('mp_tomachine').value) || 0;
    return _machineUnit === 'Kg' ? val : round2(val * LITRE_TO_KG);
  }

  /* ── Collect form data ───────────────────────────────────── */
  function collectData() {
    const qtyRaw     = parseFloat(document.getElementById('mp_qty').value)       || 0;
    const machineRaw = parseFloat(document.getElementById('mp_tomachine').value) || 0;
    const fat        = parseFloat(document.getElementById('mp_fat').value)       || 0;
    const snf        = parseFloat(document.getElementById('mp_snf').value)       || 0;
    const visual     = document.getElementById('mp_visual').value;
    const smell      = document.getElementById('mp_smell').value;
    const marks      = calcMilkMarks(fat, snf, visual, smell);

    const qtyKg        = getQtyKg();
    const qtyLitre     = round2(qtyKg * KG_TO_LITRE);
    const machineKg    = getMachineKg();
    const machineLitre = round2(machineKg * KG_TO_LITRE);
    const cream        = parseFloat(document.getElementById('mp_cream').value)   || 0;
    const skimmed      = parseFloat(document.getElementById('mp_skimmed').value) || 0;
    const skimmedLitre = round2(skimmed * KG_TO_LITRE);

    /* FIX 2 — correct sign in stored data too */
    const diff = round2(machineKg - cream - skimmed);
    const diffStatus = diff > 0 ? 'Loss' : diff < 0 ? 'Gain' : 'Balanced';

    const leftKg    = round2(qtyKg - machineKg);
    const leftLitre = round2(leftKg * KG_TO_LITRE);

    return {
      /* Section 1 */
      ProcurementDate:  document.getElementById('mp_date').value,
      /* Section 2 */
      Shift:            document.getElementById('mp_shift').value,
      /* Section 3 */
      MilkType:         document.getElementById('mp_type').value,
      QtyInput:         qtyRaw,
      QtyInputUnit:     _qtyUnit,
      QtyKg:            qtyKg,
      QtyLitre:         qtyLitre,
      VisualCheck:      visual,
      Smell:            smell,
      FatPercentage:    fat,
      SNFPercentage:    snf,
      MilkMarks:        marks.total,
      MarksBreakdown:   marks.breakdown,
      /* Section 4 */
      MachineInput:     machineRaw,
      MachineInputUnit: _machineUnit,
      MachineKg:        machineKg,
      MachineLitre:     machineLitre,
      CreamKg:          cream,
      SkimmedKg:        skimmed,
      SkimmedLitre:     skimmedLitre,
      DifferenceKg:     diff,
      DifferenceStatus: diffStatus,
      /* Section 5 */
      LeftOverKg:       leftKg,
      LeftOverLitre:    leftLitre,
    };
  }

  /* ── Validate ────────────────────────────────────────────── */
  function validate(d) {
    if (!d.ProcurementDate)               { toast('⚠️ Please select Procurement Date.',                       'error'); switchSection('date');      return false; }
    if (!d.Shift)                          { toast('⚠️ Please select Shift.',                                  'error'); switchSection('shift');     return false; }
    if (!d.MilkType)                       { toast('⚠️ Please select Milk Type.',                              'error'); switchSection('procured');  return false; }
    if (!d.QtyInput || d.QtyInput <= 0)    { toast('⚠️ Quantity must be greater than 0.',                     'error'); switchSection('procured');  return false; }
    if (!d.VisualCheck)                    { toast('⚠️ Please select Visual Check.',                           'error'); switchSection('procured');  return false; }
    if (!d.Smell)                          { toast('⚠️ Please select Smell.',                                  'error'); switchSection('procured');  return false; }
    if (d.FatPercentage < 0)               { toast('⚠️ Fat % cannot be negative.',                            'error'); switchSection('procured');  return false; }
    if (d.SNFPercentage < 0)               { toast('⚠️ SNF % cannot be negative.',                            'error'); switchSection('procured');  return false; }
    if (!d.MachineInput || d.MachineInput <= 0) { toast('⚠️ Milk To Machine quantity must be > 0.',           'error'); switchSection('separator'); return false; }
    if (d.MachineKg > d.QtyKg)            { toast('⚠️ Milk To Machine cannot exceed Milk Procured.',         'error'); switchSection('separator'); return false; }
    if (d.CreamKg < 0)                    { toast('⚠️ Cream Quantity cannot be negative.',                   'error'); switchSection('separator'); return false; }
    if (d.SkimmedKg < 0)                  { toast('⚠️ Skimmed Milk cannot be negative.',                     'error'); switchSection('separator'); return false; }
    return true;
  }

  /* ── Switch section tab ──────────────────────────────────── */
  function switchSection(key) {
    document.querySelectorAll('.mp-sec-btn').forEach(b => b.classList.toggle('active', b.dataset.sec === key));
    document.querySelectorAll('.mp-section').forEach(s => s.classList.toggle('active', s.id === 'mpsec-' + key));
  }

  /* ── Clear form ──────────────────────────────────────────── */
  function clearForm() {
    _editId = null; _qtyUnit = 'Kg'; _machineUnit = 'Kg';

    document.querySelectorAll('#mp_qty_unit_toggle .mp-unit-btn').forEach(b     => b.classList.toggle('active', b.dataset.unit === 'Kg'));
    document.querySelectorAll('#mp_tomachine_unit_toggle .mp-unit-btn').forEach(b => b.classList.toggle('active', b.dataset.unit === 'Kg'));

    document.getElementById('mp_date').value       = new Date().toISOString().split('T')[0];
    document.getElementById('mp_shift').value      = '';
    document.getElementById('mp_type').value       = '';
    document.getElementById('mp_qty').value        = '';
    document.getElementById('mp_visual').value     = '';
    document.getElementById('mp_smell').value      = '';
    document.getElementById('mp_fat').value        = '';
    document.getElementById('mp_snf').value        = '';
    document.getElementById('mp_tomachine').value  = '';
    document.getElementById('mp_cream').value      = '';
    document.getElementById('mp_skimmed').value    = '';

    document.getElementById('mp_qty_primary').textContent         = '— Kg';
    document.getElementById('mp_qty_secondary').textContent       = '— Litres';
    document.getElementById('mp_tomachine_primary').textContent   = '— Kg';
    document.getElementById('mp_tomachine_secondary').textContent = '— Litres';
    document.getElementById('mp_skimmed_primary').textContent     = '— Kg';
    document.getElementById('mp_skimmed_secondary').textContent   = '— Litres';
    document.getElementById('mp_marks_value').textContent         = '—';
    document.getElementById('mp_marks_breakdown').textContent     = '';
    document.getElementById('mp_diff_value').textContent          = '—';
    document.getElementById('mp_diff_status').textContent         = '';
    document.getElementById('mp_diff_status').className           = 'mp-diff-status';
    document.getElementById('lo_kg').textContent                  = '—';
    document.getElementById('lo_litre').textContent               = '—';

    document.getElementById('mp_saveBtn').textContent = '💾 Save Record';
    switchSection('date');
  }

  /* ── Populate form for editing ───────────────────────────── */
  function populateForm(rec) {
    _editId      = rec._id;
    _qtyUnit     = rec.QtyInputUnit     || 'Kg';
    _machineUnit = rec.MachineInputUnit || 'Kg';

    document.querySelectorAll('#mp_qty_unit_toggle .mp-unit-btn').forEach(b     => b.classList.toggle('active', b.dataset.unit === _qtyUnit));
    document.querySelectorAll('#mp_tomachine_unit_toggle .mp-unit-btn').forEach(b => b.classList.toggle('active', b.dataset.unit === _machineUnit));

    document.getElementById('mp_date').value       = rec.ProcurementDate || '';
    document.getElementById('mp_shift').value      = rec.Shift           || '';
    document.getElementById('mp_qty').value        = rec.QtyInput        || '';
    document.getElementById('mp_visual').value     = rec.VisualCheck     || '';
    document.getElementById('mp_smell').value      = rec.Smell           || '';
    document.getElementById('mp_fat').value        = rec.FatPercentage   || '';
    document.getElementById('mp_snf').value        = rec.SNFPercentage   || '';
    document.getElementById('mp_tomachine').value  = rec.MachineInput    || '';
    document.getElementById('mp_cream').value      = rec.CreamKg         || '';
    document.getElementById('mp_skimmed').value    = rec.SkimmedKg       || '';

    /* Reload types so the saved MilkType is available to select */
    loadProductTypes();
    document.getElementById('mp_type').value = rec.MilkType || '';

    updateQtyCalc();
    updateMachineCalc();
    updateSkimmedCalc();
    updateMarks();
    updateDifference();
    updateLeftOver();

    document.getElementById('mp_saveBtn').textContent = '✏️ Update Record';
    switchSection('date');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ── Save record ─────────────────────────────────────────── */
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
    toast(action === 'ADD' ? '✅ Record saved!' : '✅ Record updated!');

    if (savedRecord) {
      const ok = await sheetsAppend(savedRecord, action);
      if (!ok && isSheetsConfigured()) {
        toast('✅ Saved locally. ⚠️ Google Sheets write failed.', 'error');
      }
    }
  }

  /* ── View record ─────────────────────────────────────────── */
  function viewRecord(id) {
    const rec = loadStore().find(r => r._id === id);
    if (!rec) return;

    function vr(label, val) {
      return `<div class="view-row"><span class="view-label">${label}</span><span class="view-val">${val || '—'}</span></div>`;
    }

    const html = `
      <div style="grid-column:1/-1;">
        <div class="audit-title" style="margin-bottom:10px;">📅 Date &amp; Shift</div>
        ${vr('Date', rec.ProcurementDate)} ${vr('Shift', rec.Shift)}

        <div class="audit-title" style="margin:14px 0 10px;">🥛 Milk Procured</div>
        ${vr('Type', rec.MilkType)}
        ${vr('Quantity', rec.QtyKg + ' Kg / ' + rec.QtyLitre + ' Litres')}
        ${vr('Visual Check', rec.VisualCheck)} ${vr('Smell', rec.Smell)}
        ${vr('Fat %', rec.FatPercentage)} ${vr('SNF %', rec.SNFPercentage)}
        ${vr('Milk Marks', rec.MilkMarks + ' / 10')}
        ${vr('Marks Detail', rec.MarksBreakdown)}

        <div class="audit-title" style="margin:14px 0 10px;">⚙️ Milk To Separator</div>
        ${vr('Milk To Machine', rec.MachineKg + ' Kg / ' + rec.MachineLitre + ' Litres')}
        ${vr('Cream Qty', rec.CreamKg + ' Kg')}
        ${vr('Skimmed Milk', rec.SkimmedKg + ' Kg / ' + rec.SkimmedLitre + ' Litres')}
        ${vr('Difference', Math.abs(rec.DifferenceKg) + ' Kg — ' + rec.DifferenceStatus)}

        <div class="audit-title" style="margin:14px 0 10px;">🪣 Left Over Full Cream Milk</div>
        ${vr('Left Over (Kg)',     rec.LeftOverKg    + ' Kg')}
        ${vr('Left Over (Litres)', rec.LeftOverLitre + ' Litres')}

        <div class="audit-section" style="margin-top:14px;">
          <div class="audit-title">📋 Audit Information</div>
          ${vr('Created By', rec.CreatedBy)} ${vr('Created On', rec.CreatedDateTime)}
          ${vr('Updated By', rec.UpdatedBy || '—')} ${vr('Updated On', rec.UpdatedDateTime || '—')}
        </div>
      </div>`;

    document.getElementById('mp_viewBody').innerHTML = html;
    document.getElementById('mp_viewModal').classList.remove('hidden');
  }

  /* ── Delete record ───────────────────────────────────────── */
  function confirmDelete(id) {
    _deleteId = id;
    document.getElementById('mp_deleteModal').classList.remove('hidden');
  }
  function doDelete() {
    const store = loadStore();
    const idx   = store.findIndex(r => r._id === _deleteId);
    if (idx > -1) auditDelete(store[idx]);
    saveStore(store);
    _deleteId = null;
    document.getElementById('mp_deleteModal').classList.add('hidden');
    renderTable();
    toast('🗑️ Record deleted.');
  }

  /* ── Marks badge helper ──────────────────────────────────── */
  function marksBadge(m) {
    m = parseInt(m) || 0;
    const cls = m >= 8 ? 'marks-high' : m >= 6 ? 'marks-mid' : m > 0 ? 'marks-low' : 'marks-zero';
    return `<span class="marks-badge ${cls}">${m}/10</span>`;
  }

  /* ── Render table ────────────────────────────────────────── */
  function renderTable(q) {
    const store = loadStore().filter(r => !r.isDeleted);
    const tbody = document.getElementById('mp_tbody');
    let rows = store;

    if (q) {
      const lq = q.toLowerCase();
      rows = store.filter(r => Object.values(r).some(v => String(v).toLowerCase().includes(lq)));
    }

    if (!rows.length) {
      tbody.innerHTML = '<tr class="empty-row"><td colspan="8">No records yet.</td></tr>';
      return;
    }

    tbody.innerHTML = rows.map((r, i) => `
      <tr>
        <td>${i + 1}</td>
        <td><strong>${r.ProcurementDate}</strong></td>
        <td>${r.Shift}</td>
        <td>${r.MilkType}</td>
        <td>${r.QtyKg}</td>
        <td>${marksBadge(r.MilkMarks)}</td>
        <td>${r.LeftOverKg}</td>
        <td>
          <div class="action-btns">
            <button class="btn-view"   onclick="MilkProcurementApp.view('${r._id}')" title="View">👁️</button>
            <button class="btn-edit"   onclick="MilkProcurementApp.edit('${r._id}')" title="Edit">✏️</button>
            <button class="btn-delete" onclick="MilkProcurementApp.del('${r._id}')"  title="Delete">🗑️</button>
          </div>
        </td>
      </tr>`).join('');
  }

  /* ── Init ────────────────────────────────────────────────── */
  function init(user) {
    currentUser = user;

    /* FIX 1 — Load product types filtered by "MilkType" category */
    loadProductTypes();
    clearForm();
    renderTable();

    /* FIX 1 — Re-load dropdown whenever Masters product data changes
       (storage event fires in other tabs; same-tab changes call
        loadProductTypes() directly after any save in masters.js) */
    window.addEventListener('storage', function (e) {
      if (e.key === 'gmp_product') loadProductTypes();
    });

    /* Section tab switching */
    document.getElementById('mpSectionTabs').addEventListener('click', function (e) {
      const btn = e.target.closest('.mp-sec-btn');
      if (btn) switchSection(btn.dataset.sec);
    });

    /* Qty unit toggles */
    document.getElementById('mp_qty_unit_toggle').addEventListener('click', function (e) {
      const btn = e.target.closest('.mp-unit-btn');
      if (!btn) return;
      _qtyUnit = btn.dataset.unit;
      document.querySelectorAll('#mp_qty_unit_toggle .mp-unit-btn').forEach(b => b.classList.toggle('active', b === btn));
      updateQtyCalc();
    });
    document.getElementById('mp_tomachine_unit_toggle').addEventListener('click', function (e) {
      const btn = e.target.closest('.mp-unit-btn');
      if (!btn) return;
      _machineUnit = btn.dataset.unit;
      document.querySelectorAll('#mp_tomachine_unit_toggle .mp-unit-btn').forEach(b => b.classList.toggle('active', b === btn));
      updateMachineCalc();
    });

    /* Live calculations */
    document.getElementById('mp_qty').addEventListener('input', updateQtyCalc);
    document.getElementById('mp_fat').addEventListener('input', updateMarks);
    document.getElementById('mp_snf').addEventListener('input', updateMarks);
    document.getElementById('mp_visual').addEventListener('change', updateMarks);
    document.getElementById('mp_smell').addEventListener('change', updateMarks);
    document.getElementById('mp_tomachine').addEventListener('input', updateMachineCalc);
    document.getElementById('mp_cream').addEventListener('input', updateDifference);
    document.getElementById('mp_skimmed').addEventListener('input', function () {
      updateSkimmedCalc();
      updateDifference();
    });

    /* Save & Clear */
    document.getElementById('mp_saveBtn').addEventListener('click', saveRecord);
    document.getElementById('mp_clearBtn').addEventListener('click', clearForm);

    /* Search */
    document.getElementById('mp_search').addEventListener('input', function () {
      renderTable(this.value);
    });

    /* View modal */
    document.getElementById('mp_viewClose').addEventListener('click',    () => document.getElementById('mp_viewModal').classList.add('hidden'));
    document.getElementById('mp_viewCloseBtn').addEventListener('click', () => document.getElementById('mp_viewModal').classList.add('hidden'));
    document.getElementById('mp_viewModal').addEventListener('click',    e  => { if (e.target.id === 'mp_viewModal') document.getElementById('mp_viewModal').classList.add('hidden'); });

    /* Delete modal */
    document.getElementById('mp_deleteConfirmBtn').addEventListener('click', doDelete);
    document.getElementById('mp_deleteCancelBtn').addEventListener('click',  () => { _deleteId = null; document.getElementById('mp_deleteModal').classList.add('hidden'); });
    document.getElementById('mp_deleteModal').addEventListener('click',      e  => { if (e.target.id === 'mp_deleteModal') document.getElementById('mp_deleteModal').classList.add('hidden'); });

    /* ESC */
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        document.getElementById('mp_viewModal').classList.add('hidden');
        document.getElementById('mp_deleteModal').classList.add('hidden');
      }
    });
  }

  /* ── Public API ──────────────────────────────────────────── */
  return {
    init,
    view: viewRecord,
    edit(id) {
      const rec = loadStore().find(r => r._id === id);
      if (rec) populateForm(rec);
    },
    del: confirmDelete,
    /* Expose so masters.js can trigger a refresh after saving products */
    refreshTypes: loadProductTypes,
  };

})();
