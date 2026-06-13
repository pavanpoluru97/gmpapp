/**
 * ================================================================
 * GoldenDairyProducts — Sales Module
 * ADDITIONS to your existing appsscript.gs
 *
 * INSTRUCTIONS:
 *   1. Open your Google Sheet → Extensions → Apps Script
 *   2. ADD the functions below AFTER all your existing code
 *      (do NOT delete or change any existing functions)
 *   3. Inside your existing doGet() function, BEFORE the final
 *      "Unknown action" return, add the routing block shown
 *      at the bottom of this file.
 *   4. Save with Ctrl+S
 *   5. Run setupSalesSheet() ONCE from the editor to create the sheet tab.
 *   6. Deploy → Manage Deployments → Edit → New Version → Deploy
 *
 * NOTE: The existing action==='write' route in doGet() already handles
 *       appending a row generically — so sales.js reuses it directly.
 *       The only new route needed is getSalesProducts for the dropdown.
 * ================================================================
 */


/* ================================================================
   1. SHEET SETUP
   Run this ONCE from Apps Script editor to create the Sales tab.
   Safe to re-run — will alert if sheet already exists.
================================================================ */
function setupSalesSheet() {
  var ss         = SpreadsheetApp.getActiveSpreadsheet();
  var SHEET_NAME = 'Sales';

  var sheet = ss.getSheetByName(SHEET_NAME);
  if (sheet) {
    SpreadsheetApp.getUi().alert('✅ Sheet "' + SHEET_NAME + '" already exists. No changes made.');
    return;
  }

  sheet = ss.insertSheet(SHEET_NAME);

  var COLUMNS = [
    'Timestamp',        // 1  — auto-capture time of save
    'Date',             // 2  — user-selected sale date
    'ProductName',      // 3
    'EnteredQuantity',  // 4  — qty entered by user
    'EnteredUnit',      // 5  — unit entered by user
    'MasterQuantity',   // 6  — master ref qty
    'MasterUnit',       // 7  — master ref unit
    'MasterPrice',      // 8  — master price (₹)
    'Discount',         // 9  — discount amount (₹)
    'FinalSalePrice',   // 10 — auto-calculated (₹)
    'PaymentMode',      // 11 — Cash / UPI
    'SalesPerson',      // 12
    'CreatedBy',        // 13 — audit: user name
    'CreatedDateTime',  // 14 — audit: datetime string
  ];

  sheet.getRange(1, 1, 1, COLUMNS.length).setValues([COLUMNS]);
  sheet.getRange(1, 1, 1, COLUMNS.length)
    .setBackground('#e53935')
    .setFontColor('#ffffff')
    .setFontWeight('bold')
    .setFontSize(11);
  sheet.setFrozenRows(1);
  sheet.autoResizeColumns(1, COLUMNS.length);

  Logger.log('✅ Sheet "' + SHEET_NAME + '" created with ' + COLUMNS.length + ' columns.');
  SpreadsheetApp.getUi().alert('✅ Sheet "Sales" created successfully!');
}


/* ================================================================
   2. GET ACTIVE PRODUCTS FOR SALES DROPDOWN
   Called from frontend via:
     ?action=getSalesProducts
   Reads "Product Master" sheet.
   Filters:
     - isDeleted is falsy
     - Status === 'Active'   (case-insensitive)
     - Category === 'Product' (case-insensitive)
   Returns array of { name, qty, unit, price } objects.
================================================================ */
function getSalesProducts() {
  var ss    = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Product Master');

  if (!sheet || sheet.getLastRow() < 2) return [];

  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var rawRows = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();

  var nameIdx     = headers.indexOf('ProductName');
  var catIdx      = headers.indexOf('Category');
  var statusIdx   = headers.indexOf('Status');
  var deletedIdx  = headers.indexOf('isDeleted');
  var qtyIdx      = headers.indexOf('Quantity');
  var unitIdx     = headers.indexOf('Unit');
  var priceIdx    = headers.indexOf('Price');

  if (nameIdx < 0) return [];

  var products = [];
  rawRows.forEach(function (row) {
    var name    = String(row[nameIdx]    || '').trim();
    var cat     = catIdx     >= 0 ? String(row[catIdx]     || '').trim().toUpperCase() : '';
    var status  = statusIdx  >= 0 ? String(row[statusIdx]  || '').trim().toUpperCase() : 'ACTIVE';
    var deleted = deletedIdx >= 0 ? row[deletedIdx] : false;
    var qty     = qtyIdx     >= 0 ? parseFloat(row[qtyIdx])   || 1   : 1;
    var unit    = unitIdx    >= 0 ? String(row[unitIdx]  || '').trim() : '';
    var price   = priceIdx   >= 0 ? parseFloat(row[priceIdx]) || 0   : 0;

    if (name && cat === 'PRODUCT' && status === 'ACTIVE' && !deleted) {
      products.push({ name: name, qty: qty, unit: unit, price: price });
    }
  });

  return products;
}


/* ================================================================
   ROUTING BLOCK — ADD INSIDE YOUR EXISTING doGet() function
   BEFORE the final "Unknown action" return statement.

   Copy the block between the dashed lines and paste it inside
   your existing doGet() try { ... } block:

   ─────────────────────────────────────────────────────────────────

    if (action === 'getSalesProducts') {
      return corsOutput(getSalesProducts());
    }

   ─────────────────────────────────────────────────────────────────

   NOTE: The existing  action === 'write'  route already handles the
   generic row-append used by sales.js when saving a sale record.
   No additional write route is needed.
================================================================ */
