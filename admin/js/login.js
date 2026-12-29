/**
 * Login page controller (external script to comply with strict CSP: script-src 'self')
 */
(function () {
  'use strict';

  document.addEventListener('DOMContentLoaded', async () => {
    const form = document.getElementById('admin-login-form');
    const alertBox = document.getElementById('login-alert');
    const submitBtn = document.getElementById('submit-login-btn');
    const togglePwdBtn = document.getElementById('toggle-pwd-btn');
    const pwdInput = document.getElementById('password');
    const userInput = document.getElementById('username');
    const rememberInput = document.getElementById('remember-me');

    function showAlert(message, type) {
      alertBox.className = 'login-alert ' + (type || 'error');
      alertBox.textContent = message;
      alertBox.setAttribute('role', 'alert');
    }

    function clearAlert() {
      alertBox.className = 'login-alert';
      alertBox.textContent = '';
    }

    // Server already redirects authenticated users from /admin/login -> /admin (302).
    // Initialize CSRF protection token before login (avoids spurious 401 console log).
    try {
      await window.SchoolAuth.fetchLoginCsrf();
    } catch {
      showAlert('Could not reach the authentication server. Please ensure the secure server is running.', 'error');
      if (submitBtn) submitBtn.disabled = true;
    }

    if (togglePwdBtn && pwdInput) {
      togglePwdBtn.addEventListener('click', () => {
        const isPwd = pwdInput.type === 'password';
        pwdInput.type = isPwd ? 'text' : 'password';
        togglePwdBtn.setAttribute('aria-label', isPwd ? 'Hide password' : 'Show password');
      });
    }

    if (!form) return;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearAlert();

      const username = userInput.value.trim();
      const password = pwdInput.value;
      const rememberMe = rememberInput ? rememberInput.checked : false;

      if (!username || !password) {
        showAlert('Please enter your username/email and password.', 'error');
        return;
      }

      submitBtn.disabled = true;
      submitBtn.classList.add('is-loading');
      const originalLabel = submitBtn.dataset.label || 'Sign In to Dashboard';
      submitBtn.textContent = 'Verifying...';

      try {
        const result = await window.SchoolAuth.login(username, password, rememberMe);
        if (result.success) {
          showAlert('Signed in securely. Redirecting to dashboard...', 'success');
          window.location.replace('/admin');
          return;
        }
        showAlert(result.message || 'Invalid credentials.', result.status === 429 ? 'warning' : 'error');
        pwdInput.value = '';
        pwdInput.focus();
      } catch {
        showAlert('Network error while signing in. Please try again.', 'error');
      } finally {
        submitBtn.disabled = false;
        submitBtn.classList.remove('is-loading');
        submitBtn.textContent = originalLabel;
      }
    });
  });
})();
