/**
 * ================================================================
 * GoldenDairyProducts — Product Availability Module
 * ADDITIONS to your existing appsscript.gs
 *
 * INSTRUCTIONS:
 *   1. Open your Google Sheet → Extensions → Apps Script
 *   2. ADD the functions below AFTER all your existing code
 *      (do NOT delete or change any existing functions)
 *   3. Inside your existing doGet() function, BEFORE the final
 *      "Unknown action" return, paste the routing block shown
 *      at the bottom of this file.
 *   4. Save (Ctrl+S)
 *   5. Run setupProductAvailabilityAuditSheet() ONCE from the editor.
 *   6. Deploy → Manage Deployments → Edit → New Version → Deploy
 * ================================================================
 */


/* ================================================================
   1. SHEET SETUP — ProductAvailabilityAudit
   Run ONCE. Safe to re-run (idempotent).
================================================================ */
function setupProductAvailabilityAuditSheet() {
  var ss         = SpreadsheetApp.getActiveSpreadsheet();
  var SHEET_NAME = 'ProductAvailabilityAudit';

  var sheet = ss.getSheetByName(SHEET_NAME);
  if (sheet) {
    SpreadsheetApp.getUi().alert('Sheet "' + SHEET_NAME + '" already exists. No changes made.');
    return;
  }

  sheet = ss.insertSheet(SHEET_NAME);

  var COLUMNS = [
    'QueryTimestamp',   //  1 — ISO timestamp when query was made
    'QueriedBy',        //  2 — user name from session
    'ProductName',      //  3 — product queried
    'AsOfDate',         //  4 — YYYY-MM-DD
    'AsOfTime',         //  5 — HH:MM
    'AsOfDisplay',      //  6 — e.g. "01-Jun-2026 10:30 AM"
    'TotalManufactured',//  7 — sum of yield qty up to AsOf
    'TotalSold',        //  8 — sum of sales qty up to AsOf
    'AvailableStock',   //  9 — Manufactured - Sold
    'Unit',             // 10 — unit of measure
  ];

  sheet.getRange(1, 1, 1, COLUMNS.length).setValues([COLUMNS]);
  sheet.getRange(1, 1, 1, COLUMNS.length)
    .setBackground('#E8671A')
    .setFontColor('#ffffff')
    .setFontWeight('bold')
    .setFontSize(11);
  sheet.setFrozenRows(1);
  sheet.autoResizeColumns(1, COLUMNS.length);

  Logger.log('Sheet "' + SHEET_NAME + '" created with ' + COLUMNS.length + ' columns.');
  SpreadsheetApp.getUi().alert('Sheet "ProductAvailabilityAudit" created successfully!');
}


/* ================================================================
   2. GET PRODUCTS FOR AVAILABILITY DROPDOWN
   Filters: Active, not deleted, UPPER(Category) <> 'MILKTYPE'
   Called via: ?action=getAvailabilityProducts
================================================================ */
function getAvailabilityProducts() {
  var ss    = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Product Master');

  if (!sheet || sheet.getLastRow() < 2) return [];

  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var rawRows = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();

  var nameIdx    = headers.indexOf('ProductName');
  var catIdx     = headers.indexOf('Category');
  var statusIdx  = headers.indexOf('Status');
  var deletedIdx = headers.indexOf('isDeleted');

  if (nameIdx < 0) return [];

  var products = [];
  rawRows.forEach(function (row) {
    var name    = String(row[nameIdx]    || '').trim();
    var cat     = catIdx     >= 0 ? String(row[catIdx]     || '').trim().toUpperCase() : '';
    var status  = statusIdx  >= 0 ? String(row[statusIdx]  || '').trim().toUpperCase() : 'ACTIVE';
    var deleted = deletedIdx >= 0 ? row[deletedIdx] : false;

    if (name && cat !== 'MILKTYPE' && status === 'ACTIVE' && !deleted) {
      products.push({ name: name });
    }
  });

  return products;
}


/* ================================================================
   3. CALCULATE PRODUCT AVAILABILITY (server-side)
   Reads ManufacturingProduction + Sales sheets.
   Aggregates quantities up to asOfDate + asOfTime.
   Writes one audit row to ProductAvailabilityAudit.
   Called via: ?action=getProductAvailability&product=X&asOfDate=YYYY-MM-DD&asOfTime=HH:MM&queriedBy=Name
================================================================ */
function getProductAvailability(e) {
  var params     = e.parameter;
  var product    = String(params.product   || '').trim();
  var asOfDate   = String(params.asOfDate  || '').trim();   /* YYYY-MM-DD */
  var asOfTime   = String(params.asOfTime  || '').trim();   /* HH:MM      */
  var queriedBy  = String(params.queriedBy || '').trim();

  if (!product || !asOfDate || !asOfTime) {
    return { error: 'product, asOfDate and asOfTime are required.' };
  }

  /* Build asOf Date object */
  var tParts = asOfTime.split(':');
  var dParts = asOfDate.split('-');
  var asOfDT = new Date(
    parseInt(dParts[0], 10),
    parseInt(dParts[1], 10) - 1,
    parseInt(dParts[2], 10),
    parseInt(tParts[0] || 0, 10),
    parseInt(tParts[1] || 0, 10),
    0
  );

  if (isNaN(asOfDT.getTime())) {
    return { error: 'Invalid asOfDate or asOfTime.' };
  }

  var productUpper = product.toUpperCase();
  var ss           = SpreadsheetApp.getActiveSpreadsheet();
  var unit         = '';

  /* ── Sum Manufacturing ──────────────────────────────────────── */
  var mfgTotal = 0;

  var mfgSheet = ss.getSheetByName('ManufacturingProduction');
  if (mfgSheet && mfgSheet.getLastRow() > 1) {
    var mfgHeaders = mfgSheet.getRange(1, 1, 1, mfgSheet.getLastColumn()).getValues()[0];
    var mfgRows    = mfgSheet.getRange(2, 1, mfgSheet.getLastRow() - 1, mfgSheet.getLastColumn()).getValues();

    var mProdIdx    = mfgHeaders.indexOf('ProductName');
    var mDTIdx      = mfgHeaders.indexOf('DateTime');         /* "YYYY-MM-DDTHH:mm" stored by frontend */
    var mYieldIdx   = mfgHeaders.indexOf('YieldQuantity');
    var mUnitIdx    = mfgHeaders.indexOf('YieldUnit');
    var mDelIdx     = mfgHeaders.indexOf('isDeleted');

    mfgRows.forEach(function (row) {
      var rowDel  = mDelIdx  >= 0 ? row[mDelIdx]  : false;
      if (rowDel === true || rowDel === 'TRUE' || rowDel === 1) return;

      var rowProd = mProdIdx >= 0 ? String(row[mProdIdx] || '').trim().toUpperCase() : '';
      if (rowProd !== productUpper) return;

      /* Parse DateTime cell */
      var dtCell = mDTIdx >= 0 ? row[mDTIdx] : '';
      var rowDT  = parseCellDateTime(dtCell);
      if (!rowDT || rowDT > asOfDT) return;

      var qty = mYieldIdx >= 0 ? parseFloat(row[mYieldIdx]) || 0 : 0;
      mfgTotal += qty;

      if (!unit && mUnitIdx >= 0 && row[mUnitIdx]) {
        unit = String(row[mUnitIdx]).trim();
      }
    });
  }

  /* ── Sum Sales ──────────────────────────────────────────────── */
  var salesTotal = 0;

  var salesSheet = ss.getSheetByName('Sales');
  if (salesSheet && salesSheet.getLastRow() > 1) {
    var sHeaders = salesSheet.getRange(1, 1, 1, salesSheet.getLastColumn()).getValues()[0];
    var sRows    = salesSheet.getRange(2, 1, salesSheet.getLastRow() - 1, salesSheet.getLastColumn()).getValues();

    var sProdIdx   = sHeaders.indexOf('ProductName');
    var sDateIdx   = sHeaders.indexOf('Date');                /* "YYYY-MM-DD" */
    var sQtyIdx    = sHeaders.indexOf('EnteredQuantity');
    var sUnitIdx   = sHeaders.indexOf('EnteredUnit');
    var sDelIdx    = sHeaders.indexOf('isDeleted');

    sRows.forEach(function (row) {
      var rowDel = sDelIdx >= 0 ? row[sDelIdx] : false;
      if (rowDel === true || rowDel === 'TRUE' || rowDel === 1) return;

      var rowProd = sProdIdx >= 0 ? String(row[sProdIdx] || '').trim().toUpperCase() : '';
      if (rowProd !== productUpper) return;

      /* Sales has Date only — treat as start-of-day (00:00).
         Include if saleDayStart <= asOfDT */
      var dateCell = sDateIdx >= 0 ? row[sDateIdx] : '';
      var saleDay  = parseCellDate(dateCell);
      if (!saleDay || saleDay > asOfDT) return;

      var qty = sQtyIdx >= 0 ? parseFloat(row[sQtyIdx]) || 0 : 0;
      salesTotal += qty;

      if (!unit && sUnitIdx >= 0 && row[sUnitIdx]) {
        unit = String(row[sUnitIdx]).trim();
      }
    });
  }

  /* ── Calculate available ── */
  var available = Math.round((mfgTotal - salesTotal) * 1000) / 1000;
  mfgTotal      = Math.round(mfgTotal   * 1000) / 1000;
  salesTotal    = Math.round(salesTotal * 1000) / 1000;

  /* ── Format asOf for display ── */
  var asOfDisplay = formatAsOfDisplay(asOfDate, asOfTime);

  /* ── Write audit row ── */
  writeAvailabilityAuditRow(queriedBy, product, asOfDate, asOfTime, asOfDisplay, mfgTotal, salesTotal, available, unit);

  return {
    product:   product,
    asOf:      asOfDisplay,
    mfgQty:    mfgTotal,
    soldQty:   salesTotal,
    available: available,
    unit:      unit,
  };
}


/* ================================================================
   4. WRITE AUDIT ROW (also callable standalone for localStorage fallback)
   Called via: ?action=writeAvailabilityAudit&data=JSON
================================================================ */
function writeAvailabilityAudit(e) {
  try {
    var d = JSON.parse(decodeURIComponent(e.parameter.data || '{}'));
    writeAvailabilityAuditRow(
      d.queriedBy || '',
      d.product   || '',
      d.asOfDate  || '',
      d.asOfTime  || '',
      d.asOf      || '',
      parseFloat(d.mfgQty)    || 0,
      parseFloat(d.soldQty)   || 0,
      parseFloat(d.available) || 0,
      d.unit      || ''
    );
    return { status: 'ok' };
  } catch (err) {
    return { error: err.message };
  }
}

function writeAvailabilityAuditRow(queriedBy, product, asOfDate, asOfTime, asOfDisplay, mfgQty, soldQty, available, unit) {
  try {
    var ss         = SpreadsheetApp.getActiveSpreadsheet();
    var SHEET_NAME = 'ProductAvailabilityAudit';
    var sheet      = ss.getSheetByName(SHEET_NAME);

    /* Auto-create if somehow missing */
    if (!sheet) {
      setupProductAvailabilityAuditSheet();
      sheet = ss.getSheetByName(SHEET_NAME);
    }

    sheet.appendRow([
      new Date().toISOString(),  // QueryTimestamp
      queriedBy,                 // QueriedBy
      product,                   // ProductName
      asOfDate,                  // AsOfDate
      asOfTime,                  // AsOfTime
      asOfDisplay,               // AsOfDisplay
      mfgQty,                    // TotalManufactured
      soldQty,                   // TotalSold
      available,                 // AvailableStock
      unit,                      // Unit
    ]);
  } catch (err) {
    Logger.log('writeAvailabilityAuditRow error: ' + err.message);
  }
}


/* ================================================================
   HELPERS
================================================================ */

/**
 * Parse a Google Sheets cell that can be:
 *   - a JS Date object (Sheets DateTime cell)
 *   - a string "YYYY-MM-DDTHH:mm" (stored by frontend)
 *   - a string "YYYY-MM-DD HH:mm:ss"
 * Returns a JS Date or null.
 */
function parseCellDateTime(cell) {
  if (cell instanceof Date && !isNaN(cell.getTime())) return cell;
  if (typeof cell === 'string' && cell.trim() !== '') {
    var s = cell.trim();
    /* "YYYY-MM-DDTHH:mm" or "YYYY-MM-DDTHH:mm:ss" */
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (m) return new Date(+m[1], +m[2]-1, +m[3], +m[4], +m[5], 0);
    /* "YYYY-MM-DD HH:mm:ss" */
    var m2 = s.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/);
    if (m2) return new Date(+m2[1], +m2[2]-1, +m2[3], +m2[4], +m2[5], 0);
  }
  return null;
}

/**
 * Parse a Google Sheets cell that is a date only (YYYY-MM-DD or Date object).
 * Returns a Date set to 00:00:00 of that day or null.
 */
function parseCellDate(cell) {
  if (cell instanceof Date && !isNaN(cell.getTime())) {
    return new Date(cell.getFullYear(), cell.getMonth(), cell.getDate(), 0, 0, 0);
  }
  if (typeof cell === 'string' && cell.trim() !== '') {
    var m = cell.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(+m[1], +m[2]-1, +m[3], 0, 0, 0);
  }
  return null;
}

/**
 * Format "YYYY-MM-DD" + "HH:MM" → "DD-Mon-YYYY H:MM AM/PM"
 */
function formatAsOfDisplay(dateStr, timeStr) {
  var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  var dp = dateStr.split('-');
  var mon = months[parseInt(dp[1], 10) - 1] || dp[1];
  var tp = timeStr.split(':');
  var h  = parseInt(tp[0], 10);
  var ampm = h >= 12 ? 'PM' : 'AM';
  var h12  = h % 12 || 12;
  return dp[2] + '-' + mon + '-' + dp[0] + ' ' + h12 + ':' + (tp[1] || '00') + ' ' + ampm;
}


/* ================================================================
   ROUTING BLOCK
   ──────────────────────────────────────────────────────────────
   ADD these lines inside your existing doGet() function,
   BEFORE the final "Unknown action" return statement.

   ─────────────────────────────────────────────────────────────────

    // ── Product Availability module ────────────────────────────
    if (action === 'getAvailabilityProducts') return corsOutput(getAvailabilityProducts());
    if (action === 'getProductAvailability')  return corsOutput(getProductAvailability(e));
    if (action === 'writeAvailabilityAudit')  return corsOutput(writeAvailabilityAudit(e));

   ─────────────────────────────────────────────────────────────────
================================================================ */
