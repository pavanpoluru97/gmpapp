/* ================================================================
   PATCH — script.js additions for Employee Attendance module
   INSTRUCTIONS:
     1. Open your existing script.js
     2. Find the DOMContentLoaded router block (around line 301)
     3. Add ONE new else-if INSIDE the router:

          } else if (page === 'employee.html') {
            initEmployeePage();
          }

     4. Paste the initEmployeePage() function below at the END of script.js
        (after the closing brace of initManufacturingPage).
   DO NOT remove or modify any existing code.
================================================================ */

/* ──────────────────────────────────────────────────────────────────
   ADD INSIDE the DOMContentLoaded router (just before the closing });)
   ──────────────────────────────────────────────────────────────────
   Replace this block in script.js:

     } else if (page === 'manufacturing.html') {
       initManufacturingPage();
     }
   });

   With:

     } else if (page === 'manufacturing.html') {
       initManufacturingPage();
     } else if (page === 'employee.html') {
       initEmployeePage();
     }
   });
   ──────────────────────────────────────────────────────────────── */

/* ================================================================
   EMPLOYEE ATTENDANCE PAGE — auth guard + header wiring
   Append this function to the END of script.js
================================================================ */
function initEmployeePage() {
  const user = getSession();
  if (!user) { window.location.href = 'login.html'; return; }

  /* Header — user name */
  const loggedInUserEl = document.getElementById('loggedInUser');
  if (loggedInUserEl) loggedInUserEl.textContent = user.name;

  /* Header — date */
  const dateEl = document.getElementById('currentDate');
  if (dateEl) dateEl.textContent = formatDate(new Date());

  /* Footer year */
  const fyEl = document.getElementById('footerYear');
  if (fyEl) fyEl.textContent = new Date().getFullYear();

  /* Role badge — same pattern as all other pages */
  const userPill = document.querySelector('.header-user-pill');
  if (userPill) {
    const roleEmoji = { Owner: '👑', Supervisor: '🧑‍💼', Employee: '👷', Manager: '🧑‍💼' };
    const badge = document.createElement('span');
    badge.style.cssText =
      'background:#fff3;border-radius:8px;padding:2px 8px;font-size:0.75rem;font-weight:800;margin-left:4px;';
    badge.textContent = (roleEmoji[user.role] || '') + ' ' + user.role;
    userPill.appendChild(badge);
  }

  /* Back to home button */
  const backBtn = document.getElementById('backHomeBtn');
  if (backBtn) backBtn.addEventListener('click', () => { window.location.href = 'index.html'; });

  /* Logout */
  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', function () {
      if (confirm('Are you sure you want to logout?')) {
        clearSession();
        window.location.href = 'login.html';
      }
    });
  }

  /* Hand off to EmployeeAttendanceApp (employee.js) */
  if (window.EmployeeAttendanceApp) window.EmployeeAttendanceApp.init(user);
}
