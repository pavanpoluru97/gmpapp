/**
 * ================================================================
 * GoldenDairyProducts — Inventory Module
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
 *   5. Deploy → Manage Deployments → Edit → New Version → Deploy
 *
 * SHEETS READ (no new sheets created):
 *   - "Raw Material Master"       → list of raw materials + units
 *   - "Milk Procurement"          → raw material receipts
 *   - "ManufacturingProduction"   → raw material consumption
 *
 * SHEET NAMES used (must match exactly):
 *   Raw Material Master
 *   Milk Procurement
 *   ManufacturingProduction
 * ================================================================
 */


/* ================================================================
   1. GET RAW MATERIAL LIST FOR INVENTORY DROPDOWN / GRID
   Returns all active, non-deleted raw materials with name + unit.
   Called via: ?action=getInventoryRawMaterials
================================================================ */
function getInventoryRawMaterials() {
  var ss    = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Raw Material Master');

  if (!sheet || sheet.getLastRow() < 2) return [];

  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var rawRows = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();

  var nameIdx    = headers.indexOf('ItemName');
  var unitIdx    = headers.indexOf('Unit');
  var codeIdx    = headers.indexOf('ItemCode');
  var statusIdx  = headers.indexOf('Status');
  var deletedIdx = headers.indexOf('isDeleted');

  if (nameIdx < 0) return [];

  var result = [];
  rawRows.forEach(function (row) {
    var name    = String(row[nameIdx]    || '').trim();
    var status  = statusIdx  >= 0 ? String(row[statusIdx]  || '').trim().toUpperCase() : 'ACTIVE';
    var deleted = deletedIdx >= 0 ? row[deletedIdx] : false;

    if (!name) return;
    if (deleted === true || deleted === 'TRUE' || deleted === 1) return;
    if (status !== 'ACTIVE') return;

    result.push({
      name:     name,
      unit:     unitIdx >= 0 ? String(row[unitIdx]  || '').trim() : '',
      itemCode: codeIdx >= 0 ? String(row[codeIdx]  || '').trim() : '',
    });
  });

  /* Sort alphabetically */
  result.sort(function (a, b) { return a.name.localeCompare(b.name); });
  return result;
}


/* ================================================================
   2. CALCULATE INVENTORY AS OF A GIVEN DATE & TIME (server-side)

   Formula per raw material:
     Available = Σ Received (receipt DateTime <= asOfDT)
               − Σ Consumed (manufacturing DateTime <= asOfDT)

   Receipt source:
     "Milk Procurement" sheet — fields:
       ProcurementDate (YYYY-MM-DD or Date), QtyKg, MilkType,
       CreamKg, SkimmedKg, isDeleted

   Consumption source:
     "ManufacturingProduction" sheet — fields:
       DateTime (YYYY-MM-DDTHH:mm or Date),
       RawMaterialUsed (JSON array of names),
       RawMaterialQuantity (JSON array of numbers),
       isDeleted

   Called via:
     ?action=getInventory&asOfDate=YYYY-MM-DD&asOfTime=HH:MM&queriedBy=Name
================================================================ */
function getInventory(e) {
  var params    = e.parameter;
  var asOfDate  = String(params.asOfDate  || '').trim();   /* YYYY-MM-DD */
  var asOfTime  = String(params.asOfTime  || '').trim();   /* HH:MM      */
  var queriedBy = String(params.queriedBy || '').trim();

  if (!asOfDate || !asOfTime) {
    return { error: 'asOfDate and asOfTime are required.' };
  }

  /* Build asOf timestamp */
  var tp    = asOfTime.split(':');
  var dp    = asOfDate.split('-');
  var asOfDT = new Date(
    parseInt(dp[0], 10),
    parseInt(dp[1], 10) - 1,
    parseInt(dp[2], 10),
    parseInt(tp[0] || 0, 10),
    parseInt(tp[1] || 0, 10),
    0
  );

  if (isNaN(asOfDT.getTime())) {
    return { error: 'Invalid asOfDate or asOfTime.' };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();

  /* ── Step 1: Load Raw Material Master → build inventory map ── */
  var invMap = {};   /* key = ItemName.trim().toUpperCase() → {name, unit, itemCode, received, consumed} */

  var rmSheet = ss.getSheetByName('Raw Material Master');
  if (rmSheet && rmSheet.getLastRow() > 1) {
    var rmHeaders = rmSheet.getRange(1, 1, 1, rmSheet.getLastColumn()).getValues()[0];
    var rmRows    = rmSheet.getRange(2, 1, rmSheet.getLastRow() - 1, rmSheet.getLastColumn()).getValues();

    var rmNameIdx    = rmHeaders.indexOf('ItemName');
    var rmUnitIdx    = rmHeaders.indexOf('Unit');
    var rmCodeIdx    = rmHeaders.indexOf('ItemCode');
    var rmStatusIdx  = rmHeaders.indexOf('Status');
    var rmDeletedIdx = rmHeaders.indexOf('isDeleted');

    rmRows.forEach(function (row) {
      if (rmNameIdx < 0) return;
      var name    = String(row[rmNameIdx]    || '').trim();
      var status  = rmStatusIdx  >= 0 ? String(row[rmStatusIdx]  || '').trim().toUpperCase() : 'ACTIVE';
      var deleted = rmDeletedIdx >= 0 ? row[rmDeletedIdx] : false;

      if (!name) return;
      if (deleted === true || deleted === 'TRUE' || deleted === 1) return;
      if (status !== 'ACTIVE') return;

      var key = name.toUpperCase();
      invMap[key] = {
        name:     name,
        unit:     rmUnitIdx >= 0 ? String(row[rmUnitIdx] || '').trim() : '',
        itemCode: rmCodeIdx >= 0 ? String(row[rmCodeIdx] || '').trim() : '',
        received: 0,
        consumed: 0,
      };
    });
  }

  /* ── Step 2: Add receipts from Milk Procurement ── */
  var mpSheet = ss.getSheetByName('Milk Procurement');
  if (mpSheet && mpSheet.getLastRow() > 1) {
    var mpHeaders = mpSheet.getRange(1, 1, 1, mpSheet.getLastColumn()).getValues()[0];
    var mpRows    = mpSheet.getRange(2, 1, mpSheet.getLastRow() - 1, mpSheet.getLastColumn()).getValues();

    var mpDateIdx     = mpHeaders.indexOf('ProcurementDate');
    var mpQtyKgIdx    = mpHeaders.indexOf('QtyKg');
    var mpMilkTypeIdx = mpHeaders.indexOf('MilkType');
    var mpCreamIdx    = mpHeaders.indexOf('CreamKg');
    var mpSkimIdx     = mpHeaders.indexOf('SkimmedKg');
    var mpDeletedIdx  = mpHeaders.indexOf('isDeleted');

    mpRows.forEach(function (row) {
      var deleted = mpDeletedIdx >= 0 ? row[mpDeletedIdx] : false;
      if (deleted === true || deleted === 'TRUE' || deleted === 1) return;

      /* ProcurementDate is date-only; treat as 00:00 of that day */
      var dateCell = mpDateIdx >= 0 ? row[mpDateIdx] : '';
      var rowDT    = invParseCellDate(dateCell);
      if (!rowDT || rowDT > asOfDT) return;

      /* Add milk qty under MilkType name */
      var milkType = mpMilkTypeIdx >= 0 ? String(row[mpMilkTypeIdx] || '').trim() : '';
      var qtyKg    = mpQtyKgIdx    >= 0 ? parseFloat(row[mpQtyKgIdx])    || 0 : 0;

      if (milkType && qtyKg > 0) {
        var key = milkType.toUpperCase();
        if (!invMap[key]) {
          invMap[key] = { name: milkType, unit: 'Kg', itemCode: '', received: 0, consumed: 0 };
        }
        invMap[key].received += qtyKg;
      }

      /* Credit Cream separately if tracked */
      var creamKg = mpCreamIdx >= 0 ? parseFloat(row[mpCreamIdx]) || 0 : 0;
      if (creamKg > 0) {
        var cKey = 'CREAM';
        if (!invMap[cKey]) {
          invMap[cKey] = { name: 'Cream', unit: 'Kg', itemCode: '', received: 0, consumed: 0 };
        }
        invMap[cKey].received += creamKg;
      }

      /* Credit Skimmed Milk separately if tracked */
      var skimKg = mpSkimIdx >= 0 ? parseFloat(row[mpSkimIdx]) || 0 : 0;
      if (skimKg > 0) {
        var sKey = 'SKIMMED MILK';
        if (!invMap[sKey]) {
          invMap[sKey] = { name: 'Skimmed Milk', unit: 'Kg', itemCode: '', received: 0, consumed: 0 };
        }
        invMap[sKey].received += skimKg;
      }
    });
  }

  /* ── Step 3: Deduct consumption from ManufacturingProduction ── */
  var mfgSheet = ss.getSheetByName('ManufacturingProduction');
  if (mfgSheet && mfgSheet.getLastRow() > 1) {
    var mfgHeaders = mfgSheet.getRange(1, 1, 1, mfgSheet.getLastColumn()).getValues()[0];
    var mfgRows    = mfgSheet.getRange(2, 1, mfgSheet.getLastRow() - 1, mfgSheet.getLastColumn()).getValues();

    var mfgDTIdx      = mfgHeaders.indexOf('DateTime');
    var mfgRmNameIdx  = mfgHeaders.indexOf('RawMaterialUsed');
    var mfgRmQtyIdx   = mfgHeaders.indexOf('RawMaterialQuantity');
    var mfgDeletedIdx = mfgHeaders.indexOf('isDeleted');

    mfgRows.forEach(function (row) {
      var deleted = mfgDeletedIdx >= 0 ? row[mfgDeletedIdx] : false;
      if (deleted === true || deleted === 'TRUE' || deleted === 1) return;

      var dtCell = mfgDTIdx >= 0 ? row[mfgDTIdx] : '';
      var rowDT  = invParseCellDateTime(dtCell);
      if (!rowDT || rowDT > asOfDT) return;

      /* Parse JSON arrays */
      var rmNamesRaw = mfgRmNameIdx  >= 0 ? row[mfgRmNameIdx]  : '';
      var rmQtysRaw  = mfgRmQtyIdx   >= 0 ? row[mfgRmQtyIdx]   : '';

      var rmNames = [], rmQtys = [];
      try { rmNames = JSON.parse(String(rmNamesRaw || '[]')); } catch (err) { return; }
      try { rmQtys  = JSON.parse(String(rmQtysRaw  || '[]')); } catch (err) { return; }

      if (!Array.isArray(rmNames) || !Array.isArray(rmQtys)) return;

      for (var i = 0; i < rmNames.length; i++) {
        var name = String(rmNames[i] || '').trim();
        if (!name) continue;
        var qty  = parseFloat(rmQtys[i]) || 0;
        var key  = name.toUpperCase();

        if (!invMap[key]) {
          /* Material used in manufacturing but missing from master — track anyway */
          invMap[key] = { name: name, unit: '', itemCode: '', received: 0, consumed: 0 };
        }
        invMap[key].consumed += qty;
      }
    });
  }

  /* ── Step 4: Build result array ── */
  var inventory = [];
  var keys = Object.keys(invMap);
  keys.forEach(function (key) {
    var item = invMap[key];
    var available = Math.round((item.received - item.consumed) * 1000) / 1000;
    inventory.push({
      name:      item.name,
      unit:      item.unit,
      itemCode:  item.itemCode,
      received:  Math.round(item.received * 1000) / 1000,
      consumed:  Math.round(item.consumed * 1000) / 1000,
      available: available,
    });
  });

  /* Sort alphabetically by name */
  inventory.sort(function (a, b) { return a.name.localeCompare(b.name); });

  /* Format as-of for display */
  var asOfDisplay = invFormatAsOf(asOfDate, asOfTime);

  return {
    inventory:  inventory,
    asOf:       asOfDisplay,
    queriedBy:  queriedBy,
    calculatedAt: new Date().toISOString(),
  };
}


/* ================================================================
   HELPERS (inventory-specific, prefixed with "inv" to avoid
   collisions with any existing helper functions in your script)
================================================================ */

/**
 * Parse a Sheets cell that can be a JS Date or a datetime string.
 * Handles: JS Date, "YYYY-MM-DDTHH:mm", "YYYY-MM-DD HH:mm:ss"
 * Returns a JS Date object or null.
 */
function invParseCellDateTime(cell) {
  if (cell instanceof Date && !isNaN(cell.getTime())) return cell;
  if (typeof cell === 'string' && cell.trim() !== '') {
    var s = cell.trim();
    var m1 = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (m1) return new Date(+m1[1], +m1[2]-1, +m1[3], +m1[4], +m1[5], 0);
    var m2 = s.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/);
    if (m2) return new Date(+m2[1], +m2[2]-1, +m2[3], +m2[4], +m2[5], 0);
  }
  return null;
}

/**
 * Parse a Sheets cell that is a date only (YYYY-MM-DD or Date object).
 * Returns a Date set to 00:00:00 or null.
 */
function invParseCellDate(cell) {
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
function invFormatAsOf(dateStr, timeStr) {
  var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  var dp  = dateStr.split('-');
  var mon = months[parseInt(dp[1], 10) - 1] || dp[1];
  var tp  = timeStr.split(':');
  var h   = parseInt(tp[0], 10);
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

    // ── Inventory module ───────────────────────────────────────
    if (action === 'getInventoryRawMaterials') return corsOutput(getInventoryRawMaterials());
    if (action === 'getInventory')             return corsOutput(getInventory(e));

   ─────────────────────────────────────────────────────────────────

   NOTES:
   - corsOutput() is the existing helper already in your script
     that wraps the JSON response with CORS headers.
   - No new sheet tabs are created — all data is read from
     existing sheets: Raw Material Master, Milk Procurement,
     ManufacturingProduction.
   - After adding the routing lines, deploy a new version:
     Deploy → Manage Deployments → Edit → New Version → Deploy
================================================================ */
