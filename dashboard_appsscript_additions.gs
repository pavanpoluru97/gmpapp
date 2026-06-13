/**
 * ================================================================
 * GoldenDairyProducts — Dashboard Module
 * ADDITIONS to your existing appsscript.gs
 *
 * READ-ONLY analytical module. Adds ONE server-side action:
 *      action === 'getDashboardData'
 *
 * It reads every relevant sheet ONCE, applies the date filters
 * server-side, and returns compact pre-aggregated JSON so the
 * browser never has to download or crunch raw rows. This keeps the
 * dashboard fast even with large datasets (Performance Requirements).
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
 * NOTE: No setup function is needed — the dashboard only READS
 *       sheets that the other modules already create.
 * ================================================================
 */


/* ================================================================
   MAIN ENTRY — getDashboardData(e)

   Query params (all optional):
     fromDate   YYYY-MM-DD   range start (inclusive) for transactions
     toDate     YYYY-MM-DD   range end   (inclusive) for transactions
     asOnDate   YYYY-MM-DD   snapshot date for Inventory (defaults toDate/today)
     asOnTime   HH:MM        snapshot time for Inventory (defaults 23:59)

   Returns a single object — see the keys assembled at the bottom.
================================================================ */
function getDashboardData(e) {
  var p        = (e && e.parameter) ? e.parameter : {};
  var fromDate = String(p.fromDate || '').trim();   /* '' = no lower bound */
  var toDate   = String(p.toDate   || '').trim();   /* '' = no upper bound */
  var asOnDate = String(p.asOnDate || '').trim();
  var asOnTime = String(p.asOnTime || '').trim() || '23:59';

  /* As-On snapshot defaults to toDate, else today */
  if (!asOnDate) asOnDate = toDate || dashTodayStr_();

  var ss = SpreadsheetApp.getActiveSpreadsheet();

  /* ── In-range predicate on a YYYY-MM-DD string ── */
  function inRange(ds) {
    if (!ds) return false;
    if (fromDate && ds < fromDate) return false;
    if (toDate   && ds > toDate)   return false;
    return true;
  }

  /* ════════════════════════════════════════════════════════════
     SALES  →  KPIs + Section 2 (product-wise qty / amount / txns)
  ════════════════════════════════════════════════════════════ */
  var totalSales = 0, totalCash = 0, totalUpi = 0;
  var salesQtyMap = {}, salesAmtMap = {}, salesTxnMap = {};

  var salesSheet = ss.getSheetByName('Sales');
  if (salesSheet && salesSheet.getLastRow() > 1) {
    var sH = salesSheet.getRange(1, 1, 1, salesSheet.getLastColumn()).getValues()[0];
    var sR = salesSheet.getRange(2, 1, salesSheet.getLastRow() - 1, salesSheet.getLastColumn()).getValues();

    var sDateIdx = sH.indexOf('Date');
    var sNameIdx = sH.indexOf('ProductName');
    var sQtyIdx  = sH.indexOf('EnteredQuantity');
    var sAmtIdx  = sH.indexOf('FinalSalePrice');
    var sPayIdx  = sH.indexOf('PaymentMode');
    var sDelIdx  = sH.indexOf('isDeleted');

    sR.forEach(function (row) {
      if (sDelIdx >= 0 && dashIsDeleted_(row[sDelIdx])) return;
      var ds = dashDateStr_(row[sDateIdx]);
      if (!inRange(ds)) return;

      var name = String(row[sNameIdx] || '').trim() || 'Unknown';
      var qty  = parseFloat(row[sQtyIdx]) || 0;
      var amt  = parseFloat(row[sAmtIdx]) || 0;
      var pay  = String(row[sPayIdx] || '').trim().toUpperCase();

      totalSales += amt;
      if (pay === 'CASH') totalCash += amt;
      else if (pay === 'UPI') totalUpi += amt;

      salesQtyMap[name] = (salesQtyMap[name] || 0) + qty;
      salesAmtMap[name] = (salesAmtMap[name] || 0) + amt;
      salesTxnMap[name] = (salesTxnMap[name] || 0) + 1;
    });
  }

  /* ════════════════════════════════════════════════════════════
     MILK PROCUREMENT  →  KPI + Section 7
  ════════════════════════════════════════════════════════════ */
  var totalMilkKg = 0;
  var milkTypeMap = {};
  var fatSum = 0, snfSum = 0, marksSum = 0, milkRows = 0;
  var gainKg = 0, lossKg = 0, gainCnt = 0, lossCnt = 0, balCnt = 0;

  var mpSheet = ss.getSheetByName('Milk Procurement');
  if (mpSheet && mpSheet.getLastRow() > 1) {
    var mH = mpSheet.getRange(1, 1, 1, mpSheet.getLastColumn()).getValues()[0];
    var mR = mpSheet.getRange(2, 1, mpSheet.getLastRow() - 1, mpSheet.getLastColumn()).getValues();

    var mDateIdx  = mH.indexOf('ProcurementDate');
    var mTypeIdx  = mH.indexOf('MilkType');
    var mKgIdx    = mH.indexOf('QtyKg');
    var mFatIdx   = mH.indexOf('FatPercentage');
    var mSnfIdx   = mH.indexOf('SNFPercentage');
    var mMarksIdx = mH.indexOf('MilkMarks');
    var mDiffIdx  = mH.indexOf('DifferenceKg');
    var mStatIdx  = mH.indexOf('DifferenceStatus');
    var mDelIdx   = mH.indexOf('isDeleted');

    mR.forEach(function (row) {
      if (mDelIdx >= 0 && dashIsDeleted_(row[mDelIdx])) return;
      var ds = dashDateStr_(row[mDateIdx]);
      if (!inRange(ds)) return;

      var type = String(row[mTypeIdx] || '').trim() || 'Unknown';
      var kg   = parseFloat(row[mKgIdx]) || 0;

      totalMilkKg += kg;
      milkTypeMap[type] = (milkTypeMap[type] || 0) + kg;

      fatSum   += parseFloat(row[mFatIdx])   || 0;
      snfSum   += parseFloat(row[mSnfIdx])   || 0;
      marksSum += parseFloat(row[mMarksIdx]) || 0;
      milkRows++;

      var diff = parseFloat(row[mDiffIdx]) || 0;
      var stat = String(row[mStatIdx] || '').trim().toUpperCase();
      if (stat === 'GAIN')      { gainCnt++; gainKg += Math.abs(diff); }
      else if (stat === 'LOSS') { lossCnt++; lossKg += Math.abs(diff); }
      else                      { balCnt++; }
    });
  }

  /* ════════════════════════════════════════════════════════════
     MANUFACTURING  →  KPI + Section 4 (raw material) + Section 5
  ════════════════════════════════════════════════════════════ */
  var totalManufactured = 0, totalRawConsumed = 0;
  var mfgByDateMap = {}, mfgByProductMap = {}, mfgByMonthMap = {};
  var rmByProduct = {};                 /* product -> { material -> qty } */
  var rmConsumedTotals = {};            /* material -> total qty consumed (for days-of-stock) */
  var rmConsumedDays = {};              /* material -> set of distinct dates */

  var mfgSheet = ss.getSheetByName('ManufacturingProduction');
  if (mfgSheet && mfgSheet.getLastRow() > 1) {
    var fH = mfgSheet.getRange(1, 1, 1, mfgSheet.getLastColumn()).getValues()[0];
    var fR = mfgSheet.getRange(2, 1, mfgSheet.getLastRow() - 1, mfgSheet.getLastColumn()).getValues();

    var fDtIdx    = fH.indexOf('DateTime');
    var fNameIdx  = fH.indexOf('ProductName');
    var fYieldIdx = fH.indexOf('YieldQuantity');
    var fRmNIdx   = fH.indexOf('RawMaterialUsed');
    var fRmQIdx   = fH.indexOf('RawMaterialQuantity');
    var fDelIdx   = fH.indexOf('isDeleted');

    fR.forEach(function (row) {
      if (fDelIdx >= 0 && dashIsDeleted_(row[fDelIdx])) return;
      var ds = dashDateStr_(row[fDtIdx]);   /* date part of the DateTime */
      if (!inRange(ds)) return;

      var name  = String(row[fNameIdx] || '').trim() || 'Unknown';
      var yield = parseFloat(row[fYieldIdx]) || 0;

      totalManufactured += yield;
      mfgByDateMap[ds]    = (mfgByDateMap[ds]    || 0) + yield;
      mfgByProductMap[name] = (mfgByProductMap[name] || 0) + yield;
      var mon = ds.slice(0, 7);             /* YYYY-MM */
      mfgByMonthMap[mon]  = (mfgByMonthMap[mon] || 0) + yield;

      /* Raw material consumption — JSON arrays in two columns */
      var names = dashParseArr_(row[fRmNIdx]);
      var qtys  = dashParseArr_(row[fRmQIdx]);
      if (!rmByProduct[name]) rmByProduct[name] = {};
      for (var i = 0; i < names.length; i++) {
        var matName = String(names[i] || '').trim();
        if (!matName) continue;
        var matQty = parseFloat(qtys[i]) || 0;
        rmByProduct[name][matName] = (rmByProduct[name][matName] || 0) + matQty;
        rmConsumedTotals[matName]  = (rmConsumedTotals[matName] || 0) + matQty;
        totalRawConsumed += matQty;
        if (!rmConsumedDays[matName]) rmConsumedDays[matName] = {};
        rmConsumedDays[matName][ds] = true;
      }
    });
  }

  /* ════════════════════════════════════════════════════════════
     ORDERS  →  Section 6
  ════════════════════════════════════════════════════════════ */
  var ordPerDayMap = {}, ordPerProductMap = {};
  var ordTotalValue = 0, ordPending = 0, ordDelivered = 0, ordTotal = 0;
  var orderCustomers = {};   /* distinct customer names from orders */

  var ordSheet = ss.getSheetByName('Orders');
  if (ordSheet && ordSheet.getLastRow() > 1) {
    var oH = ordSheet.getRange(1, 1, 1, ordSheet.getLastColumn()).getValues()[0];
    var oR = ordSheet.getRange(2, 1, ordSheet.getLastRow() - 1, ordSheet.getLastColumn()).getValues();

    var oDateIdx   = oH.indexOf('OrderedDate');
    var oCustIdx   = oH.indexOf('CustomerName');
    var oNamesIdx  = oH.indexOf('ProductNames');
    var oPriceIdx  = oH.indexOf('PriceAccepted');
    var oDelivIdx  = oH.indexOf('DeliveryStatus');
    var oCancelIdx = oH.indexOf('CancelOrder');
    var oDelIdx    = oH.indexOf('isDeleted');

    oR.forEach(function (row) {
      if (oDelIdx >= 0 && dashIsDeleted_(row[oDelIdx])) return;
      var cancelled = oCancelIdx >= 0 &&
        String(row[oCancelIdx] || '').trim().toUpperCase() === 'YES';
      if (cancelled) return;

      var ds = dashDateStr_(row[oDateIdx]);
      if (!inRange(ds)) return;

      ordTotal++;
      ordPerDayMap[ds] = (ordPerDayMap[ds] || 0) + 1;
      ordTotalValue   += parseFloat(row[oPriceIdx]) || 0;

      var cust = String(row[oCustIdx] || '').trim();
      if (cust) orderCustomers[cust.toUpperCase()] = true;

      var delivered = oDelivIdx >= 0 &&
        String(row[oDelivIdx] || '').trim().toUpperCase() === 'YES';
      if (delivered) ordDelivered++; else ordPending++;

      /* Orders per product — pipe-separated ProductNames */
      var prods = String(row[oNamesIdx] || '').split('|');
      prods.forEach(function (pn) {
        var n = String(pn || '').trim();
        if (n) ordPerProductMap[n] = (ordPerProductMap[n] || 0) + 1;
      });
    });
  }

  /* ════════════════════════════════════════════════════════════
     DAILY CUSTOMERS  →  Section 3 (visits + daily/weekly/monthly)
  ════════════════════════════════════════════════════════════ */
  var custVisits = 0;
  var custDailyMap = {}, custWeeklyMap = {}, custMonthlyMap = {};
  var custNames = {};

  var dcSheet = ss.getSheetByName('DailyCustomers');
  if (dcSheet && dcSheet.getLastRow() > 1) {
    var cH = dcSheet.getRange(1, 1, 1, dcSheet.getLastColumn()).getValues()[0];
    var cR = dcSheet.getRange(2, 1, dcSheet.getLastRow() - 1, dcSheet.getLastColumn()).getValues();

    var cDateIdx = cH.indexOf('DateOfEntry');
    var cNameIdx = cH.indexOf('CustomerName');
    var cDelIdx  = cH.indexOf('isDeleted');

    cR.forEach(function (row) {
      if (cDelIdx >= 0 && dashIsDeleted_(row[cDelIdx])) return;
      var ds = dashDateStr_(row[cDateIdx]);
      if (!inRange(ds)) return;

      custVisits++;
      custDailyMap[ds] = (custDailyMap[ds] || 0) + 1;
      custMonthlyMap[ds.slice(0, 7)] = (custMonthlyMap[ds.slice(0, 7)] || 0) + 1;
      var wk = dashWeekKey_(ds);
      custWeeklyMap[wk] = (custWeeklyMap[wk] || 0) + 1;

      var nm = String(row[cNameIdx] || '').trim();
      if (nm) custNames[nm.toUpperCase()] = true;
    });
  }

  /* Distinct customers = DailyCustomers names ∪ Orders customer names */
  var allCustomerKeys = {};
  Object.keys(custNames).forEach(function (k) { allCustomerKeys[k] = true; });
  Object.keys(orderCustomers).forEach(function (k) { allCustomerKeys[k] = true; });
  var distinctCustomers = Object.keys(allCustomerKeys).length;

  /* ════════════════════════════════════════════════════════════
     INVENTORY  →  Section 8 (snapshot as of asOnDate/asOnTime,
     classified against Raw Material Master ReorderLevel).
     Mirrors the existing getInventory() receipt/consumption logic.
  ════════════════════════════════════════════════════════════ */
  var inventory = dashBuildInventory_(ss, asOnDate, asOnTime);

  /* ════════════════════════════════════════════════════════════
     ASSEMBLE RESULT
  ════════════════════════════════════════════════════════════ */
  return {
    ok: true,
    filters: { fromDate: fromDate, toDate: toDate, asOnDate: asOnDate, asOnTime: asOnTime },

    kpis: {
      totalSales:          dashRound2_(totalSales),
      totalOrders:         ordTotal,
      totalCustomers:      distinctCustomers,
      totalMilkKg:         dashRound3_(totalMilkKg),
      totalManufactured:   dashRound3_(totalManufactured),
      totalRawConsumed:    dashRound3_(totalRawConsumed),
      totalCashSales:      dashRound2_(totalCash),
      totalUpiSales:       dashRound2_(totalUpi)
    },

    sales: {
      byProductQty:    dashMapToSorted_(salesQtyMap, 'qty'),
      byProductAmount: dashMapToSorted_(salesAmtMap, 'amount'),
      byProductTxns:   dashMapToSorted_(salesTxnMap, 'count')
    },

    customers: {
      totalVisits: custVisits,
      distinct:    distinctCustomers,
      daily:       dashMapToDated_(custDailyMap),
      weekly:      dashMapToDated_(custWeeklyMap),
      monthly:     dashMapToDated_(custMonthlyMap)
    },

    rawMaterial: {
      byProduct: rmByProduct,
      totals:    dashMapToSorted_(rmConsumedTotals, 'qty')
    },

    manufacturing: {
      byDate:    dashMapToDated_(mfgByDateMap),
      byProduct: dashMapToSorted_(mfgByProductMap, 'qty'),
      monthly:   dashMapToDated_(mfgByMonthMap)
    },

    orders: {
      perDay:     dashMapToDated_(ordPerDayMap),
      perProduct: dashMapToSorted_(ordPerProductMap, 'count'),
      totalValue: dashRound2_(ordTotalValue),
      pending:    ordPending,
      delivered:  ordDelivered,
      total:      ordTotal
    },

    milk: {
      totalKg:  dashRound3_(totalMilkKg),
      byType:   dashMapToSorted_(milkTypeMap, 'kg'),
      avgFat:   milkRows ? dashRound2_(fatSum / milkRows)   : 0,
      avgSnf:   milkRows ? dashRound2_(snfSum / milkRows)   : 0,
      avgMarks: milkRows ? dashRound2_(marksSum / milkRows) : 0,
      gainKg:   dashRound3_(gainKg),
      lossKg:   dashRound3_(lossKg),
      gainCount: gainCnt,
      lossCount: lossCnt,
      balancedCount: balCnt,
      records:  milkRows
    },

    inventory: inventory,

    /* Avg daily consumption per material → client computes "days of stock" */
    consumption: dashConsumptionRates_(rmConsumedTotals, rmConsumedDays),

    generatedAt: new Date().toISOString()
  };
}


/* ================================================================
   INVENTORY SNAPSHOT BUILDER
   Same receipt/consumption model as getInventory(), plus the
   ReorderLevel from Raw Material Master so each item is classified
   Critical (≤0) / Low (≤reorder) / Healthy.
================================================================ */
function dashBuildInventory_(ss, asOfDate, asOfTime) {
  var tp = String(asOfTime || '23:59').split(':');
  var dp = String(asOfDate || dashTodayStr_()).split('-');
  var asOfDT = new Date(
    parseInt(dp[0], 10), parseInt(dp[1], 10) - 1, parseInt(dp[2], 10),
    parseInt(tp[0] || 23, 10), parseInt(tp[1] || 59, 10), 0
  );
  if (isNaN(asOfDT.getTime())) asOfDT = new Date();

  var invMap = {};   /* KEY(name upper) -> {name, unit, reorder, received, consumed} */

  /* 1. Raw Material Master (defines items + reorder levels) */
  var rmSheet = ss.getSheetByName('Raw Material Master');
  if (rmSheet && rmSheet.getLastRow() > 1) {
    var h = rmSheet.getRange(1, 1, 1, rmSheet.getLastColumn()).getValues()[0];
    var r = rmSheet.getRange(2, 1, rmSheet.getLastRow() - 1, rmSheet.getLastColumn()).getValues();
    var nIdx = h.indexOf('ItemName'), uIdx = h.indexOf('Unit'),
        roIdx = h.indexOf('ReorderLevel'), stIdx = h.indexOf('Status'),
        dIdx = h.indexOf('isDeleted');
    r.forEach(function (row) {
      var name = String(row[nIdx] || '').trim();
      if (!name) return;
      if (dIdx >= 0 && dashIsDeleted_(row[dIdx])) return;
      var status = stIdx >= 0 ? String(row[stIdx] || '').trim().toUpperCase() : 'ACTIVE';
      if (status !== 'ACTIVE') return;
      invMap[name.toUpperCase()] = {
        name: name,
        unit: uIdx >= 0 ? String(row[uIdx] || '').trim() : '',
        reorder: roIdx >= 0 ? (parseFloat(row[roIdx]) || 0) : 0,
        received: 0, consumed: 0
      };
    });
  }

  /* 2. Receipts — Milk Procurement (milk + cream + skimmed) */
  var mp = ss.getSheetByName('Milk Procurement');
  if (mp && mp.getLastRow() > 1) {
    var mh = mp.getRange(1, 1, 1, mp.getLastColumn()).getValues()[0];
    var mr = mp.getRange(2, 1, mp.getLastRow() - 1, mp.getLastColumn()).getValues();
    var dIdx = mh.indexOf('ProcurementDate'), tyIdx = mh.indexOf('MilkType'),
        kgIdx = mh.indexOf('QtyKg'), crIdx = mh.indexOf('CreamKg'),
        skIdx = mh.indexOf('SkimmedKg'), delIdx = mh.indexOf('isDeleted');
    mr.forEach(function (row) {
      if (delIdx >= 0 && dashIsDeleted_(row[delIdx])) return;
      var rowDT = dashParseDate_(row[dIdx]);
      if (!rowDT || rowDT > asOfDT) return;
      var type = tyIdx >= 0 ? String(row[tyIdx] || '').trim() : '';
      var kg   = kgIdx >= 0 ? (parseFloat(row[kgIdx]) || 0) : 0;
      if (type && kg > 0) dashCredit_(invMap, type, 'Kg', kg);
      var cr = crIdx >= 0 ? (parseFloat(row[crIdx]) || 0) : 0;
      if (cr > 0) dashCredit_(invMap, 'Cream', 'Kg', cr);
      var sk = skIdx >= 0 ? (parseFloat(row[skIdx]) || 0) : 0;
      if (sk > 0) dashCredit_(invMap, 'Skimmed Milk', 'Kg', sk);
    });
  }

  /* 3. Consumption — ManufacturingProduction */
  var mf = ss.getSheetByName('ManufacturingProduction');
  if (mf && mf.getLastRow() > 1) {
    var fh = mf.getRange(1, 1, 1, mf.getLastColumn()).getValues()[0];
    var fr = mf.getRange(2, 1, mf.getLastRow() - 1, mf.getLastColumn()).getValues();
    var dtIdx = fh.indexOf('DateTime'), nIdx = fh.indexOf('RawMaterialUsed'),
        qIdx = fh.indexOf('RawMaterialQuantity'), delIdx = fh.indexOf('isDeleted');
    fr.forEach(function (row) {
      if (delIdx >= 0 && dashIsDeleted_(row[delIdx])) return;
      var rowDT = dashParseDateTime_(row[dtIdx]);
      if (!rowDT || rowDT > asOfDT) return;
      var names = dashParseArr_(row[nIdx]);
      var qtys  = dashParseArr_(row[qIdx]);
      for (var i = 0; i < names.length; i++) {
        var nm = String(names[i] || '').trim();
        if (!nm) continue;
        dashConsume_(invMap, nm, parseFloat(qtys[i]) || 0);
      }
    });
  }

  /* 4. Build classified array */
  var out = [];
  Object.keys(invMap).forEach(function (k) {
    var it = invMap[k];
    var avail = Math.round((it.received - it.consumed) * 1000) / 1000;
    var status;
    if (avail <= 0)            status = 'critical';   /* Out of stock */
    else if (avail <= it.reorder) status = 'low';     /* Reorder required */
    else                       status = 'healthy';
    out.push({
      name: it.name, unit: it.unit, available: avail,
      reorder: it.reorder, status: status
    });
  });
  out.sort(function (a, b) { return a.name.localeCompare(b.name); });

  return { items: out, asOf: dashFormatAsOf_(asOfDate, asOfTime) };
}

function dashCredit_(map, name, unit, qty) {
  var k = name.toUpperCase();
  if (!map[k]) map[k] = { name: name, unit: unit, reorder: 0, received: 0, consumed: 0 };
  map[k].received += qty;
}
function dashConsume_(map, name, qty) {
  var k = name.toUpperCase();
  if (!map[k]) map[k] = { name: name, unit: '', reorder: 0, received: 0, consumed: 0 };
  map[k].consumed += qty;
}


/* ================================================================
   SHARED HELPERS  (prefixed dash / suffixed _  to avoid collisions)
================================================================ */

/** Average daily consumption per material (total ÷ distinct active days). */
function dashConsumptionRates_(totals, daysMap) {
  var out = {};
  Object.keys(totals).forEach(function (mat) {
    var nDays = daysMap[mat] ? Object.keys(daysMap[mat]).length : 0;
    out[mat] = nDays > 0 ? (totals[mat] / nDays) : 0;
  });
  return out;
}

/** {name:value} → [{name, <valueKey>}] sorted desc by value. */
function dashMapToSorted_(map, valueKey) {
  var arr = Object.keys(map).map(function (k) {
    var o = { name: k }; o[valueKey] = Math.round(map[k] * 1000) / 1000; return o;
  });
  arr.sort(function (a, b) { return b[valueKey] - a[valueKey]; });
  return arr;
}

/** {dateOrKey:count} → [{label, value}] sorted ascending by label. */
function dashMapToDated_(map) {
  var arr = Object.keys(map).map(function (k) {
    return { label: k, value: Math.round(map[k] * 1000) / 1000 };
  });
  arr.sort(function (a, b) { return a.label < b.label ? -1 : a.label > b.label ? 1 : 0; });
  return arr;
}

/** Soft-delete flag check across the various truthy encodings. */
function dashIsDeleted_(v) {
  return v === true || v === 'TRUE' || v === 'true' || v === 1 || v === '1';
}

/** Parse a JSON array cell; returns [] on any failure. */
function dashParseArr_(cell) {
  try {
    var a = JSON.parse(String(cell == null ? '[]' : cell));
    return Array.isArray(a) ? a : [];
  } catch (err) { return []; }
}

/** Any cell (Date | string) → 'YYYY-MM-DD' (date part), or '' on failure. */
function dashDateStr_(cell) {
  if (cell instanceof Date && !isNaN(cell.getTime())) {
    return cell.getFullYear() + '-' +
      ('0' + (cell.getMonth() + 1)).slice(-2) + '-' +
      ('0' + cell.getDate()).slice(-2);
  }
  var s = String(cell || '').trim();
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? (m[1] + '-' + m[2] + '-' + m[3]) : '';
}

/** Date-only cell → Date at 00:00, or null. */
function dashParseDate_(cell) {
  if (cell instanceof Date && !isNaN(cell.getTime())) {
    return new Date(cell.getFullYear(), cell.getMonth(), cell.getDate(), 0, 0, 0);
  }
  var m = String(cell || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], 0, 0, 0) : null;
}

/** DateTime cell → Date, or null. */
function dashParseDateTime_(cell) {
  if (cell instanceof Date && !isNaN(cell.getTime())) return cell;
  var s = String(cell || '').trim();
  var m1 = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (m1) return new Date(+m1[1], +m1[2] - 1, +m1[3], +m1[4], +m1[5], 0);
  var m2 = s.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/);
  if (m2) return new Date(+m2[1], +m2[2] - 1, +m2[3], +m2[4], +m2[5], 0);
  var m3 = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m3) return new Date(+m3[1], +m3[2] - 1, +m3[3], 0, 0, 0);
  return null;
}

/** ISO-ish year-week key 'YYYY-Www' for a YYYY-MM-DD string. */
function dashWeekKey_(ds) {
  var p = ds.split('-');
  var d = new Date(+p[0], +p[1] - 1, +p[2]);
  /* Thursday-based ISO week number */
  var target = new Date(d.valueOf());
  var dayNr  = (d.getDay() + 6) % 7;
  target.setDate(target.getDate() - dayNr + 3);
  var firstThursday = new Date(target.getFullYear(), 0, 4);
  var fDayNr = (firstThursday.getDay() + 6) % 7;
  firstThursday.setDate(firstThursday.getDate() - fDayNr + 3);
  var week = 1 + Math.round((target - firstThursday) / (7 * 24 * 3600 * 1000));
  return target.getFullYear() + '-W' + ('0' + week).slice(-2);
}

function dashTodayStr_() {
  var d = new Date();
  return d.getFullYear() + '-' +
    ('0' + (d.getMonth() + 1)).slice(-2) + '-' +
    ('0' + d.getDate()).slice(-2);
}

function dashFormatAsOf_(dateStr, timeStr) {
  var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  var dp = String(dateStr).split('-');
  var mon = months[parseInt(dp[1], 10) - 1] || dp[1];
  var tp = String(timeStr || '23:59').split(':');
  var h = parseInt(tp[0], 10);
  var ampm = h >= 12 ? 'PM' : 'AM';
  var h12 = h % 12 || 12;
  return dp[2] + '-' + mon + '-' + dp[0] + ' ' + h12 + ':' + (tp[1] || '00') + ' ' + ampm;
}

function dashRound2_(n) { return Math.round((n || 0) * 100) / 100; }
function dashRound3_(n) { return Math.round((n || 0) * 1000) / 1000; }


/* ================================================================
   ROUTING BLOCK
   ADD this line inside your existing doGet() function, BEFORE the
   final "Unknown action" return, alongside the other module routes:

       if (action === 'getDashboardData') return corsOutput(getDashboardData(e));

   (If your doGet returns JSON via a different helper than corsOutput,
    use the same wrapper your other routes use.)
================================================================ */
