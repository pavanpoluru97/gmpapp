/**
 * ================================================================
 * GoldenMilkProducts Accounts — script.js  (v4)
 * Added: Role-based access control (RBAC)
 * FIX v4: Added missing initEmployeePage() function body
 *
 * Role permissions:
 *   Owner      → All 10 modules
 *   Supervisor → All except Dashboard
 *   Employee   → Milk Procurement, Product Manufacturing, Sales only
 *   Manager    → All except Dashboard (same as Supervisor)
 * ================================================================
 */

/* ── Dummy users ─────────────────────────────────────────────── */
const USERS = [
  { id: 'pavansai',   password: 'IIFLW_ibs_123', name: 'Admin',        role: 'Owner'      },
  { id: 'admin',      password: 'admin123',       name: 'Admin',        role: 'Owner'      },
  { id: 'user1',      password: 'pass1',          name: 'Ravi Kumar',   role: 'Supervisor' },
  { id: 'meena',      password: 'pass2',          name: 'Meena', role: 'Employee'   },
  { id: 'manager',    password: 'mgr2024',        name: 'Priya Sharma', role: 'Manager'    },
];

/* ── All modules in display order ────────────────────────────── */
const ALL_MODULES = [
  'Masters',
  'Raw Materials',
  'Employees',
  'Inventory Stock',
  'Product Availability',
  'Milk Procurement',
  'Product Manufacturing',
  'Sales',
  'Orders & Advances',
  'Dashboard',
  'Overhead Costs',
  'Other Expenses',
  'Losses',
];

/* ── Role → allowed modules ──────────────────────────────────── */
const ROLE_ACCESS = {
  'Owner': ALL_MODULES,

  'Supervisor': ALL_MODULES.filter(m => m !== 'Dashboard'),

  'Manager': ALL_MODULES.filter(m => m !== 'Dashboard'),

  'Employee': [
    'Milk Procurement',
    'Product Manufacturing',
    'Sales',
    'Overhead Costs',
    'Other Expenses',
    'Losses',
  ],
};

/* ── Emoji for each module (used in modal) ───────────────────── */
const MODULE_EMOJI = {
  'Masters':               '⚙️',
  'Raw Materials':         '🌾',
  'Employees':             '👷',
  'Inventory Stock':       '📦',
  'Product Availability':  '🧴',
  'Milk Procurement':      '🥛',
  'Product Manufacturing': '🏭',
  'Sales':                 '💰',
  'Orders & Advances':     '🚛',
  'Dashboard':             '📊',
  'Overhead Costs':        '🏗️',
  'Other Expenses':        '🧾',
  'Losses':                '📉',
};

/* ── Helpers ─────────────────────────────────────────────────── */
function currentPage() {
  const path = window.location.pathname;
  return path.substring(path.lastIndexOf('/') + 1) || 'index.html';
}

function formatDate(date) {
  return date.toLocaleDateString('en-IN', {
    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric'
  });
}

function saveSession(user) {
  sessionStorage.setItem('gmp_user', JSON.stringify(user));
}

function getSession() {
  const data = sessionStorage.getItem('gmp_user');
  return data ? JSON.parse(data) : null;
}

function clearSession() {
  sessionStorage.removeItem('gmp_user');
}

function getAllowedModules(role) {
  return ROLE_ACCESS[role] || [];
}

/* ================================================================
   LOGIN PAGE
================================================================ */
function initLoginPage() {
  const loginBtn   = document.getElementById('loginBtn');
  const userIdEl   = document.getElementById('userId');
  const passwordEl = document.getElementById('password');
  const errorBox   = document.getElementById('loginError');
  const loadingEl  = document.getElementById('loginLoading');
  const togglePw   = document.getElementById('togglePw');

  if (getSession()) { window.location.href = 'index.html'; return; }

  if (togglePw) {
    togglePw.addEventListener('click', function () {
      const show = passwordEl.type === 'password';
      passwordEl.type      = show ? 'text' : 'password';
      togglePw.textContent = show ? '🙈' : '👁️';
      passwordEl.focus();
    });
  }

  function showError(msg) {
    errorBox.textContent = '❌  ' + msg;
    errorBox.classList.remove('hidden');
    errorBox.classList.add('shake');
    setTimeout(() => errorBox.classList.remove('shake'), 400);
    setTimeout(() => errorBox.classList.add('hidden'), 4000);
  }

  function hideError() { errorBox.classList.add('hidden'); }

  userIdEl.addEventListener('input', hideError);
  passwordEl.addEventListener('input', hideError);

  function attemptLogin() {
    const uid  = userIdEl.value.trim();
    const pass = passwordEl.value;

    if (!uid)  { showError('Please enter your User ID.');  userIdEl.focus();   return; }
    if (!pass) { showError('Please enter your Password.'); passwordEl.focus(); return; }

    loginBtn.disabled = true;
    loadingEl.classList.remove('hidden');

    setTimeout(function () {
      const matched = USERS.find(
        u => u.id.toLowerCase() === uid.toLowerCase() && u.password === pass
      );

      if (matched) {
        saveSession(matched);
        window.location.href = 'index.html';
      } else {
        loadingEl.classList.add('hidden');
        loginBtn.disabled = false;
        passwordEl.value  = '';
        passwordEl.focus();
        showError('Wrong User ID or Password. Please try again.');
      }
    }, 800);
  }

  loginBtn.addEventListener('click', attemptLogin);
  [userIdEl, passwordEl].forEach(el => {
    el.addEventListener('keydown', e => { if (e.key === 'Enter') attemptLogin(); });
  });
}

/* ================================================================
   HOME PAGE
================================================================ */
function initHomePage() {
  const user = getSession();
  if (!user) { window.location.href = 'login.html'; return; }

  const loggedInUserEl = document.getElementById('loggedInUser');
  const welcomeUserEl  = document.getElementById('welcomeUser');
  if (loggedInUserEl) loggedInUserEl.textContent = user.name;
  if (welcomeUserEl)  welcomeUserEl.textContent  = user.name;

  const currentDateEl = document.getElementById('currentDate');
  if (currentDateEl) currentDateEl.textContent = formatDate(new Date());

  const fyEl = document.getElementById('footerYear');
  if (fyEl) fyEl.textContent = new Date().getFullYear();

  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', function () {
      if (confirm('Are you sure you want to logout?')) {
        clearSession();
        window.location.href = 'login.html';
      }
    });
  }

  applyRoleAccess(user.role);

  const userPill = document.querySelector('.header-user-pill');
  if (userPill) {
    const roleEmoji = { Owner: '👑', Supervisor: '🧑‍💼', Employee: '👷', Manager: '🧑‍💼' };
    const badge = document.createElement('span');
    badge.style.cssText =
      'background:#fff3; border-radius:8px; padding:2px 8px; font-size:0.75rem; font-weight:800; margin-left:4px;';
    badge.textContent = (roleEmoji[user.role] || '') + ' ' + user.role;
    userPill.appendChild(badge);
  }

  initCards();
}

/* ── Role-based card visibility ──────────────────────────────── */
function applyRoleAccess(role) {
  const allowed = getAllowedModules(role);
  const cards   = document.querySelectorAll('.nav-card');

  cards.forEach(function (card) {
    const moduleName = card.getAttribute('data-module');
    if (!allowed.includes(moduleName)) {
      card.style.display = 'none';
    }
  });
}

/* ── Card clicks ─────────────────────────────────────────────── */
function initCards() {
  const cards      = document.querySelectorAll('.nav-card');
  const modal      = document.getElementById('modal');
  const modalEmoji = document.getElementById('modalEmoji');
  const modalName  = document.getElementById('modalName');
  const modalClose = document.getElementById('modalClose');

  if (!cards.length || !modal) return;

  cards.forEach(function (card) {
    if (card.style.display === 'none') return;

    card.addEventListener('click', function () {
      const moduleName = card.getAttribute('data-module');
      const link       = card.getAttribute('data-link');

      if (link) {
        window.location.href = link;
        return;
      }

      const emoji = MODULE_EMOJI[moduleName] || '📋';
      modalEmoji.textContent = emoji;
      modalName.textContent  = moduleName;
      modal.classList.remove('hidden');
      modalClose.focus();
    });
  });

  function closeModal() { modal.classList.add('hidden'); }
  if (modalClose) modalClose.addEventListener('click', closeModal);
  modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
}

/* ================================================================
   ROUTER — detect page and init
================================================================ */
document.addEventListener('DOMContentLoaded', function () {
  const page = currentPage();
  if (page === 'login.html' || page === '') {
    initLoginPage();
  } else if (page === 'index.html' || page === '/') {
    initHomePage();
  } else if (page === 'masters.html') {
    initMastersPage();
  } else if (page === 'milkprocurement.html') {
    initMilkProcurementPage();
  } else if (page === 'manufacturing.html') {
    initManufacturingPage();
  } else if (page === 'employee.html') {
    initEmployeePage();
  } else if (page === 'sales.html') {
    initSalesPage();
  } else if (page === 'orders.html') {
    initOrdersPage();
  } else if (page === 'productavailability.html') {
    initProductAvailabilityPage();
  } else if (page === 'inventory.html') {
    initInventoryPage();
  } else if (page === 'dashboard.html') {
    initDashboardPage();
  }
});

/* ── Shared header wiring helper — used by all sub-pages ─────── */
function wireSubPageHeader(user) {
  const loggedInUserEl = document.getElementById('loggedInUser');
  if (loggedInUserEl) loggedInUserEl.textContent = user.name;

  const dateEl = document.getElementById('currentDate');
  if (dateEl) dateEl.textContent = formatDate(new Date());

  const fyEl = document.getElementById('footerYear');
  if (fyEl) fyEl.textContent = new Date().getFullYear();

  const userPill = document.querySelector('.header-user-pill');
  if (userPill) {
    const roleEmoji = { Owner: '👑', Supervisor: '🧑‍💼', Employee: '👷', Manager: '🧑‍💼' };
    const badge = document.createElement('span');
    badge.style.cssText =
      'background:#fff3;border-radius:8px;padding:2px 8px;font-size:0.75rem;font-weight:800;margin-left:4px;';
    badge.textContent = (roleEmoji[user.role] || '') + ' ' + user.role;
    userPill.appendChild(badge);
  }

  const backBtn = document.getElementById('backHomeBtn');
  if (backBtn) backBtn.addEventListener('click', function () {
    window.location.href = 'index.html';
  });

  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', function () {
      if (confirm('Are you sure you want to logout?')) {
        clearSession();
        window.location.href = 'login.html';
      }
    });
  }
}

/* ================================================================
   MASTERS PAGE
================================================================ */
function initMastersPage() {
  const user = getSession();
  if (!user) { window.location.href = 'login.html'; return; }
  wireSubPageHeader(user);
  if (window.MastersApp) window.MastersApp.init(user);
}

/* ================================================================
   MILK PROCUREMENT PAGE
================================================================ */
function initMilkProcurementPage() {
  const user = getSession();
  if (!user) { window.location.href = 'login.html'; return; }
  wireSubPageHeader(user);
  if (window.MilkProcurementApp) window.MilkProcurementApp.init(user);
}

/* ================================================================
   MANUFACTURING PAGE
================================================================ */
function initManufacturingPage() {
  const user = getSession();
  if (!user) { window.location.href = 'login.html'; return; }
  wireSubPageHeader(user);
  if (window.ManufacturingApp) window.ManufacturingApp.init(user);
}

/* ================================================================
   EMPLOYEE ATTENDANCE PAGE
   FIX: This function was missing from the previous script.js —
   the router called it but it didn't exist, so the back button,
   logout, header, and EmployeeAttendanceApp.init() never ran.
================================================================ */
function initEmployeePage() {
  const user = getSession();
  if (!user) { window.location.href = 'login.html'; return; }
  wireSubPageHeader(user);
  if (window.EmployeeAttendanceApp) window.EmployeeAttendanceApp.init(user);
}

/* ================================================================
   SALES PAGE
================================================================ */
function initSalesPage() {
  const user = getSession();
  if (!user) { window.location.href = 'login.html'; return; }
  wireSubPageHeader(user);
  if (window.SalesApp) window.SalesApp.init(user);
}

/* ================================================================
   ORDERS PAGE
================================================================ */
function initOrdersPage() {
  const user = getSession();
  if (!user) { window.location.href = 'login.html'; return; }
  wireSubPageHeader(user);
  if (window.OrdersModule) window.OrdersModule.init(user);
}

/* ================================================================
   PRODUCT AVAILABILITY PAGE
================================================================ */
function initProductAvailabilityPage() {
  const user = getSession();
  if (!user) { window.location.href = 'login.html'; return; }
  wireSubPageHeader(user);
  if (window.ProductAvailabilityApp) window.ProductAvailabilityApp.init(user);
}

/* ================================================================
   INVENTORY PAGE
================================================================ */
function initInventoryPage() {
  const user = getSession();
  if (!user) { window.location.href = 'login.html'; return; }
  wireSubPageHeader(user);
  if (window.InventoryApp) window.InventoryApp.init(user);
}

/* ================================================================
   DASHBOARD PAGE
   Read-only analytics. Owner-only access is already enforced by
   ROLE_ACCESS on the home grid; this guards direct URL access too.
================================================================ */
function initDashboardPage() {
  const user = getSession();
  if (!user) { window.location.href = 'login.html'; return; }

  /* Respect the same role rules used on the home cards */
  if (!getAllowedModules(user.role).includes('Dashboard')) {
    alert('You do not have access to the Dashboard.');
    window.location.href = 'index.html';
    return;
  }

  wireSubPageHeader(user);
  if (window.DashboardApp) window.DashboardApp.init(user);
}