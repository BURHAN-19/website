/**
 * The Ambassadors of Knowledge — Protected Admin Dashboard Controller
 * Served strictly behind server-side session auth (/admin/assets/admin.js).
 * Zero inline event handlers (strict CSP compliant), full XSS escaping, CSRF-protected API calls.
 */
(function () {
  'use strict';

  const state = {
    user: null,
    stats: null,
    website_content: {},
    settings: {},
    notices: [],
    events: [],
    gallery: [],
    staff: [],
    inquiries: [],
    students: [],
    fee_records: [],
    classes: [],
    audit_logs: [],
    activeRequests: 0,
  };

  // Safe Helpers
  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function safeUrl(url) {
    if (!url) return '';
    const s = String(url).trim();
    if (s.startsWith('/') && !s.startsWith('//') && !s.includes('..')) return s;
    try {
      const u = new URL(s);
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.href;
      return '';
    } catch {
      return '';
    }
  }

  function setVal(id, val) {
    const el = document.getElementById(id);
    if (el) el.value = val !== undefined && val !== null ? String(val) : '';
  }

  function getVal(id) {
    const el = document.getElementById(id);
    return el ? el.value.trim() : '';
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleDateString('en-PK', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function startLoading() {
    state.activeRequests += 1;
    document.getElementById('global-loading-bar')?.classList.add('active');
  }

  function stopLoading() {
    state.activeRequests = Math.max(0, state.activeRequests - 1);
    if (state.activeRequests === 0) {
      document.getElementById('global-loading-bar')?.classList.remove('active');
    }
  }

  // Toast Notifications (textContent safe)
  function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const span = document.createElement('span');
    span.textContent = message;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast-close';
    closeBtn.setAttribute('aria-label', 'Dismiss notification');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => toast.remove());
    toast.appendChild(span);
    toast.appendChild(closeBtn);
    container.appendChild(toast);
    setTimeout(() => {
      toast.classList.add('leaving');
      setTimeout(() => toast.remove(), 260);
    }, 3800);
  }

  // Custom Confirmation Modal (replaces native confirm())
  let confirmResolver = null;
  function confirmDialog({ title = 'Confirm Action', message = 'Are you sure?', okLabel = 'Delete', danger = true } = {}) {
    const modal = document.getElementById('modal-confirm');
    document.getElementById('confirm-modal-title').textContent = title;
    document.getElementById('confirm-modal-message').textContent = message;
    const okBtn = document.getElementById('confirm-btn-ok');
    okBtn.textContent = okLabel;
    okBtn.className = danger ? 'btn btn-danger' : 'btn btn-primary';
    modal.classList.add('active');
    return new Promise((resolve) => { confirmResolver = resolve; });
  }

  function resolveConfirm(result) {
    const modal = document.getElementById('modal-confirm');
    modal.classList.remove('active');
    if (confirmResolver) {
      const fn = confirmResolver;
      confirmResolver = null;
      fn(result);
    }
  }

  function openModal(id) {
    document.getElementById(id)?.classList.add('active');
  }

  function closeModal(id) {
    document.getElementById(id)?.classList.remove('active');
  }

  // Empty State Builder
  function renderEmptyState(title, desc, actionLabel, actionAttr) {
    return `
      <div class="empty-state">
        <div class="empty-state-icon">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="18" height="18" rx="3"></rect><line x1="8" y1="12" x2="16" y2="12"></line></svg>
        </div>
        <h4>${escapeHtml(title)}</h4>
        <p>${escapeHtml(desc)}</p>
        ${actionLabel ? `<button type="button" class="btn btn-sm btn-primary" ${actionAttr}>${escapeHtml(actionLabel)}</button>` : ''}
      </div>
    `;
  }

  // Dropzone Controller
  function setDropzoneValue(hiddenInputId, url) {
    const input = document.getElementById(hiddenInputId);
    if (input) input.value = url || '';
    const zone = document.querySelector(`.dropzone[data-upload-target="${hiddenInputId}"]`);
    if (!zone) return;
    const prompt = zone.querySelector('.dropzone-prompt');
    const preview = zone.querySelector('.dropzone-preview');
    const img = preview?.querySelector('img');
    const clean = safeUrl(url);
    if (clean && img) {
      img.src = clean;
      preview.hidden = false;
      if (prompt) prompt.hidden = true;
    } else {
      if (img) img.removeAttribute('src');
      if (preview) preview.hidden = true;
      if (prompt) prompt.hidden = false;
    }
  }

  function initDropzones() {
    document.querySelectorAll('.dropzone').forEach((zone) => {
      const targetId = zone.getAttribute('data-upload-target');
      const fileInput = zone.querySelector('.dropzone-input');
      const clearBtn = zone.querySelector('.dropzone-clear');

      async function handleFile(file) {
        if (!file) return;
        zone.classList.add('uploading');
        startLoading();
        try {
          const res = await window.AdminAPI.uploadImage(file);
          setDropzoneValue(targetId, res.url);
          showToast('Image uploaded successfully.', 'success');
        } catch (err) {
          showToast(err.message || 'Image upload failed.', 'error');
        } finally {
          zone.classList.remove('uploading');
          stopLoading();
        }
      }

      if (fileInput) {
        fileInput.addEventListener('change', () => {
          const f = fileInput.files && fileInput.files[0];
          fileInput.value = '';
          if (f) handleFile(f);
        });
      }

      ['dragenter', 'dragover'].forEach((evtName) => {
        zone.addEventListener(evtName, (e) => {
          e.preventDefault();
          zone.classList.add('dragover');
        });
      });
      ['dragleave', 'drop'].forEach((evtName) => {
        zone.addEventListener(evtName, (e) => {
          e.preventDefault();
          zone.classList.remove('dragover');
        });
      });
      zone.addEventListener('drop', (e) => {
        const f = e.dataTransfer?.files?.[0];
        if (f) handleFile(f);
      });
      if (clearBtn) {
        clearBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          setDropzoneValue(targetId, '');
        });
      }
    });
  }

  // Live Site Preview
  function openPreview(page) {
    const select = document.getElementById('preview-page-select');
    const iframe = document.getElementById('live-preview-iframe');
    const openTab = document.getElementById('preview-open-tab');
    const target = page || (select ? select.value : '/index.html');
    if (select) select.value = target;
    const busted = `${target}${target.includes('?') ? '&' : '?'}preview=${Date.now()}`;
    if (iframe) iframe.src = busted;
    if (openTab) openTab.href = target;
    openModal('modal-preview');
  }

  function refreshPreviewIfOpen() {
    const modal = document.getElementById('modal-preview');
    if (modal && modal.classList.contains('active')) {
      const target = document.getElementById('preview-page-select')?.value || '/index.html';
      const iframe = document.getElementById('live-preview-iframe');
      if (iframe) iframe.src = `${target}?preview=${Date.now()}`;
    }
  }

  // Navigation & Sidebar
  function switchView(viewName) {
    document.querySelectorAll('.sidebar-item[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-view') === viewName);
    });
    document.querySelectorAll('.admin-view').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `view-${viewName}`);
    });
    const activeBtn = document.querySelector(`.sidebar-item[data-view="${viewName}"]`);
    const title = activeBtn?.querySelector('span')?.textContent || 'Dashboard';
    const titleEl = document.getElementById('header-view-title');
    const bcEl = document.getElementById('header-breadcrumb-view');
    if (titleEl) titleEl.textContent = title;
    if (bcEl) bcEl.textContent = title;

    document.getElementById('admin-sidebar')?.classList.remove('mobile-open');
    document.getElementById('sidebar-backdrop')?.classList.remove('active');

    if (viewName === 'dashboard') renderDashboard();
    if (viewName === 'cms') renderCMSForm();
    if (viewName === 'notices') renderNotices();
    if (viewName === 'events') renderEvents();
    if (viewName === 'gallery') renderGallery();
    if (viewName === 'staff') renderStaff();
    if (viewName === 'inquiries') renderInquiries();
    if (viewName === 'students') renderStudents();
    if (viewName === 'fees') renderFees();
    if (viewName === 'settings') renderSettings();
  }

  function initLayoutControls() {
    const layout = document.getElementById('admin-layout');
    const sidebar = document.getElementById('admin-sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    const collapseBtn = document.getElementById('sidebar-collapse-btn');
    const mobileBtn = document.getElementById('mobile-sidebar-toggle');

    // UI-only sidebar collapse preference
    if (localStorage.getItem('aok_ui_sidebar_collapsed') === '1') {
      layout?.classList.add('sidebar-collapsed');
      collapseBtn?.setAttribute('aria-label', 'Expand sidebar');
    }

    collapseBtn?.addEventListener('click', () => {
      const collapsed = layout?.classList.toggle('sidebar-collapsed');
      collapseBtn.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
      localStorage.setItem('aok_ui_sidebar_collapsed', collapsed ? '1' : '0');
    });

    mobileBtn?.addEventListener('click', () => {
      sidebar?.classList.toggle('mobile-open');
      backdrop?.classList.toggle('active');
    });

    backdrop?.addEventListener('click', () => {
      sidebar?.classList.remove('mobile-open');
      backdrop?.classList.remove('active');
    });

    // User menu dropdown
    const trigger = document.getElementById('user-menu-trigger');
    const menu = document.getElementById('user-menu-dropdown');
    trigger?.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = menu.classList.toggle('open');
      trigger.setAttribute('aria-expanded', String(open));
    });
    document.addEventListener('click', () => {
      menu?.classList.remove('open');
      trigger?.setAttribute('aria-expanded', 'false');
    });

    document.getElementById('menu-change-password')?.addEventListener('click', () => {
      switchView('settings');
      setTimeout(() => document.getElementById('pwd-current')?.focus(), 100);
    });

    // Sidebar view links
    document.querySelectorAll('.sidebar-item[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.getAttribute('data-view')));
    });

    // Close modals
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
    });
    document.querySelectorAll('.modal-backdrop').forEach((bd) => {
      bd.addEventListener('click', (e) => {
        if (e.target === bd) {
          if (bd.id === 'modal-confirm') resolveConfirm(false);
          else bd.classList.remove('active');
        }
      });
    });

    // Confirmation modal buttons
    document.getElementById('confirm-btn-ok')?.addEventListener('click', () => resolveConfirm(true));
    document.getElementById('confirm-btn-cancel')?.addEventListener('click', () => resolveConfirm(false));
    document.getElementById('confirm-cancel-x')?.addEventListener('click', () => resolveConfirm(false));

    // ESC key closes top modal
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (document.getElementById('modal-confirm')?.classList.contains('active')) resolveConfirm(false);
        else document.querySelectorAll('.modal-backdrop.active').forEach((m) => m.classList.remove('active'));
      }
    });

    // Logout buttons
    document.querySelectorAll('.action-logout').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Sign Out',
          message: 'End your admin session and invalidate your session cookie?',
          okLabel: 'Sign Out',
          danger: false,
        });
        if (ok) await window.SchoolAuth.logout();
      });
    });

    // Preview triggers
    ['btn-top-preview', 'sidebar-open-preview', 'quick-open-preview', 'cms-btn-preview'].forEach((id) => {
      document.getElementById(id)?.addEventListener('click', () => openPreview('/index.html'));
    });
    document.getElementById('btn-top-inquiries')?.addEventListener('click', () => switchView('inquiries'));
    document.getElementById('preview-page-select')?.addEventListener('change', (e) => openPreview(e.target.value));
    document.getElementById('preview-refresh-btn')?.addEventListener('click', refreshPreviewIfOpen);
    document.querySelectorAll('.preview-vp').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.preview-vp').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const iframe = document.getElementById('live-preview-iframe');
        if (iframe) iframe.style.width = btn.getAttribute('data-vp') || '100%';
      });
    });

    // Quick navigation & actions
    document.addEventListener('click', (e) => {
      const navTarget = e.target.closest('[data-nav]');
      if (navTarget && !navTarget.classList.contains('sidebar-item')) {
        switchView(navTarget.getAttribute('data-nav'));
        return;
      }
      const quick = e.target.closest('[data-quick]');
      if (quick) {
        const act = quick.getAttribute('data-quick');
        if (act === 'new-notice') openNoticeModal(null);
        if (act === 'new-event') openEventModal(null);
        if (act === 'new-gallery') openGalleryModal(null);
        if (act === 'new-staff') openStaffModal(null);
      }
    });
  }

  function renderUserIdentity() {
    const u = state.user;
    if (!u) return;
    document.querySelectorAll('.sidebar-user-name, .header-user-name').forEach((el) => { el.textContent = u.name; });
    document.querySelectorAll('.sidebar-user-role, .header-user-role').forEach((el) => { el.textContent = u.role || 'Admin'; });
    const av = safeUrl(u.avatar) || '/assets/images/principal.jpg';
    document.querySelectorAll('.sidebar-user-avatar, .header-user-avatar').forEach((el) => { el.src = av; });
  }

  function updateStatsAndBadges() {
    const countPub = (arr) => ({
      total: arr.length,
      published: arr.filter((x) => x.status === 'published').length,
      draft: arr.filter((x) => x.status !== 'published').length,
    });
    const n = countPub(state.notices);
    const ev = countPub(state.events);
    const g = countPub(state.gallery);
    const f = countPub(state.staff);
    const newInq = state.inquiries.filter((i) => i.status === 'new').length;
    const totalBilled = state.fee_records.reduce((s, r) => s + (Number(r.netPayable) || 0), 0);
    const totalPaid = state.fee_records.filter((r) => r.status === 'paid').reduce((s, r) => s + (Number(r.netPayable) || 0), 0);
    const recovery = totalBilled > 0 ? Math.round((totalPaid / totalBilled) * 100) : 0;

    const setText = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
    setText('kpi-notices-total', String(n.total));
    setText('kpi-notices-sub', `${n.published} published • ${n.draft} draft`);
    setText('kpi-events-total', String(ev.total));
    setText('kpi-events-sub', `${ev.published} published • ${ev.draft} draft`);
    setText('kpi-gallery-total', String(g.total));
    setText('kpi-gallery-sub', `${g.published} published • ${g.draft} draft`);
    setText('kpi-inquiries-total', String(state.inquiries.length));
    setText('kpi-inquiries-sub', newInq > 0 ? `${newInq} new unread` : 'All caught up');

    setText('mini-students', String(state.students.length));
    setText('mini-faculty', String(f.total));
    setText('mini-recovery', `${recovery}%`);

    const setBadge = (id, count) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = String(count);
      el.style.display = count > 0 ? 'inline-flex' : 'none';
    };
    setBadge('badge-inquiries-count', newInq);
    setBadge('header-inquiries-badge', newInq);
    setBadge('badge-notices-count', n.published);
    setBadge('badge-events-count', ev.published);
  }

  function renderDashboard() {
    updateStatsAndBadges();
    const feed = document.getElementById('dashboard-recent-inquiries');
    if (!feed) return;
    const recent = state.inquiries.slice(0, 5);
    if (!recent.length) {
      feed.innerHTML = renderEmptyState('No inquiries yet', 'New inquiries from the public contact form will appear here automatically.');
      return;
    }
    feed.innerHTML = recent.map((inq) => `
      <div class="feed-row">
        <div>
          <div class="feed-title">${escapeHtml(inq.parentName)}</div>
          <div class="feed-meta">Child: ${escapeHtml(inq.studentName)} • ${escapeHtml(inq.grade)}</div>
        </div>
        <div class="feed-right">
          <span class="badge ${inq.status === 'new' ? 'badge-primary' : inq.status === 'admitted' ? 'badge-success' : 'badge-warning'}">${escapeHtml(inq.status.replace('_', ' '))}</span>
          <div class="feed-date">${formatDate(inq.createdAt)}</div>
        </div>
      </div>
    `).join('');
  }

  // Status Toggle Helper
  function renderStatusSwitch(col, item) {
    const isPub = item.status === 'published';
    return `
      <button type="button" class="status-toggle ${isPub ? 'is-published' : 'is-draft'}" data-toggle-col="${col}" data-toggle-id="${escapeHtml(item.id)}" data-next-status="${isPub ? 'draft' : 'published'}" title="Toggle Draft / Published">
        <span class="status-dot"></span>
        <span>${isPub ? 'Published' : 'Draft'}</span>
      </button>
    `;
  }

  // =========================================================================
  // CMS: BANNERS, CONTACT, LEADERSHIP, FEES, ABOUT
  // =========================================================================
  function renderCMSForm() {
    const c = state.website_content || {};
    const g = c.general || {};
    const h = c.hero || {};
    const l = c.leadership || {};
    const f = c.fees || {};
    const a = c.about || {};

    setVal('cms-hero-banner-status', h.bannerStatus || 'published');
    setVal('cms-hero-ann-status', h.announcementStatus || 'published');
    setVal('cms-hero-ann-text', h.announcementText);
    setVal('cms-hero-motto-tag', h.mottoTag);
    setVal('cms-hero-title', h.title);
    setVal('cms-hero-desc', h.description);
    setDropzoneValue('cms-hero-banner-image', h.bannerImage || '');
    setVal('cms-hero-stat1-title', h.stat1Title); setVal('cms-hero-stat1-desc', h.stat1Desc);
    setVal('cms-hero-stat2-title', h.stat2Title); setVal('cms-hero-stat2-desc', h.stat2Desc);
    setVal('cms-hero-stat3-title', h.stat3Title); setVal('cms-hero-stat3-desc', h.stat3Desc);

    setVal('cms-school-name', g.schoolName); setVal('cms-slogan', g.slogan);
    setVal('cms-admissions-badge', g.admissionsBadge); setVal('cms-phone', g.phone);
    setVal('cms-whatsapp', g.whatsapp); setVal('cms-email', g.email);
    setVal('cms-address', g.address); setVal('cms-office-hours', g.officeHours);
    setVal('cms-sunday-status', g.sundayStatus);

    setVal('cms-leader-name', l.name); setVal('cms-leader-qual', l.qualification);
    setVal('cms-leader-role', l.role); setVal('cms-leader-org', l.organization);
    setDropzoneValue('cms-leader-photo', l.photo || '');
    setVal('cms-leader-quote', l.quote); setVal('cms-leader-msg', l.message);

    ['playgroup','nursery','prep','class1','class2','class3','class4','class5','class6','class7','class8','pre9','class9','class10'].forEach((k) => {
      setVal(`cms-fee-${k}`, f[k]);
    });
    setVal('cms-fee-sibling', f.siblingDiscount);

    setVal('cms-about-heritage', a.heritageHeadline);
    setVal('cms-about-vision', a.vision);
    setVal('cms-about-mission', a.mission);
    setVal('cms-about-values', a.coreValues);
  }

  function initCMSControls() {
    document.querySelectorAll('.cms-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-cms-tab');
        document.querySelectorAll('.cms-tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        document.querySelectorAll('.cms-tab-pane').forEach((p) => {
          p.style.display = p.id === `cms-tab-${target}` ? '' : 'none';
        });
      });
    });

    document.getElementById('cms-btn-publish')?.addEventListener('click', async () => {
      const payload = {
        general: {
          schoolName: getVal('cms-school-name'), slogan: getVal('cms-slogan'),
          admissionsBadge: getVal('cms-admissions-badge'), phone: getVal('cms-phone'),
          whatsapp: getVal('cms-whatsapp'), email: getVal('cms-email'),
          address: getVal('cms-address'), officeHours: getVal('cms-office-hours'),
          sundayStatus: getVal('cms-sunday-status'), status: 'published',
        },
        hero: {
          bannerStatus: getVal('cms-hero-banner-status'),
          announcementStatus: getVal('cms-hero-ann-status'),
          announcementText: getVal('cms-hero-ann-text'),
          mottoTag: getVal('cms-hero-motto-tag'), title: getVal('cms-hero-title'),
          description: getVal('cms-hero-desc'), bannerImage: getVal('cms-hero-banner-image'),
          stat1Title: getVal('cms-hero-stat1-title'), stat1Desc: getVal('cms-hero-stat1-desc'),
          stat2Title: getVal('cms-hero-stat2-title'), stat2Desc: getVal('cms-hero-stat2-desc'),
          stat3Title: getVal('cms-hero-stat3-title'), stat3Desc: getVal('cms-hero-stat3-desc'),
        },
        leadership: {
          name: getVal('cms-leader-name'), qualification: getVal('cms-leader-qual'),
          role: getVal('cms-leader-role'), organization: getVal('cms-leader-org'),
          photo: getVal('cms-leader-photo'), quote: getVal('cms-leader-quote'),
          message: getVal('cms-leader-msg'),
        },
        fees: {
          playgroup: Number(getVal('cms-fee-playgroup')) || 0, nursery: Number(getVal('cms-fee-nursery')) || 0,
          prep: Number(getVal('cms-fee-prep')) || 0, class1: Number(getVal('cms-fee-class1')) || 0,
          class2: Number(getVal('cms-fee-class2')) || 0, class3: Number(getVal('cms-fee-class3')) || 0,
          class4: Number(getVal('cms-fee-class4')) || 0, class5: Number(getVal('cms-fee-class5')) || 0,
          class6: Number(getVal('cms-fee-class6')) || 0, class7: Number(getVal('cms-fee-class7')) || 0,
          class8: Number(getVal('cms-fee-class8')) || 0, pre9: Number(getVal('cms-fee-pre9')) || 0,
          class9: Number(getVal('cms-fee-class9')) || 0, class10: Number(getVal('cms-fee-class10')) || 0,
          siblingDiscount: Number(getVal('cms-fee-sibling')) || 0,
        },
        about: {
          heritageHeadline: getVal('cms-about-heritage'), vision: getVal('cms-about-vision'),
          mission: getVal('cms-about-mission'), coreValues: getVal('cms-about-values'),
        },
      };
      startLoading();
      try {
        const res = await window.AdminAPI.saveContent(payload);
        state.website_content = res.content;
        showToast('Website content saved & published live!', 'success');
        refreshPreviewIfOpen();
      } catch (err) {
        showToast(err.message, 'error');
      } finally { stopLoading(); }
    });

    document.getElementById('cms-btn-reset')?.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Reset Website Content',
        message: 'Revert homepage banner, contact details, leadership message, and fees to defaults?',
        okLabel: 'Reset Content',
      });
      if (!ok) return;
      startLoading();
      try {
        const res = await window.AdminAPI.resetContent();
        state.website_content = res.content;
        renderCMSForm();
        showToast('Website content reset to defaults.', 'info');
        refreshPreviewIfOpen();
      } catch (err) {
        showToast(err.message, 'error');
      } finally { stopLoading(); }
    });
  }

  // =========================================================================
  // NOTICES / ANNOUNCEMENTS
  // =========================================================================
  function renderNotices() {
    const grid = document.getElementById('notices-cards-grid');
    if (!grid) return;
    const filter = getVal('notices-status-filter') || 'all';
    const items = state.notices.filter((n) => filter === 'all' || n.status === filter);
    if (!items.length) {
      grid.innerHTML = renderEmptyState('No announcements found', 'Post a new school notice or adjust the status filter.', '+ New Announcement', 'data-quick="new-notice"');
      return;
    }
    grid.innerHTML = items.map((n) => `
      <article class="content-card">
        ${safeUrl(n.image) ? `<div class="content-card-media"><img src="${escapeHtml(safeUrl(n.image))}" alt="${escapeHtml(n.title)}"></div>` : ''}
        <div class="content-card-body">
          <div class="content-card-top">
            <span class="badge ${n.priority === 'Urgent' ? 'badge-danger' : n.priority === 'High' ? 'badge-warning' : 'badge-primary'}">${escapeHtml(n.priority)} • ${escapeHtml(n.category)}</span>
            ${renderStatusSwitch('notices', n)}
          </div>
          <h4>${escapeHtml(n.title)}</h4>
          <p>${escapeHtml(n.content)}</p>
          <div class="content-card-meta">
            <span>${escapeHtml(n.targetAudience || 'All')} • ${escapeHtml(n.publishDate || '')}</span>
            <div class="action-btns">
              <button type="button" class="btn-icon" data-edit-col="notices" data-edit-id="${escapeHtml(n.id)}" title="Edit">✎</button>
              <button type="button" class="btn-icon del" data-del-col="notices" data-del-id="${escapeHtml(n.id)}" data-del-label="${escapeHtml(n.title)}" title="Delete">✕</button>
            </div>
          </div>
        </div>
      </article>
    `).join('');
  }

  function openNoticeModal(item) {
    setVal('not-edit-id', item?.id || '');
    setVal('not-title', item?.title || '');
    setVal('not-category', item?.category || 'Admissions');
    setVal('not-priority', item?.priority || 'Normal');
    setVal('not-date', item?.publishDate || new Date().toISOString().slice(0, 10));
    setVal('not-status', item?.status || 'published');
    setVal('not-audience', item?.targetAudience || 'All Parents & Students');
    setVal('not-content', item?.content || '');
    setDropzoneValue('not-image', item?.image || '');
    document.getElementById('modal-notice-title').textContent = item ? 'Edit Announcement' : 'New Announcement';
    openModal('modal-notice');
  }

  async function saveNotice() {
    const id = getVal('not-edit-id');
    const payload = {
      title: getVal('not-title'), category: getVal('not-category'),
      priority: getVal('not-priority'), publishDate: getVal('not-date'),
      status: getVal('not-status'), targetAudience: getVal('not-audience'),
      content: getVal('not-content'), image: getVal('not-image'),
    };
    if (!payload.title || !payload.content) return showToast('Title and content are required.', 'error');
    startLoading();
    try {
      if (id) {
        const res = await window.AdminAPI.update('notices', id, payload);
        state.notices = state.notices.map((n) => n.id === id ? res.item : n);
        showToast('Announcement updated.', 'success');
      } else {
        const res = await window.AdminAPI.create('notices', payload);
        state.notices.unshift(res.item);
        showToast('Announcement created.', 'success');
      }
      closeModal('modal-notice');
      renderNotices(); updateStatsAndBadges(); refreshPreviewIfOpen();
    } catch (err) { showToast(err.message, 'error'); }
    finally { stopLoading(); }
  }

  // =========================================================================
  // EVENTS
  // =========================================================================
  function renderEvents() {
    const grid = document.getElementById('events-cards-grid');
    if (!grid) return;
    const filter = getVal('events-status-filter') || 'all';
    const items = state.events.filter((e) => filter === 'all' || e.status === filter);
    if (!items.length) {
      grid.innerHTML = renderEmptyState('No events scheduled', 'Add your first school event, ceremony, or study tour.', '+ New Event', 'data-quick="new-event"');
      return;
    }
    grid.innerHTML = items.map((ev) => `
      <article class="content-card">
        <div class="content-card-media">
          <img src="${escapeHtml(safeUrl(ev.image) || '/assets/images/logo.png')}" alt="${escapeHtml(ev.title)}">
        </div>
        <div class="content-card-body">
          <div class="content-card-top">
            <span class="badge badge-primary">${escapeHtml(ev.category || 'Event')}</span>
            ${renderStatusSwitch('events', ev)}
          </div>
          <h4>${escapeHtml(ev.title)}</h4>
          <p class="event-meta-line">📅 ${escapeHtml(ev.eventDate)} ${ev.eventTime ? `• ${escapeHtml(ev.eventTime)}` : ''}</p>
          <p class="event-meta-line">📍 ${escapeHtml(ev.location || 'Campus')}</p>
          <p>${escapeHtml(ev.description)}</p>
          <div class="content-card-meta">
            <span>Updated ${formatDate(ev.updatedAt)}</span>
            <div class="action-btns">
              <button type="button" class="btn-icon" data-edit-col="events" data-edit-id="${escapeHtml(ev.id)}" title="Edit">✎</button>
              <button type="button" class="btn-icon del" data-del-col="events" data-del-id="${escapeHtml(ev.id)}" data-del-label="${escapeHtml(ev.title)}" title="Delete">✕</button>
            </div>
          </div>
        </div>
      </article>
    `).join('');
  }

  function openEventModal(item) {
    setVal('evt-edit-id', item?.id || '');
    setVal('evt-title', item?.title || '');
    setVal('evt-category', item?.category || 'Ceremony');
    setVal('evt-status', item?.status || 'published');
    setVal('evt-date', item?.eventDate || new Date().toISOString().slice(0, 10));
    setVal('evt-time', item?.eventTime || '');
    setVal('evt-location', item?.location || 'AOK Main Campus, Satramile');
    setVal('evt-desc', item?.description || '');
    setDropzoneValue('evt-image', item?.image || '');
    document.getElementById('modal-event-title').textContent = item ? 'Edit Event' : 'Create Event';
    openModal('modal-event');
  }

  async function saveEvent() {
    const id = getVal('evt-edit-id');
    const payload = {
      title: getVal('evt-title'), category: getVal('evt-category'),
      status: getVal('evt-status'), eventDate: getVal('evt-date'),
      eventTime: getVal('evt-time'), location: getVal('evt-location'),
      description: getVal('evt-desc'), image: getVal('evt-image'),
    };
    if (!payload.title) return showToast('Event title is required.', 'error');
    startLoading();
    try {
      if (id) {
        const res = await window.AdminAPI.update('events', id, payload);
        state.events = state.events.map((x) => x.id === id ? res.item : x);
        showToast('Event updated.', 'success');
      } else {
        const res = await window.AdminAPI.create('events', payload);
        state.events.unshift(res.item);
        showToast('Event created.', 'success');
      }
      closeModal('modal-event');
      renderEvents(); updateStatsAndBadges(); refreshPreviewIfOpen();
    } catch (err) { showToast(err.message, 'error'); }
    finally { stopLoading(); }
  }

  // =========================================================================
  // PHOTO GALLERY
  // =========================================================================
  function renderGallery() {
    const grid = document.getElementById('gallery-items-grid');
    if (!grid) return;
    const filter = getVal('gallery-status-filter') || 'all';
    const items = state.gallery.filter((g) => filter === 'all' || g.status === filter);
    if (!items.length) {
      grid.innerHTML = renderEmptyState('No gallery photos', 'Drag and drop school event photos to showcase campus life.', '+ Upload Photo', 'data-quick="new-gallery"');
      return;
    }
    grid.innerHTML = items.map((g) => `
      <article class="content-card">
        <div class="content-card-media">
          <img src="${escapeHtml(safeUrl(g.image) || '/assets/images/logo.png')}" alt="${escapeHtml(g.title)}">
        </div>
        <div class="content-card-body">
          <div class="content-card-top">
            <span class="badge badge-primary">${escapeHtml(g.category || 'Campus Life')}</span>
            ${renderStatusSwitch('gallery', g)}
          </div>
          <h4>${escapeHtml(g.title)}</h4>
          <p>${escapeHtml(g.caption || '')}</p>
          <div class="content-card-meta">
            <span>${escapeHtml(g.date || '')}</span>
            <div class="action-btns">
              <button type="button" class="btn-icon" data-edit-col="gallery" data-edit-id="${escapeHtml(g.id)}" title="Edit">✎</button>
              <button type="button" class="btn-icon del" data-del-col="gallery" data-del-id="${escapeHtml(g.id)}" data-del-label="${escapeHtml(g.title)}" title="Delete">✕</button>
            </div>
          </div>
        </div>
      </article>
    `).join('');
  }

  function openGalleryModal(item) {
    setVal('gal-edit-id', item?.id || '');
    setVal('gal-title', item?.title || '');
    setVal('gal-category', item?.category || 'Campus Life');
    setVal('gal-date', item?.date || new Date().toISOString().slice(0, 10));
    setVal('gal-status', item?.status || 'published');
    setVal('gal-caption', item?.caption || '');
    setDropzoneValue('gal-image', item?.image || '');
    document.getElementById('modal-gallery-title').textContent = item ? 'Edit Gallery Photo' : 'Upload Gallery Photo';
    openModal('modal-gallery');
  }

  async function saveGallery() {
    const id = getVal('gal-edit-id');
    const payload = {
      title: getVal('gal-title'), category: getVal('gal-category'),
      date: getVal('gal-date'), status: getVal('gal-status'),
      caption: getVal('gal-caption'), image: getVal('gal-image'),
    };
    if (!payload.title || !payload.image) return showToast('Please upload an image and enter a title.', 'error');
    startLoading();
    try {
      if (id) {
        const res = await window.AdminAPI.update('gallery', id, payload);
        state.gallery = state.gallery.map((x) => x.id === id ? res.item : x);
        showToast('Gallery photo updated.', 'success');
      } else {
        const res = await window.AdminAPI.create('gallery', payload);
        state.gallery.unshift(res.item);
        showToast('Photo added to gallery.', 'success');
      }
      closeModal('modal-gallery');
      renderGallery(); updateStatsAndBadges(); refreshPreviewIfOpen();
    } catch (err) { showToast(err.message, 'error'); }
    finally { stopLoading(); }
  }

  // =========================================================================
  // FACULTY & STAFF
  // =========================================================================
  function renderStaff() {
    const grid = document.getElementById('staff-cards-grid');
    if (!grid) return;
    if (!state.staff.length) {
      grid.innerHTML = renderEmptyState('No faculty profiles', 'Add teachers and administrators to display on the website.', '+ Add Faculty Member', 'data-quick="new-staff"');
      return;
    }
    grid.innerHTML = state.staff.map((m) => `
      <article class="content-card">
        <div class="content-card-body">
          <div class="staff-card-head">
            <img src="${escapeHtml(safeUrl(m.photo) || '/assets/images/logo.png')}" alt="${escapeHtml(m.name)}" class="staff-avatar">
            <div style="flex:1;">
              <h4>${escapeHtml(m.name)}</h4>
              <div class="staff-role">${escapeHtml(m.designation)}</div>
            </div>
            ${renderStatusSwitch('staff', m)}
          </div>
          <div class="staff-meta">
            <div><strong>Qualification:</strong> ${escapeHtml(m.qualification || '—')}</div>
            <div><strong>Department:</strong> ${escapeHtml(m.department || '—')}</div>
            <div><strong>Phone:</strong> ${escapeHtml(m.phone || '—')}</div>
            <div><strong>Email:</strong> ${escapeHtml(m.email || '—')}</div>
          </div>
          <div class="content-card-meta">
            <span>Joined ${escapeHtml(m.joiningDate || '—')}</span>
            <div class="action-btns">
              <button type="button" class="btn-icon" data-edit-col="staff" data-edit-id="${escapeHtml(m.id)}" title="Edit">✎</button>
              <button type="button" class="btn-icon del" data-del-col="staff" data-del-id="${escapeHtml(m.id)}" data-del-label="${escapeHtml(m.name)}" title="Delete">✕</button>
            </div>
          </div>
        </div>
      </article>
    `).join('');
  }

  function openStaffModal(item) {
    setVal('stf-edit-id', item?.id || '');
    setVal('stf-name', item?.name || '');
    setVal('stf-desig', item?.designation || '');
    setVal('stf-qual', item?.qualification || '');
    setVal('stf-dept', item?.department || 'Primary Wing');
    setVal('stf-phone', item?.phone || '');
    setVal('stf-email', item?.email || '');
    setVal('stf-status', item?.status || 'published');
    setVal('stf-joined', item?.joiningDate || new Date().toISOString().slice(0, 10));
    setVal('stf-bio', item?.bio || '');
    setDropzoneValue('stf-photo', item?.photo || '');
    document.getElementById('modal-staff-title').textContent = item ? 'Edit Faculty Member' : 'Add Faculty Member';
    openModal('modal-staff');
  }

  async function saveStaff() {
    const id = getVal('stf-edit-id');
    const payload = {
      name: getVal('stf-name'), designation: getVal('stf-desig'),
      qualification: getVal('stf-qual'), department: getVal('stf-dept'),
      phone: getVal('stf-phone'), email: getVal('stf-email'),
      status: getVal('stf-status'), joiningDate: getVal('stf-joined'),
      bio: getVal('stf-bio'), photo: getVal('stf-photo'),
    };
    if (!payload.name || !payload.designation) return showToast('Name and designation are required.', 'error');
    startLoading();
    try {
      if (id) {
        const res = await window.AdminAPI.update('staff', id, payload);
        state.staff = state.staff.map((x) => x.id === id ? res.item : x);
        showToast('Faculty member updated.', 'success');
      } else {
        const res = await window.AdminAPI.create('staff', payload);
        state.staff.unshift(res.item);
        showToast('Faculty member added.', 'success');
      }
      closeModal('modal-staff');
      renderStaff(); updateStatsAndBadges(); refreshPreviewIfOpen();
    } catch (err) { showToast(err.message, 'error'); }
    finally { stopLoading(); }
  }

  // =========================================================================
  // INQUIRIES, STUDENTS, FEES
  // =========================================================================
  function renderInquiries() {
    const tbody = document.getElementById('inquiries-table-body');
    if (!tbody) return;
    const term = getVal('inquiries-search').toLowerCase();
    const filter = getVal('inquiries-status-filter') || 'all';
    const items = state.inquiries.filter((i) => {
      if (filter !== 'all' && i.status !== filter) return false;
      if (term && !`${i.parentName} ${i.studentName} ${i.phone} ${i.grade}`.toLowerCase().includes(term)) return false;
      return true;
    });
    if (!items.length) {
      tbody.innerHTML = `<tr><td colspan="7">${renderEmptyState('No matching inquiries', 'Prospective parent inquiries submitted online appear here.')}</td></tr>`;
      return;
    }
    tbody.innerHTML = items.map((inq) => `
      <tr>
        <td><strong>${escapeHtml(inq.parentName)}</strong><div class="sub-cell">${escapeHtml(inq.phone)}</div></td>
        <td>${escapeHtml(inq.studentName)}</td>
        <td><span class="badge badge-neutral">${escapeHtml(inq.grade)}</span></td>
        <td class="msg-cell" title="${escapeHtml(inq.message)}">${escapeHtml(inq.message)}</td>
        <td>${formatDate(inq.createdAt)}</td>
        <td><span class="badge ${inq.status === 'new' ? 'badge-primary' : inq.status === 'admitted' ? 'badge-success' : 'badge-warning'}">${escapeHtml(inq.status.replace('_', ' '))}</span></td>
        <td>
          <div class="action-btns">
            <button type="button" class="btn-icon" data-edit-col="inquiries" data-edit-id="${escapeHtml(inq.id)}" title="Update Status">✎</button>
            <button type="button" class="btn-icon del" data-del-col="inquiries" data-del-id="${escapeHtml(inq.id)}" data-del-label="${escapeHtml(inq.parentName)}" title="Delete">✕</button>
          </div>
        </td>
      </tr>
    `).join('');
  }

  function openInquiryModal(inq) {
    setVal('inq-modal-id', inq.id);
    document.getElementById('inq-modal-parent').textContent = inq.parentName || '';
    document.getElementById('inq-modal-student').textContent = inq.studentName || '';
    document.getElementById('inq-modal-grade').textContent = inq.grade || '';
    document.getElementById('inq-modal-phone').textContent = inq.phone || '';
    document.getElementById('inq-modal-msg').textContent = inq.message || '';
    setVal('inq-modal-status', inq.status || 'new');
    setVal('inq-modal-notes', inq.notes || '');
    openModal('modal-inquiry');
  }

  function renderStudents() {
    const tbody = document.getElementById('students-table-body');
    if (!tbody) return;
    const term = getVal('students-search').toLowerCase();
    const filter = getVal('students-fee-filter') || 'all';
    const items = state.students.filter((s) => {
      if (filter !== 'all' && s.feeStatus !== filter) return false;
      if (term && !`${s.fullName} ${s.fatherName} ${s.rollNo} ${s.phone}`.toLowerCase().includes(term)) return false;
      return true;
    });
    if (!items.length) {
      tbody.innerHTML = `<tr><td colspan="8">${renderEmptyState('No students yet', 'Enroll a student to start tracking profiles and monthly fee challans.')}</td></tr>`;
      return;
    }
    tbody.innerHTML = items.map((s) => `
      <tr>
        <td><span class="roll-badge">${escapeHtml(s.rollNo)}</span></td>
        <td><strong>${escapeHtml(s.fullName)}</strong></td>
        <td>${escapeHtml(s.fatherName)}</td>
        <td>${escapeHtml(s.grade)} (${escapeHtml(s.section)})</td>
        <td>${escapeHtml(s.phone)}</td>
        <td>Rs. ${Number(s.monthlyFee || 0).toLocaleString()}</td>
        <td><span class="badge ${s.feeStatus === 'paid' ? 'badge-success' : 'badge-danger'}">${escapeHtml(s.feeStatus)}</span></td>
        <td>
          <div class="action-btns">
            <button type="button" class="btn-icon" data-edit-col="students" data-edit-id="${escapeHtml(s.id)}" title="Edit">✎</button>
            <button type="button" class="btn-icon del" data-del-col="students" data-del-id="${escapeHtml(s.id)}" data-del-label="${escapeHtml(s.fullName)}" title="Delete">✕</button>
          </div>
        </td>
      </tr>
    `).join('');
  }

  function openStudentModal(item) {
    setVal('stu-edit-id', item?.id || '');
    setVal('stu-rollno', item?.rollNo || '');
    setVal('stu-fullname', item?.fullName || '');
    setVal('stu-fathername', item?.fatherName || '');
    setVal('stu-phone', item?.phone || '');
    setVal('stu-grade', item?.grade || 'Playgroup');
    setVal('stu-section', item?.section || 'A');
    setVal('stu-fee', item?.monthlyFee ?? 1500);
    setVal('stu-feestatus', item?.feeStatus || 'unpaid');
    setVal('stu-address', item?.address || '');
    document.getElementById('modal-student-title').textContent = item ? 'Edit Student' : 'Enroll Student';
    openModal('modal-student');
  }

  function renderFees() {
    const tbody = document.getElementById('fees-table-body');
    if (!tbody) return;
    if (!state.fee_records.length) {
      tbody.innerHTML = `<tr><td colspan="7">${renderEmptyState('No fee records yet', 'Record a fee payment once students are enrolled.')}</td></tr>`;
      return;
    }
    tbody.innerHTML = state.fee_records.map((r) => `
      <tr>
        <td><span class="challan-badge">${escapeHtml(r.challanNo)}</span></td>
        <td><strong>${escapeHtml(r.studentName)}</strong><div class="sub-cell">${escapeHtml(r.rollNo)}</div></td>
        <td>${escapeHtml(r.grade)}</td>
        <td>${escapeHtml(r.month)}</td>
        <td><strong>Rs. ${Number(r.netPayable || 0).toLocaleString()}</strong></td>
        <td><span class="badge ${r.status === 'paid' ? 'badge-success' : 'badge-danger'}">${escapeHtml(r.status)}</span></td>
        <td>
          ${r.status !== 'paid' ? `<button type="button" class="btn btn-sm btn-accent" data-pay-fee="${escapeHtml(r.id)}">Mark Paid</button>` : `<span class="sub-cell">${escapeHtml(r.receiptNo || 'PAID')}</span>`}
        </td>
      </tr>
    `).join('');
  }

  // =========================================================================
  // SETTINGS, PASSWORD CHANGE & AUDIT LOGS
  // =========================================================================
  function renderSettings() {
    const s = state.settings || {};
    setVal('set-school-name', s.schoolName); setVal('set-slogan', s.slogan);
    setVal('set-phone', s.phone); setVal('set-email', s.email);
    setVal('set-address', s.campusAddress); setVal('set-principal', s.principalName);
    setVal('set-principal-qual', s.principalQualification); setVal('set-session', s.academicSession);
    setVal('set-bank-name', s.bankName); setVal('set-account-title', s.accountTitle);
    setVal('set-account-num', s.accountNumber); setVal('set-challan-due', s.challanDueDay);

    const tbody = document.getElementById('audit-logs-table-body');
    if (!tbody) return;
    if (!state.audit_logs.length) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:1.5rem;color:var(--text-muted);">No audit entries yet.</td></tr>`;
      return;
    }
    tbody.innerHTML = state.audit_logs.map((l) => `
      <tr>
        <td class="sub-cell">${escapeHtml(new Date(l.timestamp).toLocaleString('en-PK'))}</td>
        <td><strong>${escapeHtml(l.user)}</strong></td>
        <td><span class="badge badge-primary">${escapeHtml(l.action)}</span></td>
        <td>${escapeHtml(l.details)}</td>
        <td class="sub-cell">${escapeHtml(l.ip || '—')}</td>
      </tr>
    `).join('');
  }

  function csvCell(v) {
    const s = String(v ?? '').replace(/"/g, '""');
    // Prevent CSV formula injection
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return `"${safe}"`;
  }

  function downloadCsv(rows, filename) {
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  }

  // Global Delegated Handlers for CRUD Cards/Tables
  function initDelegatedActions() {
    document.addEventListener('click', async (e) => {
      // Draft / Published Toggle
      const toggle = e.target.closest('[data-toggle-col]');
      if (toggle) {
        const col = toggle.getAttribute('data-toggle-col');
        const id = toggle.getAttribute('data-toggle-id');
        const nextStatus = toggle.getAttribute('data-next-status');
        toggle.disabled = true;
        startLoading();
        try {
          const res = await window.AdminAPI.toggleStatus(col, id, nextStatus);
          state[col] = state[col].map((x) => x.id === id ? res.item : x);
          if (col === 'notices') renderNotices();
          if (col === 'events') renderEvents();
          if (col === 'gallery') renderGallery();
          if (col === 'staff') renderStaff();
          updateStatsAndBadges();
          refreshPreviewIfOpen();
          showToast(`Status changed to ${nextStatus}.`, 'success');
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          stopLoading();
        }
        return;
      }

      // Edit item
      const editBtn = e.target.closest('[data-edit-col]');
      if (editBtn) {
        const col = editBtn.getAttribute('data-edit-col');
        const id = editBtn.getAttribute('data-edit-id');
        const item = (state[col] || []).find((x) => x.id === id);
        if (!item) return;
        if (col === 'notices') openNoticeModal(item);
        if (col === 'events') openEventModal(item);
        if (col === 'gallery') openGalleryModal(item);
        if (col === 'staff') openStaffModal(item);
        if (col === 'inquiries') openInquiryModal(item);
        if (col === 'students') openStudentModal(item);
        return;
      }

      // Delete item with Confirmation Modal
      const delBtn = e.target.closest('[data-del-col]');
      if (delBtn) {
        const col = delBtn.getAttribute('data-del-col');
        const id = delBtn.getAttribute('data-del-id');
        const label = delBtn.getAttribute('data-del-label') || 'this item';
        const ok = await confirmDialog({
          title: 'Confirm Deletion',
          message: `Permanently delete "${label}"? This action cannot be undone.`,
          okLabel: 'Delete Permanently',
          danger: true,
        });
        if (!ok) return;
        startLoading();
        try {
          await window.AdminAPI.remove(col, id);
          state[col] = state[col].filter((x) => x.id !== id);
          if (col === 'notices') renderNotices();
          if (col === 'events') renderEvents();
          if (col === 'gallery') renderGallery();
          if (col === 'staff') renderStaff();
          if (col === 'inquiries') renderInquiries();
          if (col === 'students') renderStudents();
          updateStatsAndBadges();
          refreshPreviewIfOpen();
          showToast(`Deleted "${label}".`, 'info');
        } catch (err) {
          showToast(err.message, 'error');
        } finally { stopLoading(); }
        return;
      }

      // Mark fee paid
      const payBtn = e.target.closest('[data-pay-fee]');
      if (payBtn) {
        const fid = payBtn.getAttribute('data-pay-fee');
        startLoading();
        try {
          const res = await window.AdminAPI.markFeePaid(fid);
          state.fee_records = state.fee_records.map((r) => r.id === fid ? res.item : r);
          if (res.item.studentId) {
            state.students = state.students.map((s) => s.id === res.item.studentId ? { ...s, feeStatus: 'paid' } : s);
          }
          renderFees(); updateStatsAndBadges();
          showToast('Fee marked as paid.', 'success');
        } catch (err) { showToast(err.message, 'error'); }
        finally { stopLoading(); }
      }
    });
  }

  function initForms() {
    document.getElementById('btn-add-notice')?.addEventListener('click', () => openNoticeModal(null));
    document.getElementById('btn-save-notice')?.addEventListener('click', saveNotice);
    document.getElementById('notices-status-filter')?.addEventListener('change', renderNotices);

    document.getElementById('btn-add-event')?.addEventListener('click', () => openEventModal(null));
    document.getElementById('btn-save-event')?.addEventListener('click', saveEvent);
    document.getElementById('events-status-filter')?.addEventListener('change', renderEvents);

    document.getElementById('btn-add-gallery')?.addEventListener('click', () => openGalleryModal(null));
    document.getElementById('btn-save-gallery')?.addEventListener('click', saveGallery);
    document.getElementById('gallery-status-filter')?.addEventListener('change', renderGallery);

    document.getElementById('btn-add-staff')?.addEventListener('click', () => openStaffModal(null));
    document.getElementById('btn-save-staff')?.addEventListener('click', saveStaff);

    document.getElementById('inquiries-search')?.addEventListener('input', renderInquiries);
    document.getElementById('inquiries-status-filter')?.addEventListener('change', renderInquiries);
    document.getElementById('btn-save-inquiry')?.addEventListener('click', async () => {
      const id = getVal('inq-modal-id');
      startLoading();
      try {
        const res = await window.AdminAPI.update('inquiries', id, {
          status: getVal('inq-modal-status'),
          notes: getVal('inq-modal-notes'),
        });
        state.inquiries = state.inquiries.map((x) => x.id === id ? res.item : x);
        closeModal('modal-inquiry');
        renderInquiries(); renderDashboard();
        showToast('Inquiry updated.', 'success');
      } catch (err) { showToast(err.message, 'error'); }
      finally { stopLoading(); }
    });
    document.getElementById('btn-export-inquiries')?.addEventListener('click', () => {
      const rows = ['Parent,Student,Phone,Grade,Status,Date,Message,Notes'];
      state.inquiries.forEach((i) => rows.push([i.parentName, i.studentName, i.phone, i.grade, i.status, i.createdAt, i.message, i.notes].map(csvCell).join(',')));
      downloadCsv(rows, 'AOK_Inquiries.csv');
      showToast('Inquiries exported.', 'success');
    });

    document.getElementById('btn-add-student')?.addEventListener('click', () => openStudentModal(null));
    document.getElementById('students-search')?.addEventListener('input', renderStudents);
    document.getElementById('students-fee-filter')?.addEventListener('change', renderStudents);
    document.getElementById('btn-save-student')?.addEventListener('click', async () => {
      const id = getVal('stu-edit-id');
      const payload = {
        rollNo: getVal('stu-rollno'), fullName: getVal('stu-fullname'),
        fatherName: getVal('stu-fathername'), phone: getVal('stu-phone'),
        grade: getVal('stu-grade'), section: getVal('stu-section'),
        monthlyFee: Number(getVal('stu-fee')) || 1500, feeStatus: getVal('stu-feestatus'),
        address: getVal('stu-address'),
      };
      if (!payload.fullName || !payload.fatherName || !payload.phone) {
        return showToast('Student name, father name, and phone are required.', 'error');
      }
      startLoading();
      try {
        if (id) {
          const res = await window.AdminAPI.update('students', id, payload);
          state.students = state.students.map((s) => s.id === id ? res.item : s);
          showToast('Student updated.', 'success');
        } else {
          const res = await window.AdminAPI.create('students', payload);
          state.students.unshift(res.item);
          showToast('Student enrolled.', 'success');
        }
        closeModal('modal-student');
        renderStudents(); updateStatsAndBadges();
      } catch (err) { showToast(err.message, 'error'); }
      finally { stopLoading(); }
    });
    document.getElementById('btn-export-students')?.addEventListener('click', () => {
      const rows = ['Roll No,Name,Father,Grade,Section,Phone,Monthly Fee,Status'];
      state.students.forEach((s) => rows.push([s.rollNo, s.fullName, s.fatherName, s.grade, s.section, s.phone, s.monthlyFee, s.feeStatus].map(csvCell).join(',')));
      downloadCsv(rows, 'AOK_Students.csv');
      showToast('Students exported.', 'success');
    });

    document.getElementById('btn-record-fee-payment')?.addEventListener('click', () => {
      const sel = document.getElementById('fee-modal-student');
      if (!state.students.length) return showToast('Enroll a student first before recording a fee payment.', 'warning');
      sel.innerHTML = state.students.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.rollNo)} - ${escapeHtml(s.fullName)} (${escapeHtml(s.grade)})</option>`).join('');
      setVal('fee-modal-amount', state.students[0]?.monthlyFee || 1500);
      setVal('fee-modal-month', new Date().toLocaleString('en-US', { month: 'long', year: 'numeric' }));
      openModal('modal-fee-payment');
    });
    document.getElementById('btn-save-fee')?.addEventListener('click', async () => {
      startLoading();
      try {
        const res = await window.AdminAPI.create('fee_records', {
          studentId: getVal('fee-modal-student'),
          amount: Number(getVal('fee-modal-amount')) || 0,
          month: getVal('fee-modal-month'),
          paymentMethod: getVal('fee-modal-method'),
        });
        state.fee_records.unshift(res.item);
        closeModal('modal-fee-payment');
        renderFees(); updateStatsAndBadges();
        showToast('Fee payment recorded.', 'success');
      } catch (err) { showToast(err.message, 'error'); }
      finally { stopLoading(); }
    });

    document.getElementById('settings-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      startLoading();
      try {
        const res = await window.AdminAPI.saveSettings({
          schoolName: getVal('set-school-name'), slogan: getVal('set-slogan'),
          phone: getVal('set-phone'), email: getVal('set-email'),
          campusAddress: getVal('set-address'), principalName: getVal('set-principal'),
          principalQualification: getVal('set-principal-qual'), academicSession: getVal('set-session'),
          bankName: getVal('set-bank-name'), accountTitle: getVal('set-account-title'),
          accountNumber: getVal('set-account-num'), challanDueDay: Number(getVal('set-challan-due')) || 10,
        });
        state.settings = res.settings;
        showToast('School settings saved.', 'success');
      } catch (err) { showToast(err.message, 'error'); }
      finally { stopLoading(); }
    });

    document.getElementById('password-change-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const cur = document.getElementById('pwd-current').value;
      const nw = document.getElementById('pwd-new').value;
      const cf = document.getElementById('pwd-confirm').value;
      startLoading();
      try {
        const res = await window.SchoolAuth.changePassword(cur, nw, cf);
        if (res.success) {
          e.target.reset();
          showToast('Password updated! All other active sessions were invalidated.', 'success');
          const logs = await window.AdminAPI.getAuditLogs();
          state.audit_logs = logs.items || [];
          renderSettings();
        } else {
          showToast(res.message || 'Could not change password.', 'error');
        }
      } catch (err) {
        showToast(err.message, 'error');
      } finally { stopLoading(); }
    });

    // Restore backup
    const restoreBtn = document.getElementById('btn-import-backup');
    const restoreFile = document.getElementById('file-restore-input');
    restoreBtn?.addEventListener('click', () => restoreFile?.click());
    restoreFile?.addEventListener('change', async () => {
      const f = restoreFile.files?.[0];
      restoreFile.value = '';
      if (!f) return;
      const ok = await confirmDialog({
        title: 'Restore Backup',
        message: 'Replace current website data with this backup JSON file?',
        okLabel: 'Restore Backup',
        danger: true,
      });
      if (!ok) return;
      try {
        const text = await f.text();
        const parsed = JSON.parse(text);
        await window.AdminAPI.restoreBackup(parsed);
        showToast('Backup restored! Reloading...', 'success');
        setTimeout(() => window.location.reload(), 900);
      } catch (err) { showToast(err.message || 'Invalid backup file.', 'error'); }
    });
  }

  // Bootstrap Application
  document.addEventListener('DOMContentLoaded', async () => {
    initLayoutControls();
    initDropzones();
    initCMSControls();
    initForms();
    initDelegatedActions();

    startLoading();
    try {
      const data = await window.AdminAPI.bootstrap();
      state.user = data.user;
      window.SchoolAuth.setCsrfToken(data.csrfToken);
      state.website_content = data.website_content || {};
      state.settings = data.settings || {};
      state.notices = data.notices || [];
      state.events = data.events || [];
      state.gallery = data.gallery || [];
      state.staff = data.staff || [];
      state.inquiries = data.inquiries || [];
      state.students = data.students || [];
      state.fee_records = data.fee_records || [];
      state.classes = data.classes || [];
      state.audit_logs = data.audit_logs || [];

      renderUserIdentity();
      renderDashboard();
      renderCMSForm();
      renderNotices();
      renderEvents();
      renderGallery();
      renderStaff();
      renderInquiries();
      renderStudents();
      renderFees();
      renderSettings();
    } catch (err) {
      showToast(err.message || 'Failed to load dashboard data.', 'error');
    } finally {
      stopLoading();
    }
  });
})();
