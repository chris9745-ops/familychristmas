(() => {
  const API = '/api/list';
  const CODE_KEY = 'family-list-code-2026';

  let state = { people: [] };
  let viewer = null; // { id, name, isAdmin, isPlanner }
  let activePersonId = null;
  let viewMode = 'overview'; // 'person' | 'overview' | 'import' | 'admin' | 'planning'
  let activeFilter = 'all';
  const overviewFilters = { person: 'all', purchaser: 'all', holiday: 'all', status: 'all', search: '' };
  const saveTimers = {};

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function getCode() {
    return localStorage.getItem(CODE_KEY) || '';
  }

  function showToast(text) {
    const t = $('#toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => { t.hidden = true; }, 2600);
  }

  // ---------- Screens ----------
  const landingEl = $('#landing');
  const lockEl = $('#lock');
  const appEl = $('#app');

  function showLanding() {
    landingEl.hidden = false;
    lockEl.hidden = true;
    appEl.hidden = true;
  }
  function showLock() {
    landingEl.hidden = true;
    lockEl.hidden = false;
    appEl.hidden = true;
    $('#pin-input').focus();
  }
  async function showApp() {
    landingEl.hidden = true;
    lockEl.hidden = true;
    appEl.hidden = false;
    await loadFullData();
  }

  $('#countdown-widget').addEventListener('click', showLock);
  $('#lock-back').addEventListener('click', showLanding);

  // ---------- Countdown ----------
  function updateCountdown() {
    const now = new Date();
    let target = new Date(now.getFullYear(), 11, 25, 0, 0, 0);
    if (target <= now) target = new Date(now.getFullYear() + 1, 11, 25, 0, 0, 0);
    const diff = target - now;
    const days = Math.floor(diff / 86400000);
    const hours = Math.floor((diff % 86400000) / 3600000);
    const mins = Math.floor((diff % 3600000) / 60000);
    const secs = Math.floor((diff % 60000) / 1000);
    $('#countdown-days').textContent = `${days} day${days === 1 ? '' : 's'}`;
    $('#countdown-clock').textContent =
      `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  updateCountdown();
  setInterval(updateCountdown, 1000);

  // ---------- Auto-growing text areas ----------
  function autosize(el) {
    el.style.height = 'auto';
    if (el.scrollHeight) el.style.height = el.scrollHeight + 'px';
  }
  function autosizeAll() {
    requestAnimationFrame(() => $$('textarea.autosize').forEach(autosize));
  }
  document.addEventListener('input', (e) => {
    if (e.target.matches && e.target.matches('textarea.autosize')) autosize(e.target);
  });
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (!(t.matches && t.matches('textarea.autosize')) || e.key !== 'Enter' || e.shiftKey) return;
    e.preventDefault(); // single-line entries: Enter submits (add forms) or just finishes editing
    const form = t.closest('form');
    if (form) form.requestSubmit(); else t.blur();
  });
  window.addEventListener('resize', autosizeAll);
  // Re-fit whenever rows are (re)built or a view is shown/hidden (hidden textareas measure 0).
  let autosizeQueued = false;
  new MutationObserver(() => {
    if (autosizeQueued) return;
    autosizeQueued = true;
    requestAnimationFrame(() => { autosizeQueued = false; $$('textarea.autosize').forEach(autosize); });
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] });

  // ---------- Public quick-add ----------
  async function populateQuickPersonList() {
    try {
      const res = await fetch(API);
      const data = await res.json();
      const select = $('#quick-person');
      select.innerHTML = '';
      data.people.forEach(p => {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.name;
        select.appendChild(opt);
      });
    } catch (err) { /* not fatal — submit will just fail with a message */ }
  }

  $('#quickadd-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = $('#quickadd-msg');
    msg.hidden = true;
    msg.classList.remove('is-error');

    const personId = $('#quick-person').value;
    const item = $('#quick-item').value.trim();
    const link = $('#quick-link').value.trim();
    const notes = $('#quick-notes').value.trim();
    if (!personId || !item) return;

    try {
      const res = await fetch(`${API}?action=quickadd`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ personId, item, link, notes })
      });
      const data = await res.json();
      if (data.ok) {
        $('#quick-item').value = '';
        $('#quick-link').value = '';
        $('#quick-notes').value = '';
        autosizeAll();
        msg.textContent = 'Added! 🎁';
        msg.hidden = false;
      } else {
        msg.textContent = data.error || "Couldn't add that — try again.";
        msg.classList.add('is-error');
        msg.hidden = false;
      }
    } catch (err) {
      msg.textContent = "Couldn't reach the list — check your connection.";
      msg.classList.add('is-error');
      msg.hidden = false;
    }
  });

  // ---------- Login (per-person code) ----------
  $('#lock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const candidate = $('#pin-input').value.trim();
    if (!candidate) return;
    const errorEl = $('#lock-error');
    errorEl.hidden = true;
    try {
      const res = await fetch(`${API}?action=verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: candidate })
      });
      const data = await res.json();
      if (data.ok) {
        localStorage.setItem(CODE_KEY, candidate);
        viewer = { id: data.id, name: data.name, isAdmin: data.isAdmin, isPlanner: data.isPlanner };
        await showApp();
      } else {
        errorEl.textContent = "That's not it — try again.";
        errorEl.hidden = false;
        $('#pin-input').select();
      }
    } catch (err) {
      errorEl.textContent = "Couldn't reach the list — check your connection and try again.";
      errorEl.hidden = false;
    }
  });

  $('#lock-btn').addEventListener('click', () => {
    localStorage.removeItem(CODE_KEY);
    location.reload();
  });

  // ---------- Authed API helper ----------
  async function callApi(action, body) {
    const res = await fetch(`${API}?action=${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Access-Code': getCode() },
      body: JSON.stringify(body)
    });
    if (res.status === 401) {
      showToast('Your code stopped working — locking this device.');
      setTimeout(() => {
        localStorage.removeItem(CODE_KEY);
        location.reload();
      }, 1200);
      throw new Error('unauthorized');
    }
    if (res.status === 403) {
      const data = await res.json().catch(() => ({}));
      showToast(data.error || "You don't have access to do that.");
      throw new Error('forbidden');
    }
    return res.json();
  }

  function debouncedSave(key, fn, delay = 500) {
    clearTimeout(saveTimers[key]);
    saveTimers[key] = setTimeout(fn, delay);
  }

  function flashSaved() {
    $('#save-indicator').textContent = 'Saved';
    clearTimeout(flashSaved._t);
    flashSaved._t = setTimeout(() => { $('#save-indicator').textContent = ''; }, 1400);
  }

  // ---------- Full data (authenticated app) ----------
  async function loadFullData() {
    const res = await fetch(API, { headers: { 'X-Access-Code': getCode() } });
    if (res.status === 401) {
      localStorage.removeItem(CODE_KEY);
      showLock();
      return;
    }
    const data = await res.json();
    state = { people: data.people, purchasers: data.purchasers || [], planning: data.planning || null };
    viewer = data.viewer;
    if (!activePersonId || !state.people.some(p => p.id === activePersonId)) {
      activePersonId = state.people.length ? state.people[0].id : null;
    }
    renderTabs();
    renderSheet();
  }

  function currentPerson() {
    return state.people.find(p => p.id === activePersonId);
  }

  function populateRowPurchaserSelect(select, currentValue) {
    select.innerHTML = '<option value="">Who\'s getting it?</option>';
    (state.purchasers || []).forEach(name => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      select.appendChild(opt);
    });
    if (currentValue && !(state.purchasers || []).includes(currentValue)) {
      const opt = document.createElement('option');
      opt.value = currentValue;
      opt.textContent = currentValue;
      select.appendChild(opt);
    }
    select.value = currentValue || '';
  }

  function populateOverviewPurchaserFilter() {
    const select = $('#ov-purchaser');
    const prev = select.value || 'all';
    select.innerHTML = '<option value="all">Any purchaser</option><option value="">Unassigned</option>';
    (state.purchasers || []).forEach(name => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      select.appendChild(opt);
    });
    const validValues = ['all', ''].concat(state.purchasers || []);
    select.value = validValues.includes(prev) ? prev : 'all';
  }

  // ---------- Tabs ----------
  function renderTabs() {
    const tabsEl = $('#tabs');
    tabsEl.innerHTML = '';

    const overviewBtn = document.createElement('button');
    overviewBtn.className = 'tab tab-overview' + (viewMode === 'overview' ? ' is-active' : '');
    overviewBtn.textContent = '📊 Overview';
    overviewBtn.addEventListener('click', () => { viewMode = 'overview'; renderTabs(); renderSheet(); });
    tabsEl.appendChild(overviewBtn);

    const importBtn = document.createElement('button');
    importBtn.className = 'tab tab-overview' + (viewMode === 'import' ? ' is-active' : '');
    importBtn.textContent = '📥 Import';
    importBtn.addEventListener('click', () => { viewMode = 'import'; renderTabs(); renderSheet(); });
    tabsEl.appendChild(importBtn);

    if (viewer && viewer.isAdmin) {
      const adminBtn = document.createElement('button');
      adminBtn.className = 'tab tab-overview' + (viewMode === 'admin' ? ' is-active' : '');
      adminBtn.textContent = '🔐 Admin';
      adminBtn.addEventListener('click', () => { viewMode = 'admin'; renderTabs(); renderSheet(); });
      tabsEl.appendChild(adminBtn);
    }

    if (viewer && viewer.isPlanner) {
      const planBtn = document.createElement('button');
      planBtn.className = 'tab tab-overview' + (viewMode === 'planning' ? ' is-active' : '');
      planBtn.textContent = '🎁 Parents Planning';
      planBtn.addEventListener('click', () => { viewMode = 'planning'; renderTabs(); renderSheet(); });
      tabsEl.appendChild(planBtn);
    }

    tabsEl.appendChild(document.createElement('hr')).className = 'tabs-divider';

    state.people.forEach(person => {
      const btn = document.createElement('button');
      btn.className = 'tab' + (viewMode === 'person' && person.id === activePersonId ? ' is-active' : '');
      const openCount = person.items.filter(i => !i.purchased).length;
      const youTag = person.isOwn ? ' <span class="you-tag">you</span>' : '';
      btn.innerHTML = `${escapeHtml(person.name)}${youTag}<span class="tab-count">${openCount}</span>`;
      btn.addEventListener('click', () => {
        viewMode = 'person';
        activePersonId = person.id;
        activeFilter = 'all';
        $$('.filter-chip').forEach(c => c.classList.toggle('is-active', c.dataset.filter === 'all'));
        renderTabs();
        renderSheet();
      });
      tabsEl.appendChild(btn);
    });

    if (viewer && viewer.isAdmin) {
      const addBtn = document.createElement('button');
      addBtn.className = 'add-tab';
      addBtn.textContent = '+ Add a list';
      addBtn.addEventListener('click', async () => {
        const name = prompt("Whose list is this?");
        if (!name || !name.trim()) return;
        try {
          const data = await callApi('addPerson', { name: name.trim() });
          if (data.ok) {
            state.people.push(data.person);
            viewMode = 'person';
            activePersonId = data.person.id;
            activeFilter = 'all';
            renderTabs();
            renderSheet();
            flashSaved();
          }
        } catch (err) { /* handled in callApi */ }
      });
      tabsEl.appendChild(addBtn);
    }
  }

  // ---------- Sheet ----------
  function renderSheet() {
    $('#person-view').hidden = viewMode !== 'person';
    $('#overview-view').hidden = viewMode !== 'overview';
    $('#import-view').hidden = viewMode !== 'import';
    $('#admin-view').hidden = viewMode !== 'admin';
    $('#planning-view').hidden = viewMode !== 'planning';

    if (viewMode === 'overview') { renderOverview(); return; }
    if (viewMode === 'import') { populateImportPersonSelect(); return; }
    if (viewMode === 'admin') { loadAdminRoster(); return; }
    if (viewMode === 'planning') { renderPlanning(); return; }

    const person = currentPerson();
    if (!person) {
      $('#sheet-title').textContent = 'No lists yet';
      $('#rows').innerHTML = '<p class="empty-note">Add a list to get started.</p>';
      return;
    }
    $('#sheet-title').textContent = person.name;
    $('#remove-person').hidden = !(viewer && viewer.isAdmin);
    $('#own-list-banner').hidden = !person.isOwn;
    renderRows(person);
  }

  // ---------- Overview dashboard ----------
  function populateOverviewPersonFilter() {
    const select = $('#ov-person');
    const prev = select.value || 'all';
    select.innerHTML = '<option value="all">Everyone\'s lists</option>';
    state.people.filter(p => !p.isOwn).forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      select.appendChild(opt);
    });
    select.value = state.people.some(p => p.id === prev && !p.isOwn) ? prev : 'all';
  }

  function renderOverview() {
    populateOverviewPersonFilter();
    populateOverviewPurchaserFilter();
    const visiblePeople = state.people.filter(p => !p.isOwn); // your own list is masked — excluded from stats

    let allItems = [];
    visiblePeople.forEach(person => person.items.forEach(item => allItems.push({ person, item })));

    const totalItems = allItems.length;
    const purchasedCount = allItems.filter(x => x.item.purchased).length;
    const openCount = totalItems - purchasedCount;

    $('#stat-row').innerHTML = `
      <div class="stat-card"><div class="stat-num">${totalItems}</div><div class="stat-label">Total wishes</div></div>
      <div class="stat-card"><div class="stat-num">${openCount}</div><div class="stat-label">Still to buy</div></div>
      <div class="stat-card"><div class="stat-num">${purchasedCount}</div><div class="stat-label">Already bought</div></div>
      <div class="stat-card"><div class="stat-num">${visiblePeople.length}</div><div class="stat-label">Lists you can see</div></div>
    `;

    const progressList = $('#progress-list');
    progressList.innerHTML = '';
    visiblePeople.forEach(person => {
      const total = person.items.length;
      const done = person.items.filter(i => i.purchased).length;
      const pct = total ? Math.round((done / total) * 100) : 0;
      const row = document.createElement('div');
      row.className = 'progress-item';
      row.innerHTML = `
        <span class="progress-name">${escapeHtml(person.name)}</span>
        <span class="progress-track"><span class="progress-fill" style="width:${pct}%"></span></span>
        <span class="progress-count">${done}/${total}</span>
      `;
      progressList.appendChild(row);
    });

    let filtered = allItems.filter(({ person, item }) => {
      if (overviewFilters.person !== 'all' && person.id !== overviewFilters.person) return false;
      if (overviewFilters.purchaser !== 'all' && (item.purchaser || '') !== overviewFilters.purchaser) return false;
      if (overviewFilters.holiday !== 'all' && (item.holiday || 'Either') !== overviewFilters.holiday) return false;
      if (overviewFilters.status === 'open' && item.purchased) return false;
      if (overviewFilters.status === 'done' && !item.purchased) return false;
      if (overviewFilters.search && !(item.item || '').toLowerCase().includes(overviewFilters.search.toLowerCase())) return false;
      return true;
    });

    const rowsEl = $('#overview-rows');
    rowsEl.innerHTML = '';
    if (!filtered.length) {
      rowsEl.innerHTML = '<p class="empty-note">Nothing matches these filters.</p>';
      return;
    }

    const template = $('#row-template');
    filtered.forEach(({ person, item }) => {
      const node = template.content.cloneNode(true);
      const row = $('.row', node);
      row.dataset.id = item.id;
      if (item.purchased) row.classList.add('is-done');

      const personTag = document.createElement('span');
      personTag.className = 'row-person';
      personTag.textContent = person.name;
      row.insertBefore(personTag, row.firstChild);

      function patch(fields) {
        Object.assign(item, fields);
        const key = `${person.id}:${item.id}:${Object.keys(fields)[0]}`;
        debouncedSave(key, async () => {
          try {
            await callApi('updateItem', { personId: person.id, itemId: item.id, patch: fields });
            flashSaved();
          } catch (err) { /* handled in callApi */ }
        });
      }

      const check = $('.row-check', node);
      check.checked = !!item.purchased;
      check.addEventListener('change', () => {
        patch({ purchased: check.checked });
        renderTabs();
        renderOverview();
      });

      const itemInput = $('.row-item', node);
      itemInput.value = item.item || '';
      itemInput.readOnly = true;

      const purchaserSelect = $('.row-purchaser', node);
      populateRowPurchaserSelect(purchaserSelect, item.purchaser || '');
      purchaserSelect.addEventListener('change', () => patch({ purchaser: purchaserSelect.value }));

      const holidaySelect = $('.row-holiday', node);
      holidaySelect.value = item.holiday || 'Either';
      holidaySelect.addEventListener('change', () => patch({ holiday: holidaySelect.value }));

      const linkInput = $('.row-link', node);
      linkInput.value = item.link || '';
      linkInput.readOnly = true;
      const openLink = $('.row-open', node);
      if (item.link) { openLink.href = item.link; openLink.classList.add('has-link'); }

      const notesInput = $('.row-notes', node);
      notesInput.value = item.notes || '';
      notesInput.readOnly = true;

      $('.row-delete', node).remove();
      rowsEl.appendChild(node);
    });
  }

  ['ov-person', 'ov-purchaser', 'ov-holiday', 'ov-status'].forEach(id => {
    $('#' + id).addEventListener('change', (e) => {
      overviewFilters[id.replace('ov-', '')] = e.target.value;
      renderOverview();
    });
  });
  $('#ov-search').addEventListener('input', (e) => {
    overviewFilters.search = e.target.value;
    renderOverview();
  });

  // ---------- Person rows ----------
  function renderRows(person) {
    const rowsEl = $('#rows');
    rowsEl.classList.toggle('own-list', !!person.isOwn);
    rowsEl.innerHTML = '';
    const template = $('#row-template');

    let items = person.items;
    if (activeFilter === 'open') items = items.filter(i => !i.purchased);
    if (activeFilter === 'done') items = items.filter(i => i.purchased);
    $('.filter-row').hidden = !!person.isOwn; // filtering by purchased makes no sense on your own masked list

    if (!items.length) {
      const msg = person.items.length ? "Nothing matches this filter." : "Nothing on this list yet — add the first thing below.";
      rowsEl.innerHTML = `<p class="empty-note">${msg}</p>`;
      return;
    }

    items.forEach(item => {
      const node = template.content.cloneNode(true);
      const row = $('.row', node);
      row.dataset.id = item.id;
      if (item.purchased) row.classList.add('is-done');

      function patch(fields) {
        Object.assign(item, fields);
        const key = `${person.id}:${item.id}:${Object.keys(fields)[0]}`;
        debouncedSave(key, async () => {
          try {
            await callApi('updateItem', { personId: person.id, itemId: item.id, patch: fields });
            flashSaved();
          } catch (err) { /* handled in callApi */ }
        });
      }

      const check = $('.row-check', node);
      check.checked = !!item.purchased;
      check.addEventListener('change', () => {
        row.classList.toggle('is-done', check.checked);
        patch({ purchased: check.checked });
        renderTabs();
      });

      const itemInput = $('.row-item', node);
      itemInput.value = item.item || '';
      itemInput.addEventListener('input', () => patch({ item: itemInput.value }));

      const purchaserSelect = $('.row-purchaser', node);
      populateRowPurchaserSelect(purchaserSelect, item.purchaser || '');
      purchaserSelect.addEventListener('change', () => patch({ purchaser: purchaserSelect.value }));

      const holidaySelect = $('.row-holiday', node);
      holidaySelect.value = item.holiday || 'Either';
      holidaySelect.addEventListener('change', () => patch({ holiday: holidaySelect.value }));

      const linkInput = $('.row-link', node);
      linkInput.value = item.link || '';
      const openLink = $('.row-open', node);
      function syncLink() {
        if (item.link) { openLink.href = item.link; openLink.classList.add('has-link'); }
        else { openLink.classList.remove('has-link'); }
      }
      syncLink();
      linkInput.addEventListener('input', () => { item.link = linkInput.value; syncLink(); patch({ link: linkInput.value }); });

      const notesInput = $('.row-notes', node);
      notesInput.value = item.notes || '';
      notesInput.addEventListener('input', () => patch({ notes: notesInput.value }));

      const deleteBtn = $('.row-delete', node);
      if (item.canDelete === false) deleteBtn.remove();
      else deleteBtn.addEventListener('click', async () => {
        if (!confirm(`Remove "${item.item || 'this item'}" from the list?`)) return;
        try {
          await callApi('deleteItem', { personId: person.id, itemId: item.id });
          person.items = person.items.filter(i => i.id !== item.id);
          renderTabs();
          renderRows(person);
          flashSaved();
        } catch (err) { /* handled in callApi */ }
      });

      rowsEl.appendChild(node);
    });
  }

  $('#add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const person = currentPerson();
    if (!person) return;
    const itemInput = $('#add-item');
    const linkInput = $('#add-link');
    const notesInput = $('#add-notes');
    const text = itemInput.value.trim();
    if (!text) return;
    try {
      const data = await callApi('addItem', {
        personId: person.id, item: text, link: linkInput.value.trim(), notes: notesInput.value.trim(), purchaser: '', holiday: 'Either'
      });
      if (data.ok) {
        person.items.push(data.item);
        itemInput.value = ''; linkInput.value = ''; notesInput.value = '';
        autosizeAll();
        renderTabs();
        renderRows(person);
        flashSaved();
      }
    } catch (err) { /* handled in callApi */ }
  });

  $$('.filter-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      activeFilter = chip.dataset.filter;
      $$('.filter-chip').forEach(c => c.classList.toggle('is-active', c === chip));
      renderRows(currentPerson());
    });
  });

  $('#remove-person').addEventListener('click', async () => {
    const person = currentPerson();
    if (!person) return;
    if (!confirm(`Remove "${person.name}"'s whole list? This can't be undone.`)) return;
    try {
      await callApi('removePerson', { personId: person.id });
      state.people = state.people.filter(p => p.id !== person.id);
      activePersonId = state.people.length ? state.people[0].id : null;
      renderTabs();
      renderSheet();
      flashSaved();
    } catch (err) { /* handled in callApi */ }
  });

  // ---------- Import from spreadsheet ----------
  let parsedImportRows = [];

  function populateImportPersonSelect() {
    const select = $('#import-person');
    const prev = select.value;
    select.innerHTML = '';
    state.people.forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name + (p.isOwn ? ' (you)' : '');
      select.appendChild(opt);
    });
    if (state.people.some(p => p.id === prev)) select.value = prev;
  }

  function showImportFeedback(text, isError) {
    const el = $('#import-feedback');
    el.textContent = text;
    el.hidden = false;
    el.classList.toggle('is-success', !isError);
  }

  function parseWorkbookRows(workbook) {
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });
    let headerIdx = rows.findIndex(r => String(r[0] || '').trim().toLowerCase() === 'item');
    if (headerIdx === -1) headerIdx = 0;
    return rows.slice(headerIdx + 1)
      .map(r => ({ item: String(r[0] || '').trim(), link: String(r[1] || '').trim(), notes: String(r[2] || '').trim() }))
      .filter(r => r.item);
  }

  $('#import-preview-btn').addEventListener('click', () => {
    const fileInput = $('#import-file');
    $('#import-feedback').hidden = true;
    $('#import-preview').hidden = true;
    const file = fileInput.files && fileInput.files[0];
    if (!file) { showImportFeedback('Choose a filled-out spreadsheet first.', true); return; }
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const workbook = XLSX.read(e.target.result, { type: 'array' });
        parsedImportRows = parseWorkbookRows(workbook);
        if (!parsedImportRows.length) {
          showImportFeedback("Couldn't find any filled-in rows — check the file and try again.", true);
          return;
        }
        renderImportPreview();
      } catch (err) {
        showImportFeedback("Couldn't read that file — make sure it's the template .xlsx or .csv.", true);
      }
    };
    reader.onerror = () => showImportFeedback("Couldn't read that file.", true);
    reader.readAsArrayBuffer(file);
  });

  function renderImportPreview() {
    const opt = $('#import-person option:checked');
    const personName = opt ? opt.textContent : '';
    $('#import-preview-title').textContent = `${parsedImportRows.length} item${parsedImportRows.length === 1 ? '' : 's'} ready to add to ${personName}'s list`;
    const rowsEl = $('#import-preview-rows');
    rowsEl.innerHTML = '';
    parsedImportRows.forEach(row => {
      const div = document.createElement('div');
      div.className = 'row';
      div.innerHTML = `<div class="row-main">
        <div class="import-preview-item">${escapeHtml(row.item)}</div>
        <div class="import-preview-meta">${[row.link, row.notes].filter(Boolean).map(escapeHtml).join(' · ')}</div>
      </div>`;
      rowsEl.appendChild(div);
    });
    $('#import-preview').hidden = false;
  }

  $('#import-confirm-btn').addEventListener('click', async () => {
    const personId = $('#import-person').value;
    if (!personId || !parsedImportRows.length) return;
    try {
      const data = await callApi('bulkAdd', { personId, items: parsedImportRows });
      if (data.ok) {
        const person = state.people.find(p => p.id === personId);
        if (person) person.items.push(...data.items);
        showImportFeedback(`Added ${data.items.length} item${data.items.length === 1 ? '' : 's'}.`, false);
        $('#import-preview').hidden = true;
        $('#import-file').value = '';
        parsedImportRows = [];
        renderTabs();
        flashSaved();
      } else {
        showImportFeedback(data.error || "Couldn't import — try again.", true);
      }
    } catch (err) { /* handled in callApi */ }
  });

  // ---------- Admin panel ----------
  let adminRoster = [];

  async function loadAdminRoster() {
    renderPurchaserChips();
    try {
      const data = await callApi('adminRoster', {});
      adminRoster = data.people || [];
      renderAdminRoster();
    } catch (err) { /* handled in callApi */ }
  }

  function renderPurchaserChips() {
    const container = $('#purchaser-chips');
    const list = state.purchasers || [];
    if (!list.length) {
      container.innerHTML = '<span class="import-preview-meta">No purchasers yet — add one below.</span>';
      return;
    }
    container.innerHTML = '';
    list.forEach(name => {
      const chip = document.createElement('span');
      chip.className = 'purchaser-chip';
      chip.innerHTML = `${escapeHtml(name)} `;
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.title = 'Remove';
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', async () => {
        if (!confirm(`Remove ${name} from the purchaser list? Items already assigned to them keep showing "${name}".`)) return;
        try {
          const data = await callApi('removePurchaser', { name });
          state.purchasers = data.purchasers;
          renderPurchaserChips();
          flashSaved();
        } catch (err) { /* handled in callApi */ }
      });
      chip.appendChild(removeBtn);
      container.appendChild(chip);
    });
  }

  $('#add-purchaser-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#add-purchaser-input');
    const name = input.value.trim();
    if (!name) return;
    try {
      const data = await callApi('addPurchaser', { name });
      if (data.ok) {
        state.purchasers = data.purchasers;
        input.value = '';
        renderPurchaserChips();
        flashSaved();
      } else {
        showToast(data.error || "Couldn't add that name.");
      }
    } catch (err) { /* handled in callApi */ }
  });

  function renderAdminRoster() {
    const container = $('#admin-rows');
    container.innerHTML = '';
    adminRoster.forEach(person => {
      const card = document.createElement('div');
      card.className = 'admin-card';

      const others = adminRoster.filter(p => p.id !== person.id);
      const checklist = others.map(o => `
        <label class="admin-check">
          <input type="checkbox" data-see="${o.id}" ${person.visibleIds.includes(o.id) ? 'checked' : ''}>
          ${escapeHtml(o.name)}
        </label>
      `).join('');

      const codeHidden = person.code === null;
      const codeRowHtml = codeHidden
        ? `<div class="admin-code-row">
            <span class="field-label" style="margin:0;">Code:</span>
            <span class="import-preview-meta">hidden from you</span>
          </div>`
        : `<div class="admin-code-row">
            <span class="field-label" style="margin:0;">Code:</span>
            <code class="admin-code">${escapeHtml(person.code)}</code>
            <button type="button" class="text-btn admin-copy">Copy</button>
            <button type="button" class="text-btn admin-regen">New code</button>
          </div>`;

      card.innerHTML = `
        <div class="admin-card-head">
          <strong>${escapeHtml(person.name)}</strong>
          <label class="admin-check"><input type="checkbox" class="admin-flag" ${person.isAdmin ? 'checked' : ''}> Admin</label>
        </div>
        ${codeRowHtml}
        <div class="admin-visibility">
          <span class="field-label">Can see full purchase info for:</span>
          <div class="admin-checklist">${checklist || '<span class="import-preview-meta">No one else yet.</span>'}</div>
          <div class="admin-visibility-actions">
            <button type="button" class="text-btn admin-select-all">Everyone but themself</button>
            <button type="button" class="text-btn admin-clear">Clear all</button>
          </div>
        </div>
      `;

      card.querySelector('.admin-flag').addEventListener('change', async (e) => {
        try {
          await callApi('setAdmin', { personId: person.id, isAdmin: e.target.checked });
          person.isAdmin = e.target.checked;
          flashSaved();
        } catch (err) { e.target.checked = !e.target.checked; }
      });

      if (!codeHidden) {
        card.querySelector('.admin-copy').addEventListener('click', () => {
          navigator.clipboard && navigator.clipboard.writeText(person.code);
          showToast(`Copied ${person.name}'s code.`);
        });

        card.querySelector('.admin-regen').addEventListener('click', async () => {
          if (!confirm(`Generate a new code for ${person.name}? Their old code will stop working.`)) return;
          try {
            const data = await callApi('regenerateCode', { personId: person.id });
            person.code = data.code;
            renderAdminRoster();
            flashSaved();
          } catch (err) { /* handled in callApi */ }
        });
      }

      function saveVisibility() {
        const ids = $$('input[data-see]', card).filter(cb => cb.checked).map(cb => cb.dataset.see);
        debouncedSave(`admin-vis-${person.id}`, async () => {
          try {
            await callApi('setPermissions', { personId: person.id, visibleIds: ids });
            person.visibleIds = ids;
            flashSaved();
          } catch (err) { /* handled in callApi */ }
        });
      }

      $$('input[data-see]', card).forEach(cb => cb.addEventListener('change', saveVisibility));

      card.querySelector('.admin-select-all').addEventListener('click', () => {
        $$('input[data-see]', card).forEach(cb => { cb.checked = true; });
        saveVisibility();
      });
      card.querySelector('.admin-clear').addEventListener('click', () => {
        $$('input[data-see]', card).forEach(cb => { cb.checked = false; });
        saveVisibility();
      });

      container.appendChild(card);
    });
  }

  // ---------- Parents Planning (private — Chris & Jill only) ----------
  function currentPlanning() {
    return state.planning || { columns: [], rows: [] };
  }

  function renderPlanning() {
    const planning = currentPlanning();
    const headerRow = $('#planning-header-row');
    Array.from(headerRow.querySelectorAll('.planning-col-head')).forEach(el => el.remove());

    planning.columns.forEach(col => {
      const th = document.createElement('th');
      th.className = 'planning-col-head';
      th.innerHTML = `
        <input type="text" class="planning-col-input" value="${escapeHtml(col.label)}" maxlength="40">
        <button type="button" class="planning-col-remove" title="Remove column">×</button>
      `;
      const input = th.querySelector('.planning-col-input');
      input.addEventListener('change', async () => {
        const label = input.value.trim() || col.label;
        input.value = label;
        col.label = label;
        try {
          await callApi('planningRenameColumn', { columnId: col.id, label });
          flashSaved();
        } catch (err) { /* handled in callApi */ }
      });
      th.querySelector('.planning-col-remove').addEventListener('click', async () => {
        if (!confirm(`Remove the "${col.label}" column? This removes it from every category.`)) return;
        try {
          await callApi('planningDeleteColumn', { columnId: col.id });
          planning.columns = planning.columns.filter(c => c.id !== col.id);
          planning.rows.forEach(r => { if (r.cells) delete r.cells[col.id]; });
          renderPlanning();
          flashSaved();
        } catch (err) { /* handled in callApi */ }
      });
      headerRow.appendChild(th);
    });

    const body = $('#planning-body');
    body.innerHTML = '';

    if (!planning.rows.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = planning.columns.length + 1;
      td.className = 'empty-note';
      td.textContent = planning.columns.length
        ? 'No categories yet — add one above, like "Stuffy" or "Big item".'
        : 'Add a column for each person, then a category to start comparing.';
      tr.appendChild(td);
      body.appendChild(tr);
    } else {
      planning.rows.forEach(row => {
        const tr = document.createElement('tr');

        const rowHead = document.createElement('th');
        rowHead.className = 'planning-row-head';
        rowHead.innerHTML = `
          <input type="text" class="planning-row-input" value="${escapeHtml(row.category)}" maxlength="60">
          <button type="button" class="planning-row-remove" title="Remove category">×</button>
        `;
        const rowInput = rowHead.querySelector('.planning-row-input');
        rowInput.addEventListener('change', async () => {
          const category = rowInput.value.trim() || row.category;
          rowInput.value = category;
          row.category = category;
          try {
            await callApi('planningRenameRow', { rowId: row.id, category });
            flashSaved();
          } catch (err) { /* handled in callApi */ }
        });
        rowHead.querySelector('.planning-row-remove').addEventListener('click', async () => {
          if (!confirm(`Remove the "${row.category}" row?`)) return;
          try {
            await callApi('planningDeleteRow', { rowId: row.id });
            planning.rows = planning.rows.filter(r => r.id !== row.id);
            renderPlanning();
            flashSaved();
          } catch (err) { /* handled in callApi */ }
        });
        tr.appendChild(rowHead);

        planning.columns.forEach(col => {
          const td = document.createElement('td');
          td.className = 'planning-cell';
          const cell = (row.cells && row.cells[col.id]) || { item: '', cost: null, done: false };
          td.innerHTML = `
            <input type="text" class="planning-cell-item" placeholder="Item" value="${escapeHtml(cell.item || '')}">
            <div class="planning-cell-meta">
              <input type="number" class="planning-cell-cost" placeholder="$" min="0" step="0.01" value="${cell.cost != null ? cell.cost : ''}">
              <label class="planning-cell-done"><input type="checkbox" ${cell.done ? 'checked' : ''}> bought</label>
            </div>
          `;
          function patchCell(fields) {
            Object.assign(cell, fields);
            if (!row.cells) row.cells = {};
            row.cells[col.id] = cell;
            const key = `plan:${row.id}:${col.id}:${Object.keys(fields)[0]}`;
            debouncedSave(key, async () => {
              try {
                await callApi('planningUpdateCell', { rowId: row.id, columnId: col.id, patch: fields });
                flashSaved();
                renderPlanningTotals();
              } catch (err) { /* handled in callApi */ }
            });
          }
          td.querySelector('.planning-cell-item').addEventListener('input', (e) => patchCell({ item: e.target.value }));
          td.querySelector('.planning-cell-cost').addEventListener('input', (e) => {
            patchCell({ cost: e.target.value === '' ? null : Number(e.target.value) });
          });
          td.querySelector('.planning-cell-done input').addEventListener('change', (e) => patchCell({ done: e.target.checked }));
          tr.appendChild(td);
        });

        body.appendChild(tr);
      });
    }

    renderPlanningTotals();
  }

  function renderPlanningTotals() {
    const planning = currentPlanning();
    const totalsRow = $('#planning-totals-row');
    Array.from(totalsRow.querySelectorAll('.planning-total-cell')).forEach(el => el.remove());
    planning.columns.forEach(col => {
      const sum = planning.rows.reduce((acc, row) => {
        const cell = row.cells && row.cells[col.id];
        const cost = cell && typeof cell.cost === 'number' ? cell.cost : 0;
        return acc + cost;
      }, 0);
      const th = document.createElement('th');
      th.className = 'planning-total-cell';
      th.textContent = `$${sum.toFixed(2)}`;
      totalsRow.appendChild(th);
    });
  }

  $('#planning-add-row-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#planning-add-row-input');
    const category = input.value.trim();
    if (!category) return;
    try {
      const data = await callApi('planningAddRow', { category });
      if (data.ok) {
        state.planning.rows.push(data.row);
        input.value = '';
        renderPlanning();
        flashSaved();
      } else {
        showToast(data.error || "Couldn't add that.");
      }
    } catch (err) { /* handled in callApi */ }
  });

  $('#planning-add-column-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#planning-add-column-input');
    const label = input.value.trim();
    if (!label) return;
    try {
      const data = await callApi('planningAddColumn', { label });
      if (data.ok) {
        state.planning.columns.push(data.column);
        state.planning.rows.forEach(r => {
          if (!r.cells) r.cells = {};
          if (!r.cells[data.column.id]) r.cells[data.column.id] = { item: '', cost: null, done: false };
        });
        input.value = '';
        renderPlanning();
        flashSaved();
      } else {
        showToast(data.error || "Couldn't add that.");
      }
    } catch (err) { /* handled in callApi */ }
  });

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  }

  // ---------- Boot ----------
  if (getCode()) {
    showApp();
  } else {
    showLanding();
    populateQuickPersonList();
  }
})();
