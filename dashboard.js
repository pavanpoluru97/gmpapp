/**
 * ================================================================
 * GoldenDairyProducts — dashboard.js
 *
 * READ-ONLY analytics module. Follows the same conventions as the
 * other modules (window.<Name>App IIFE, shared SHEETS_WEBAPP_URL,
 * sheetsRequest() helper, toast, localStorage fallback).
 *
 * Primary data source : Sheets action 'getDashboardData' — the server
 *                       reads every sheet once and returns compact
 *                       pre-aggregated JSON (fast for large datasets).
 * Fallback            : aggregates the same shape from localStorage
 *                       (gmp_sales / gmp_manufacturing / gmp_milkprocurement /
 *                        gmp_rawmaterial / gmp_orders / gmp_dailycustomers)
 *                       so the screen still works offline.
 *
 * Charts via Chart.js (loaded by dashboard.html).
 * ================================================================
 */

window.DashboardApp = (function () {

  /* ── Config — same Web App URL used across all modules ── */
  const SHEETS_WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbwo_oV7cJ11EA9rgeyJ1lNTFPzlLpdct8G7ZKxwUJ6nH9xY-lQJSdpipfKgw-dmYg2yLw/exec';

  /* ── Chart colour palette (matches module accent colours) ── */
  const PALETTE = [
    '#f5a623', '#e53935', '#4caf50', '#1976d2', '#9c27b0',
    '#009688', '#ff7043', '#7952b3', '#fbc02d', '#00897b',
    '#5c6bc0', '#ec407a', '#26a69a', '#8d6e63', '#42a5f5'
  ];

  /* ── State ── */
  let currentUser = null;
  let _charts     = {};        /* canvasId -> Chart instance */
  let _inFlight   = false;

  /* ════════════════════════════════════════════════════════════
     UTILITIES
  ════════════════════════════════════════════════════════════ */
  function isSheetsConfigured() {
    return SHEETS_WEBAPP_URL && SHEETS_WEBAPP_URL !== 'YOUR_APPS_SCRIPT_WEBAPP_URL_HERE';
  }

  async function sheetsRequest(params) {
    if (!isSheetsConfigured()) return null;
    try {
      const qs = Object.entries(params)
        .map(([k, v]) => k + '=' + encodeURIComponent(typeof v === 'object' ? JSON.stringify(v) : v))
        .join('&');
      const res = await fetch(SHEETS_WEBAPP_URL + '?' + qs);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (e) {
      console.error('[DASH SHEETS]', e);
      return null;
    }
  }

  function toast(msg, type) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'toast ' + (type || 'success');
    el.classList.remove('hidden');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add('hidden'), 3500);
  }

  function todayISO() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function money(n) {
    return '₹' + (Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }
  function num(n, d) {
    const v = Number(n) || 0;
    return v.toLocaleString('en-IN', { maximumFractionDigits: d == null ? 2 : d });
  }
  function dateStr(cell) {
    const m = String(cell || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? (m[1] + '-' + m[2] + '-' + m[3]) : '';
  }
  function isDeleted(v) {
    return v === true || v === 'TRUE' || v === 'true' || v === 1 || v === '1';
  }
  function parseArr(cell) {
    try { const a = JSON.parse(String(cell == null ? '[]' : cell)); return Array.isArray(a) ? a : []; }
    catch (e) { return []; }
  }
  function weekKey(ds) {
    const p = ds.split('-');
    const d = new Date(+p[0], +p[1] - 1, +p[2]);
    const target = new Date(d.valueOf());
    const dayNr = (d.getDay() + 6) % 7;
    target.setDate(target.getDate() - dayNr + 3);
    const firstThu = new Date(target.getFullYear(), 0, 4);
    const fDayNr = (firstThu.getDay() + 6) % 7;
    firstThu.setDate(firstThu.getDate() - fDayNr + 3);
    const week = 1 + Math.round((target - firstThu) / (7 * 24 * 3600 * 1000));
    return target.getFullYear() + '-W' + String(week).padStart(2, '0');
  }

  /* ════════════════════════════════════════════════════════════
     LOCAL FALLBACK AGGREGATION — mirrors getDashboardData() shape
  ════════════════════════════════════════════════════════════ */
  function aggregateLocal(filters) {
    const from = filters.fromDate, to = filters.toDate;
    const inRange = (ds) => ds && (!from || ds >= from) && (!to || ds <= to);

    const LS = (k) => JSON.parse(localStorage.getItem(k) || '[]');
    const sales  = LS('gmp_sales');
    const mfg    = LS('gmp_manufacturing');
    const milk   = LS('gmp_milkprocurement');
    const orders = LS('gmp_orders');
    const dailyC = LS('gmp_dailycustomers');
    const rawMat = LS('gmp_rawmaterial');

    /* — Sales — */
    let totalSales = 0, totalCash = 0, totalUpi = 0;
    const sQty = {}, sAmt = {}, sTxn = {};
    sales.filter(r => !isDeleted(r.isDeleted)).forEach(r => {
      const ds = dateStr(r.Date); if (!inRange(ds)) return;
      const name = (r.ProductName || 'Unknown').trim();
      const amt = parseFloat(r.FinalSalePrice) || 0;
      const qty = parseFloat(r.EnteredQty != null ? r.EnteredQty : r.EnteredQuantity) || 0;
      totalSales += amt;
      const pay = (r.PaymentMode || '').toUpperCase();
      if (pay === 'CASH') totalCash += amt; else if (pay === 'UPI') totalUpi += amt;
      sQty[name] = (sQty[name] || 0) + qty;
      sAmt[name] = (sAmt[name] || 0) + amt;
      sTxn[name] = (sTxn[name] || 0) + 1;
    });

    /* — Milk — */
    let milkKg = 0, fat = 0, snf = 0, marks = 0, mRows = 0;
    let gainKg = 0, lossKg = 0, gainC = 0, lossC = 0, balC = 0;
    const milkType = {};
    milk.filter(r => !isDeleted(r.isDeleted)).forEach(r => {
      const ds = dateStr(r.ProcurementDate); if (!inRange(ds)) return;
      const kg = parseFloat(r.QtyKg) || 0;
      milkKg += kg;
      const t = (r.MilkType || 'Unknown').trim();
      milkType[t] = (milkType[t] || 0) + kg;
      fat += parseFloat(r.FatPercentage) || 0;
      snf += parseFloat(r.SNFPercentage) || 0;
      marks += parseFloat(r.MilkMarks) || 0;
      mRows++;
      const st = (r.DifferenceStatus || '').toUpperCase();
      const diff = Math.abs(parseFloat(r.DifferenceKg) || 0);
      if (st === 'GAIN') { gainC++; gainKg += diff; }
      else if (st === 'LOSS') { lossC++; lossKg += diff; }
      else balC++;
    });

    /* — Manufacturing + raw material — */
    let mfgTotal = 0, rawTotal = 0;
    const mByDate = {}, mByProd = {}, mByMon = {};
    const rmByProduct = {}, rmTotals = {}, rmDays = {};
    mfg.filter(r => !isDeleted(r.isDeleted)).forEach(r => {
      const ds = dateStr(r.DateTime); if (!inRange(ds)) return;
      const name = (r.ProductName || 'Unknown').trim();
      const y = parseFloat(r.YieldQuantity) || 0;
      mfgTotal += y;
      mByDate[ds] = (mByDate[ds] || 0) + y;
      mByProd[name] = (mByProd[name] || 0) + y;
      const mon = ds.slice(0, 7); mByMon[mon] = (mByMon[mon] || 0) + y;
      const names = parseArr(r.RawMaterialUsed), qtys = parseArr(r.RawMaterialQuantity);
      if (!rmByProduct[name]) rmByProduct[name] = {};
      for (let i = 0; i < names.length; i++) {
        const mat = String(names[i] || '').trim(); if (!mat) continue;
        const q = parseFloat(qtys[i]) || 0;
        rmByProduct[name][mat] = (rmByProduct[name][mat] || 0) + q;
        rmTotals[mat] = (rmTotals[mat] || 0) + q;
        rawTotal += q;
        if (!rmDays[mat]) rmDays[mat] = {};
        rmDays[mat][ds] = true;
      }
    });

    /* — Orders — */
    let ordValue = 0, ordPending = 0, ordDelivered = 0, ordTotal = 0;
    const ordDay = {}, ordProd = {}, ordCust = {};
    orders.filter(r => !isDeleted(r.isDeleted)).forEach(r => {
      if ((r.CancelOrder || '').toUpperCase() === 'YES') return;
      const ds = dateStr(r.OrderedDate); if (!inRange(ds)) return;
      ordTotal++;
      ordDay[ds] = (ordDay[ds] || 0) + 1;
      ordValue += parseFloat(r.PriceAccepted) || 0;
      const c = (r.CustomerName || '').trim(); if (c) ordCust[c.toUpperCase()] = true;
      if ((r.DeliveryStatus || '').toUpperCase() === 'YES') ordDelivered++; else ordPending++;
      String(r.ProductNames || '').split('|').forEach(pn => {
        const n = pn.trim(); if (n) ordProd[n] = (ordProd[n] || 0) + 1;
      });
    });

    /* — Daily customers — */
    let visits = 0;
    const cDaily = {}, cWeek = {}, cMon = {}, cNames = {};
    dailyC.filter(r => !isDeleted(r.isDeleted)).forEach(r => {
      const ds = dateStr(r.DateOfEntry); if (!inRange(ds)) return;
      visits++;
      cDaily[ds] = (cDaily[ds] || 0) + 1;
      cMon[ds.slice(0, 7)] = (cMon[ds.slice(0, 7)] || 0) + 1;
      cWeek[weekKey(ds)] = (cWeek[weekKey(ds)] || 0) + 1;
      const nm = (r.CustomerName || '').trim(); if (nm) cNames[nm.toUpperCase()] = true;
    });
    const allCust = {};
    Object.keys(cNames).forEach(k => allCust[k] = true);
    Object.keys(ordCust).forEach(k => allCust[k] = true);
    const distinct = Object.keys(allCust).length;

    /* — Inventory snapshot (local model) — */
    const asOf = filters.asOnDate || to || todayISO();
    const inventory = aggregateLocalInventory(rawMat, milk, mfg, asOf);

    /* — Consumption rates — */
    const consumption = {};
    Object.keys(rmTotals).forEach(mat => {
      const days = rmDays[mat] ? Object.keys(rmDays[mat]).length : 0;
      consumption[mat] = days > 0 ? rmTotals[mat] / days : 0;
    });

    const toSorted = (m, key) => Object.keys(m)
      .map(k => { const o = { name: k }; o[key] = Math.round(m[k] * 1000) / 1000; return o; })
      .sort((a, b) => b[key] - a[key]);
    const toDated = (m) => Object.keys(m)
      .map(k => ({ label: k, value: Math.round(m[k] * 1000) / 1000 }))
      .sort((a, b) => a.label < b.label ? -1 : a.label > b.label ? 1 : 0);

    return {
      ok: true, source: 'Local',
      filters,
      kpis: {
        totalSales: totalSales, totalOrders: ordTotal, totalCustomers: distinct,
        totalMilkKg: milkKg, totalManufactured: mfgTotal, totalRawConsumed: rawTotal,
        totalCashSales: totalCash, totalUpiSales: totalUpi
      },
      sales: { byProductQty: toSorted(sQty, 'qty'), byProductAmount: toSorted(sAmt, 'amount'), byProductTxns: toSorted(sTxn, 'count') },
      customers: { totalVisits: visits, distinct, daily: toDated(cDaily), weekly: toDated(cWeek), monthly: toDated(cMon) },
      rawMaterial: { byProduct: rmByProduct, totals: toSorted(rmTotals, 'qty') },
      manufacturing: { byDate: toDated(mByDate), byProduct: toSorted(mByProd, 'qty'), monthly: toDated(mByMon) },
      orders: { perDay: toDated(ordDay), perProduct: toSorted(ordProd, 'count'), totalValue: ordValue, pending: ordPending, delivered: ordDelivered, total: ordTotal },
      milk: {
        totalKg: milkKg, byType: toSorted(milkType, 'kg'),
        avgFat: mRows ? fat / mRows : 0, avgSnf: mRows ? snf / mRows : 0, avgMarks: mRows ? marks / mRows : 0,
        gainKg, lossKg, gainCount: gainC, lossCount: lossC, balancedCount: balC, records: mRows
      },
      inventory, consumption
    };
  }

  function aggregateLocalInventory(rawMat, milk, mfg, asOf) {
    const asOfDT = new Date(asOf + 'T23:59:00');
    const map = {};
    const credit = (name, unit, qty) => {
      const k = name.toUpperCase();
      if (!map[k]) map[k] = { name, unit, reorder: 0, received: 0, consumed: 0 };
      map[k].received += qty;
    };
    const consume = (name, qty) => {
      const k = name.toUpperCase();
      if (!map[k]) map[k] = { name, unit: '', reorder: 0, received: 0, consumed: 0 };
      map[k].consumed += qty;
    };
    rawMat.filter(r => !isDeleted(r.isDeleted) && (r.Status === 'Active' || !r.Status)).forEach(r => {
      const name = (r.ItemName || '').trim(); if (!name) return;
      map[name.toUpperCase()] = {
        name, unit: (r.Unit || '').trim(),
        reorder: parseFloat(r.ReorderLevel) || 0, received: 0, consumed: 0
      };
    });
    milk.filter(r => !isDeleted(r.isDeleted)).forEach(r => {
      const d = new Date(dateStr(r.ProcurementDate) + 'T00:00:00');
      if (isNaN(d) || d > asOfDT) return;
      const t = (r.MilkType || '').trim(), kg = parseFloat(r.QtyKg) || 0;
      if (t && kg > 0) credit(t, 'Kg', kg);
      const cr = parseFloat(r.CreamKg) || 0; if (cr > 0) credit('Cream', 'Kg', cr);
      const sk = parseFloat(r.SkimmedKg) || 0; if (sk > 0) credit('Skimmed Milk', 'Kg', sk);
    });
    mfg.filter(r => !isDeleted(r.isDeleted)).forEach(r => {
      const d = new Date(dateStr(r.DateTime) + 'T00:00:00');
      if (isNaN(d) || d > asOfDT) return;
      const names = parseArr(r.RawMaterialUsed), qtys = parseArr(r.RawMaterialQuantity);
      for (let i = 0; i < names.length; i++) {
        const nm = String(names[i] || '').trim(); if (!nm) continue;
        consume(nm, parseFloat(qtys[i]) || 0);
      }
    });
    const items = Object.keys(map).map(k => {
      const it = map[k];
      const avail = Math.round((it.received - it.consumed) * 1000) / 1000;
      let status = avail <= 0 ? 'critical' : (avail <= it.reorder ? 'low' : 'healthy');
      return { name: it.name, unit: it.unit, available: avail, reorder: it.reorder, status };
    }).sort((a, b) => a.name.localeCompare(b.name));
    return { items, asOf };
  }

  /* ════════════════════════════════════════════════════════════
     DATA FETCH — Sheets first, local fallback
  ════════════════════════════════════════════════════════════ */
  async function fetchData(filters) {
    if (isSheetsConfigured()) {
      const res = await sheetsRequest({
        action: 'getDashboardData',
        fromDate: filters.fromDate || '',
        toDate: filters.toDate || '',
        asOnDate: filters.asOnDate || '',
        asOnTime: '23:59',
        queriedBy: currentUser ? currentUser.name : ''
      });
      if (res && res.ok) { res.source = 'Google Sheets'; return res; }
    }
    return aggregateLocal(filters);
  }

  /* ════════════════════════════════════════════════════════════
     CHART HELPERS
  ════════════════════════════════════════════════════════════ */
  function destroyCharts() {
    Object.keys(_charts).forEach(id => { try { _charts[id].destroy(); } catch (e) {} });
    _charts = {};
  }
  function chartReady() { return typeof window.Chart !== 'undefined'; }

  function mkChart(canvasId, config) {
    if (!chartReady()) return;
    const cv = document.getElementById(canvasId);
    if (!cv) return;
    if (_charts[canvasId]) { try { _charts[canvasId].destroy(); } catch (e) {} }
    _charts[canvasId] = new Chart(cv.getContext('2d'), config);
  }
  function colors(n) { const out = []; for (let i = 0; i < n; i++) out.push(PALETTE[i % PALETTE.length]); return out; }
  const baseOpts = {
    responsive: true, maintainAspectRatio: false,
    plugins: { legend: { labels: { font: { family: 'Nunito', weight: '700' }, boxWidth: 12 } } }
  };

  /* ════════════════════════════════════════════════════════════
     RENDER — SECTION 1: KPI CARDS
  ════════════════════════════════════════════════════════════ */
  function renderKpis(k) {
    const cards = [
      { emoji: '💰', label: 'Total Sales', value: money(k.totalSales), color: '#e53935', sub: 'in selected range' },
      { emoji: '🚛', label: 'Total Orders', value: num(k.totalOrders, 0), color: '#009688', sub: 'non-cancelled' },
      { emoji: '👥', label: 'Total Customers', value: num(k.totalCustomers, 0), color: '#1976d2', sub: 'unique (orders + daily)' },
      { emoji: '🥛', label: 'Milk Procured', value: num(k.totalMilkKg, 1) + ' Kg', color: '#f39c12', sub: 'total quantity' },
      { emoji: '🏭', label: 'Products Made', value: num(k.totalManufactured, 1), color: '#607d8b', sub: 'total yield' },
      { emoji: '🌾', label: 'Raw Material Used', value: num(k.totalRawConsumed, 1), color: '#4caf50', sub: 'consumed' },
      { emoji: '💵', label: 'Cash Sales', value: money(k.totalCashSales), color: '#2e7d32', sub: 'cash payments' },
      { emoji: '📱', label: 'UPI Sales', value: money(k.totalUpiSales), color: '#7952b3', sub: 'digital payments' }
    ];
    document.getElementById('dash_kpis').innerHTML = cards.map(c => `
      <div class="dash-kpi-card" style="--kpi-color:${c.color};">
        <div class="dash-kpi-top">
          <span class="dash-kpi-emoji">${c.emoji}</span>
          <span class="dash-kpi-label">${c.label}</span>
        </div>
        <div class="dash-kpi-value">${c.value}</div>
        <div class="dash-kpi-sub">${c.sub}</div>
      </div>`).join('');
  }

  /* ── SECTION 2: SALES ── */
  function renderSales(s) {
    const amt = s.byProductAmount || [];
    const qty = s.byProductQty || [];
    const txnMap = {}; (s.byProductTxns || []).forEach(t => txnMap[t.name] = t.count);
    const qtyMap = {}; qty.forEach(q => qtyMap[q.name] = q.qty);

    /* Pie: amount share (top 8 + Other) */
    const pieData = topNwithOther(amt, 'amount', 8);
    mkChart('dash_salesPie', {
      type: 'doughnut',
      data: { labels: pieData.map(d => d.name), datasets: [{ data: pieData.map(d => d.amount), backgroundColor: colors(pieData.length), borderWidth: 2, borderColor: '#fff' }] },
      options: { ...baseOpts, plugins: { ...baseOpts.plugins, legend: { position: 'right', labels: baseOpts.plugins.legend.labels } } }
    });

    /* Bar: quantity (top 10) */
    const qtyTop = qty.slice(0, 10);
    mkChart('dash_salesQtyBar', {
      type: 'bar',
      data: { labels: qtyTop.map(d => d.name), datasets: [{ label: 'Quantity Sold', data: qtyTop.map(d => d.qty), backgroundColor: '#f5a623', borderRadius: 6 }] },
      options: { ...baseOpts, plugins: { ...baseOpts.plugins, legend: { display: false } }, scales: { y: { beginAtZero: true } } }
    });

    /* Top 10 / lowest tables (by amount) */
    const top10 = amt.slice(0, 10);
    const low = amt.filter(d => d.amount > 0).slice(-5).reverse();
    const rowHtml = (d, i) => `<tr>
      <td><span class="dash-rank">${i + 1}</span></td>
      <td>${esc(d.name)}</td>
      <td class="num">${money(d.amount)}</td>
      <td class="num">${num(qtyMap[d.name] || 0, 1)}</td>
      <td class="num">${num(txnMap[d.name] || 0, 0)}</td></tr>`;
    document.getElementById('dash_topProducts').innerHTML =
      top10.length ? top10.map(rowHtml).join('') : emptyRow(5);
    document.getElementById('dash_lowProducts').innerHTML =
      low.length ? low.map(rowHtml).join('') : emptyRow(5);

    /* Insight */
    if (top10.length) {
      const total = amt.reduce((a, d) => a + d.amount, 0) || 1;
      const pct = Math.round((top10[0].amount / total) * 100);
      setInsight('dash_salesInsight', `${top10[0].name} = ${pct}% of revenue`);
    } else setInsight('dash_salesInsight', 'No sales in range');
  }

  /* ── SECTION 3: CUSTOMERS ── */
  function renderCustomers(c) {
    const daily = c.daily || [];
    mkChart('dash_custDaily', {
      type: 'line',
      data: { labels: daily.map(d => d.label), datasets: [{ label: 'Customers / day', data: daily.map(d => d.value), borderColor: '#1976d2', backgroundColor: 'rgba(25,118,210,0.12)', fill: true, tension: 0.3, pointRadius: 3 }] },
      options: { ...baseOpts, scales: { y: { beginAtZero: true } } }
    });
    const wk = c.weekly || [], mon = c.monthly || [];
    mkChart('dash_custTrend', {
      type: 'line',
      data: {
        labels: mon.map(d => d.label),
        datasets: [{ label: 'Monthly', data: mon.map(d => d.value), borderColor: '#009688', backgroundColor: 'rgba(0,150,136,0.12)', fill: true, tension: 0.3 }]
      },
      options: { ...baseOpts, scales: { y: { beginAtZero: true } } }
    });
    /* Peak day insight */
    if (daily.length) {
      const peak = daily.reduce((a, d) => d.value > a.value ? d : a, daily[0]);
      setInsight('dash_custInsight', `${c.totalVisits} visits • peak ${peak.label} (${peak.value})`);
    } else setInsight('dash_custInsight', 'No customer activity in range');
  }

  /* ── SECTION 4: RAW MATERIAL ── */
  function renderRawMaterial(rm) {
    const byProduct = rm.byProduct || {};
    const products = Object.keys(byProduct);
    const matSet = {};
    products.forEach(p => Object.keys(byProduct[p]).forEach(m => matSet[m] = true));
    const materials = Object.keys(matSet);

    /* Stacked bar: product on X, material datasets */
    const datasets = materials.map((mat, i) => ({
      label: mat,
      data: products.map(p => byProduct[p][mat] || 0),
      backgroundColor: PALETTE[i % PALETTE.length],
      borderRadius: 4
    }));
    if (products.length) {
      mkChart('dash_rmStacked', {
        type: 'bar',
        data: { labels: products, datasets },
        options: { ...baseOpts, scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true } } }
      });
    } else clearCanvas('dash_rmStacked');

    /* Pie: total share per material */
    const totals = rm.totals || [];
    const pieData = topNwithOther(totals, 'qty', 8);
    if (pieData.length) {
      mkChart('dash_rmPie', {
        type: 'pie',
        data: { labels: pieData.map(d => d.name), datasets: [{ data: pieData.map(d => d.qty), backgroundColor: colors(pieData.length), borderWidth: 2, borderColor: '#fff' }] },
        options: { ...baseOpts, plugins: { ...baseOpts.plugins, legend: { position: 'right', labels: baseOpts.plugins.legend.labels } } }
      });
    } else clearCanvas('dash_rmPie');

    /* Insight: product consuming most resources */
    if (products.length) {
      const consumed = products.map(p => ({ name: p, total: Object.values(byProduct[p]).reduce((a, b) => a + b, 0) }))
        .sort((a, b) => b.total - a.total);
      setInsight('dash_rmInsight', `${consumed[0].name} consumes the most raw material`);
    } else setInsight('dash_rmInsight', 'No production in range');
  }

  /* ── SECTION 5: MANUFACTURING ── */
  function renderManufacturing(m) {
    const byProd = m.byProduct || [];
    mkChart('dash_mfgProduct', {
      type: 'bar',
      data: { labels: byProd.map(d => d.name), datasets: [{ label: 'Yield', data: byProd.map(d => d.qty), backgroundColor: '#607d8b', borderRadius: 6 }] },
      options: { ...baseOpts, plugins: { ...baseOpts.plugins, legend: { display: false } }, scales: { y: { beginAtZero: true } } }
    });
    const byDate = m.byDate || [], monthly = m.monthly || [];
    mkChart('dash_mfgTrend', {
      type: 'line',
      data: {
        labels: byDate.map(d => d.label),
        datasets: [{ label: 'Daily Yield', data: byDate.map(d => d.value), borderColor: '#f5a623', backgroundColor: 'rgba(245,166,35,0.12)', fill: true, tension: 0.3 }]
      },
      options: { ...baseOpts, scales: { y: { beginAtZero: true } } }
    });
    if (byProd.length) {
      const totalDays = byDate.length || 1;
      const avg = (m.byDate || []).reduce((a, d) => a + d.value, 0) / totalDays;
      setInsight('dash_mfgInsight', `${byProd[0].name} top product • avg ${num(avg, 1)}/day`);
    } else setInsight('dash_mfgInsight', 'No production in range');
  }

  /* ── SECTION 6: ORDERS ── */
  function renderOrders(o) {
    document.getElementById('dash_ordMetrics').innerHTML = [
      { v: num(o.total, 0), l: 'Total Orders' },
      { v: money(o.totalValue), l: 'Total Order Value' },
      { v: num(o.pending, 0), l: 'Pending' },
      { v: num(o.delivered, 0), l: 'Delivered' }
    ].map(m => `<div class="dash-metric"><div class="dash-metric-val">${m.v}</div><div class="dash-metric-lbl">${m.l}</div></div>`).join('');

    const perDay = o.perDay || [];
    mkChart('dash_ordPerDay', {
      type: 'line',
      data: { labels: perDay.map(d => d.label), datasets: [{ label: 'Orders / day', data: perDay.map(d => d.value), borderColor: '#009688', backgroundColor: 'rgba(0,150,136,0.12)', fill: true, tension: 0.3 }] },
      options: { ...baseOpts, scales: { y: { beginAtZero: true } } }
    });
    const perProd = (o.perProduct || []).slice(0, 10);
    mkChart('dash_ordPerProduct', {
      type: 'bar',
      data: { labels: perProd.map(d => d.name), datasets: [{ label: 'Orders', data: perProd.map(d => d.count), backgroundColor: '#26a69a', borderRadius: 6 }] },
      options: { ...baseOpts, plugins: { ...baseOpts.plugins, legend: { display: false } }, scales: { y: { beginAtZero: true } } }
    });
    if (o.total) setInsight('dash_ordInsight', `${o.pending} pending of ${o.total} orders`);
    else setInsight('dash_ordInsight', 'No orders in range');
  }

  /* ── SECTION 7: MILK ── */
  function renderMilk(m) {
    document.getElementById('dash_milkMetrics').innerHTML = [
      { v: num(m.totalKg, 1) + ' Kg', l: 'Total Procured' },
      { v: num(m.avgFat, 2) + '%', l: 'Avg Fat' },
      { v: num(m.avgSnf, 2) + '%', l: 'Avg SNF' },
      { v: num(m.avgMarks, 2), l: 'Avg Marks' },
      { v: num(m.gainKg, 1) + ' Kg', l: 'Total Gain' },
      { v: num(m.lossKg, 1) + ' Kg', l: 'Total Loss' }
    ].map(x => `<div class="dash-metric"><div class="dash-metric-val">${x.v}</div><div class="dash-metric-lbl">${x.l}</div></div>`).join('');

    const byType = m.byType || [];
    if (byType.length) {
      mkChart('dash_milkPie', {
        type: 'doughnut',
        data: { labels: byType.map(d => d.name), datasets: [{ data: byType.map(d => d.kg), backgroundColor: colors(byType.length), borderWidth: 2, borderColor: '#fff' }] },
        options: { ...baseOpts, plugins: { ...baseOpts.plugins, legend: { position: 'right', labels: baseOpts.plugins.legend.labels } } }
      });
    } else clearCanvas('dash_milkPie');

    mkChart('dash_milkGainLoss', {
      type: 'bar',
      data: {
        labels: ['Gain', 'Loss', 'Balanced'],
        datasets: [{ label: 'Records', data: [m.gainCount, m.lossCount, m.balancedCount], backgroundColor: ['#4caf50', '#e53935', '#9e9e9e'], borderRadius: 6 }]
      },
      options: { ...baseOpts, plugins: { ...baseOpts.plugins, legend: { display: false } }, scales: { y: { beginAtZero: true } } }
    });

    if (byType.length) setInsight('dash_milkInsight', `Avg fat ${num(m.avgFat, 2)}% • avg marks ${num(m.avgMarks, 2)}`);
    else setInsight('dash_milkInsight', 'No procurement in range');
  }

  /* ── SECTION 8: INVENTORY ── */
  function renderInventory(inv) {
    const items = (inv && inv.items) || [];
    setInsight('dash_invAsOf', inv && inv.asOf ? ('As of ' + inv.asOf) : '—');
    const wrap = document.getElementById('dash_inventory');
    if (!items.length) { wrap.innerHTML = '<div class="dash-empty">No inventory items found.</div>'; return; }
    const order = { critical: 0, low: 1, healthy: 2 };
    const sorted = items.slice().sort((a, b) => (order[a.status] - order[b.status]) || a.name.localeCompare(b.name));
    const tag = { healthy: 'Healthy', low: 'Reorder', critical: 'Out of Stock' };
    wrap.innerHTML = sorted.map(it => `
      <div class="dash-inv-item ${it.status}">
        <div class="dash-inv-name">${esc(it.name)}</div>
        <div class="dash-inv-qty">${num(it.available, 2)} <span style="font-size:0.7rem;font-weight:700;color:#999;">${esc(it.unit || '')}</span></div>
        <span class="dash-inv-tag">${tag[it.status]}</span>
        ${it.reorder ? `<div style="font-size:0.68rem;font-weight:700;color:#aaa;margin-top:4px;">Reorder ≤ ${num(it.reorder, 2)}</div>` : ''}
      </div>`).join('');
  }

  /* ════════════════════════════════════════════════════════════
     SECTION 9: AUTO-GENERATED INSIGHTS
  ════════════════════════════════════════════════════════════ */
  function renderInsights(d) {
    const out = [];

    /* Sales contribution */
    const amt = d.sales.byProductAmount || [];
    const totalAmt = amt.reduce((a, x) => a + x.amount, 0);
    if (amt.length && totalAmt > 0) {
      const pct = Math.round((amt[0].amount / totalAmt) * 100);
      out.push({ t: 'good', i: '🏆', m: `${amt[0].name} contributes ${pct}% of total sales (${money(amt[0].amount)}).` });
      const slow = amt.filter(x => x.amount > 0).slice(-1)[0];
      if (slow && slow.name !== amt[0].name) {
        out.push({ t: 'warn', i: '🐌', m: `${slow.name} is the slowest seller at just ${money(slow.amount)}.` });
      }
    }

    /* Payment split */
    const cash = d.kpis.totalCashSales, upi = d.kpis.totalUpiSales;
    if (cash + upi > 0) {
      const cashPct = Math.round((cash / (cash + upi)) * 100);
      out.push({ t: 'info', i: '💳', m: `Payments: ${cashPct}% cash, ${100 - cashPct}% UPI.` });
    }

    /* Milk type share */
    const byType = d.milk.byType || [];
    if (byType.length && d.milk.totalKg > 0) {
      const top = byType[0];
      const pct = Math.round((top.kg / d.milk.totalKg) * 100);
      out.push({ t: 'info', i: '🥛', m: `${top.name} makes up ${pct}% of milk procured (${num(top.kg, 1)} Kg).` });
    }
    if (d.milk.lossKg > 0) {
      out.push({ t: 'warn', i: '📉', m: `Milk loss recorded: ${num(d.milk.lossKg, 1)} Kg across ${d.milk.lossCount} entries.` });
    }

    /* Raw material — biggest consumer product */
    const rmByProduct = d.rawMaterial.byProduct || {};
    const prodTotals = Object.keys(rmByProduct).map(p => ({ name: p, total: Object.values(rmByProduct[p]).reduce((a, b) => a + b, 0) })).sort((a, b) => b.total - a.total);
    if (prodTotals.length) {
      out.push({ t: 'info', i: '🌾', m: `${prodTotals[0].name} consumes the most raw material (${num(prodTotals[0].total, 1)} units).` });
    }

    /* Days-of-stock for materials (consumption-rate based) */
    const cons = d.consumption || {};
    (d.inventory.items || []).forEach(it => {
      const rate = cons[it.name];
      if (rate && rate > 0 && it.available > 0) {
        const days = Math.floor(it.available / rate);
        if (days <= 10) {
          out.push({ t: days <= 3 ? 'bad' : 'warn', i: '⏳', m: `${it.name} stock will last approximately ${days} day${days === 1 ? '' : 's'} at current usage.` });
        }
      }
    });

    /* Inventory criticals */
    const critical = (d.inventory.items || []).filter(i => i.status === 'critical');
    const low = (d.inventory.items || []).filter(i => i.status === 'low');
    if (critical.length) out.push({ t: 'bad', i: '🚨', m: `${critical.length} item${critical.length === 1 ? '' : 's'} out of stock: ${critical.slice(0, 4).map(i => i.name).join(', ')}${critical.length > 4 ? '…' : ''}.` });
    if (low.length) out.push({ t: 'warn', i: '⚠️', m: `${low.length} item${low.length === 1 ? '' : 's'} below reorder level — reorder soon.` });

    /* Orders */
    if (d.orders.total > 0) {
      const pct = Math.round((d.orders.pending / d.orders.total) * 100);
      out.push({ t: pct > 50 ? 'warn' : 'good', i: '🚛', m: `${d.orders.pending} of ${d.orders.total} orders pending (${pct}%) — ${money(d.orders.totalValue)} pipeline.` });
    }

    /* Manufacturing trend */
    const byDate = d.manufacturing.byDate || [];
    if (byDate.length >= 2) {
      const first = byDate[0].value, last = byDate[byDate.length - 1].value;
      if (first > 0) {
        const chg = Math.round(((last - first) / first) * 100);
        if (Math.abs(chg) >= 10) {
          out.push({ t: chg >= 0 ? 'good' : 'warn', i: chg >= 0 ? '📈' : '📉', m: `Daily production ${chg >= 0 ? 'up' : 'down'} ${Math.abs(chg)}% from start to end of range.` });
        }
      }
    }

    const panel = document.getElementById('dash_insightsPanel');
    if (!out.length) { panel.innerHTML = '<div class="dash-empty">Not enough data to generate insights for this range.</div>'; return; }
    panel.innerHTML = out.map(o => `
      <div class="dash-insight ${o.t}">
        <span class="dash-insight-icon">${o.i}</span>
        <span class="dash-insight-text">${esc(o.m)}</span>
      </div>`).join('');
  }

  /* ════════════════════════════════════════════════════════════
     SMALL RENDER HELPERS
  ════════════════════════════════════════════════════════════ */
  function topNwithOther(arr, key, n) {
    if (!arr || arr.length <= n) return (arr || []).filter(d => d[key] > 0);
    const top = arr.slice(0, n).filter(d => d[key] > 0);
    const rest = arr.slice(n).reduce((a, d) => a + d[key], 0);
    if (rest > 0) { const o = { name: 'Other' }; o[key] = Math.round(rest * 1000) / 1000; top.push(o); }
    return top;
  }
  function emptyRow(cols) { return `<tr><td colspan="${cols}" class="dash-empty" style="padding:18px;">No data</td></tr>`; }
  function setInsight(id, text) { const el = document.getElementById(id); if (el) el.textContent = text; }
  function clearCanvas(id) { if (_charts[id]) { try { _charts[id].destroy(); } catch (e) {} delete _charts[id]; } }

  /* ════════════════════════════════════════════════════════════
     ORCHESTRATION
  ════════════════════════════════════════════════════════════ */
  function getFilters() {
    return {
      asOnDate: document.getElementById('dash_asOn').value || '',
      fromDate: document.getElementById('dash_from').value || '',
      toDate: document.getElementById('dash_to').value || ''
    };
  }

  async function refresh() {
    if (_inFlight) return;
    _inFlight = true;
    const overlay = document.getElementById('dash_loading');
    overlay.classList.remove('hidden');
    try {
      const filters = getFilters();
      const data = await fetchData(filters);
      document.getElementById('dash_source').textContent = '🔗 ' + (data.source || 'Local');

      renderKpis(data.kpis);
      renderSales(data.sales);
      renderCustomers(data.customers);
      renderRawMaterial(data.rawMaterial);
      renderManufacturing(data.manufacturing);
      renderOrders(data.orders);
      renderMilk(data.milk);
      renderInventory(data.inventory);
      renderInsights(data);

      if (data.source === 'Local') toast('📴 Showing local data (Sheets unavailable).', 'error');
    } catch (e) {
      console.error('[DASH] refresh failed', e);
      toast('⚠️ Could not load dashboard data.', 'error');
    } finally {
      overlay.classList.add('hidden');
      _inFlight = false;
    }
  }

  function setDefaultFilters() {
    /* Default range: first day of current month → today; As-On = today */
    const now = new Date();
    const first = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-01';
    document.getElementById('dash_from').value = first;
    document.getElementById('dash_to').value = todayISO();
    document.getElementById('dash_asOn').value = todayISO();
  }

  /* ════════════════════════════════════════════════════════════
     INIT
  ════════════════════════════════════════════════════════════ */
  function init(user) {
    currentUser = user;

    if (!chartReady()) {
      toast('⚠️ Chart library failed to load — tables still work.', 'error');
    }

    setDefaultFilters();

    /* Auto-refresh on any filter change (debounced) */
    let _t = null;
    const onChange = () => { clearTimeout(_t); _t = setTimeout(refresh, 250); };
    ['dash_asOn', 'dash_from', 'dash_to'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('change', onChange);
    });

    document.getElementById('dash_refresh').addEventListener('click', refresh);
    document.getElementById('dash_reset').addEventListener('click', function () {
      setDefaultFilters();
      refresh();
    });

    refresh();
  }

  /* ── Public API ── */
  return { init };

})();
