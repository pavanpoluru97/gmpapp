/**
 * ================================================================
 * GoldenDairyProducts — Employee Attendance
 * ADDITIONS to appsscript.gs
 *
 * INSTRUCTIONS:
 *   1. Open your Google Sheet → Extensions → Apps Script
 *   2. ADD the functions below AFTER all your existing code
 *      (do NOT delete or change any existing functions)
 *   3. Inside your existing doGet() function, BEFORE the final
 *      "Unknown action" return, add the routing block shown
 *      at the bottom of this file.
 *   4. Save with Ctrl+S
 *   5. Run setupEmployeeAttendanceSheet() ONCE to create the sheet
 *   6. Deploy → Manage Deployments → Edit → New Version → Deploy
 *
 * NOTE: The existing doGet() / appendRow() / readSheet() functions
 *       already handle generic reads & writes used by employee.js.
 *       The functions below add Employee-specific setup and a
 *       helper to fetch active employee names for the dropdown.
 * ================================================================
 */

/* ================================================================
   1. SHEET SETUP
   Run this ONCE from Apps Script editor → creates the sheet tab.
   Safe to run multiple times — idempotent.
================================================================ */
function setupEmployeeAttendanceSheet() {
  const ss         = SpreadsheetApp.getActiveSpreadsheet();
  const SHEET_NAME = 'Employee Attendance';

  let sheet = ss.getSheetByName(SHEET_NAME);
  if (sheet) {
    SpreadsheetApp.getUi().alert('✅ Sheet "' + SHEET_NAME + '" already exists. No changes made.');
    return;
  }

  sheet = ss.insertSheet(SHEET_NAME);

  const COLUMNS = [
    'EmployeeName',     // 1
    'Date',             // 2
    'InTime',           // 3
    'OutTime',          // 4
    'Attendance',       // 5
    'Behaviour',        // 6  stored as "4/5"
    'Working',          // 7  stored as "4/5"
    'CreatedBy',        // 8  audit
    'CreatedDateTime',  // 9  audit
    'UpdatedBy',        // 10 audit
    'UpdatedDateTime',  // 11 audit
    'DeletedBy',        // 12 audit
    'DeletedDateTime',  // 13 audit
    'isDeleted',        // 14 soft-delete flag
    'UserId',           // 15 session audit
    'UserName',         // 16 session audit
    'Action',           // 17 session audit (ADD/UPDATE/DELETE)
    'Timestamp',        // 18 session audit timestamp
  ];

  sheet.getRange(1, 1, 1, COLUMNS.length).setValues([COLUMNS]);
  sheet.getRange(1, 1, 1, COLUMNS.length)
    .setBackground('#f5a623')
    .setFontColor('#ffffff')
    .setFontWeight('bold')
    .setFontSize(11);
  sheet.setFrozenRows(1);
  sheet.autoResizeColumns(1, COLUMNS.length);

  Logger.log('✅ Sheet "' + SHEET_NAME + '" created with ' + COLUMNS.length + ' columns.');
  SpreadsheetApp.getUi().alert('✅ Sheet "' + SHEET_NAME + '" created successfully!');
}


/* ================================================================
   2. GET ACTIVE EMPLOYEE NAMES FOR DROPDOWN
   Called from frontend via:
     ?action=getActiveEmployeeNames
   Reads "Employee Master" sheet and returns only Active,
   non-deleted employee names.
================================================================ */
function getActiveEmployeeNames() {
  const ss    = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Employee Master');

  if (!sheet || sheet.getLastRow() < 2) {
    return [];
  }

  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  const rawRows = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();

  const nameIdx    = headers.indexOf('EmployeeName');
  const statusIdx  = headers.indexOf('Status');
  const deletedIdx = headers.indexOf('isDeleted');

  if (nameIdx < 0) return [];

  const names = [];
  rawRows.forEach(function (row) {
    const name    = String(row[nameIdx]   || '').trim();
    const status  = statusIdx  >= 0 ? String(row[statusIdx]  || '').trim().toUpperCase() : 'ACTIVE';
    const deleted = deletedIdx >= 0 ? row[deletedIdx] : false;

    if (name && status === 'ACTIVE' && !deleted) {
      if (names.indexOf(name) === -1) names.push(name);
    }
  });

  return names;
}


/* ================================================================
   ROUTING BLOCK — ADD INSIDE YOUR EXISTING doGet() function
   BEFORE the final "Unknown action" return statement.

   Copy the block between the dashed lines and paste it inside
   your existing doGet() try { ... } block:

   ─────────────────────────────────────────────────────────────────

    if (action === 'getActiveEmployeeNames') {
      return corsOutput(getActiveEmployeeNames());
    }

   ─────────────────────────────────────────────────────────────────

   NOTE: The existing  action === 'read'  and  action === 'write'
   routes already handle all other employee.js requests, so this
   is the only additional route needed.
================================================================ */
