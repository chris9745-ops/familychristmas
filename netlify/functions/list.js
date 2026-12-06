const { getStore } = require('@netlify/blobs');
const crypto = require('crypto');

const STORE_NAME = 'family-gift-list';
const DATA_KEY = 'data-2026';

const DEFAULT_NAMES = ['Milo', 'Colby', 'Meredith', 'Ethan', 'Emma', 'Alyssa', 'Colin', 'Amber', 'Misc Adults'];
const DEFAULT_ADMINS = ['Chris', 'Hollie'];
const DEFAULT_PURCHASERS = ['Sharon', 'KJ', 'Hollie', 'Jody', 'Chris', 'Jill'];
// Planners can see the private parents-only planning board. Deliberately separate from
// isAdmin — Hollie is an admin but is NOT a planner, and must never see this exists.
const DEFAULT_PLANNERS = ['Chris', 'Jill'];
const DEFAULT_PLANNING_COLUMNS = ['Meredith', 'Colby', 'Milo'];

function masterPin() {
  return process.env.FAMILY_PIN || null;
}

function json(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify(body)
  };
}

function makeStore() {
  const siteID = process.env.BLOBS_SITE_ID;
  const token = process.env.BLOBS_TOKEN;
  if (siteID && token) {
    return getStore({ name: STORE_NAME, siteID, token });
  }
  return getStore(STORE_NAME);
}

function newId() {
  return crypto.randomBytes(5).toString('hex');
}

function genCode() {
  return String(Math.floor(100000 + Math.random() * 900000)); // 6-digit code
}

function clean(str, max) {
  return String(str || '').trim().slice(0, max || 500);
}

function cleanCost(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.min(100000, Math.round(num * 100) / 100));
}

function ensureCell(row, columnId) {
  if (!row.cells) row.cells = {};
  if (!row.cells[columnId]) row.cells[columnId] = { item: '', cost: null, done: false };
  return row.cells[columnId];
}

function parseBody(event) {
  try { return JSON.parse(event.body || '{}'); } catch (e) { return null; }
}

function codeFromEvent(event) {
  return event.headers['x-access-code'] || event.headers['X-Access-Code'] || null;
}

async function loadRaw(store) {
  return await store.get(DATA_KEY, { type: 'json' });
}

async function saveData(store, data) {
  await store.setJSON(DATA_KEY, data);
}

// Brings old data (or a brand-new store) up to the current shape: every person
// has a code, an admin flag, and a visibility list; Chris and Hollie exist and are admins.
function ensureMigrated(raw) {
  let changed = false;
  let data = raw;
  if (!data || !Array.isArray(data.people)) {
    data = { people: DEFAULT_NAMES.map((name, i) => ({ id: 'p' + i, name, items: [] })) };
    changed = true;
  }
  data.people.forEach(p => {
    if (!p.code) { p.code = genCode(); changed = true; }
    if (typeof p.isAdmin !== 'boolean') { p.isAdmin = false; changed = true; }
    if (typeof p.isPlanner !== 'boolean') {
      // One-time bootstrap: whoever already matches a default-planner name becomes a
      // planner now; everyone else defaults to false, same pattern as isAdmin above.
      p.isPlanner = DEFAULT_PLANNERS.some(n => n.toLowerCase() === p.name.toLowerCase());
      changed = true;
    }
    if (!Array.isArray(p.visibleIds)) { p.visibleIds = []; changed = true; }
    if (!Array.isArray(p.items)) { p.items = []; changed = true; }
  });
  DEFAULT_ADMINS.forEach(name => {
    if (!data.people.some(p => p.name.toLowerCase() === name.toLowerCase())) {
      data.people.push({ id: newId(), name, code: genCode(), isAdmin: true, isPlanner: false, visibleIds: [], items: [] });
      changed = true;
    }
  });
  DEFAULT_PLANNERS.forEach(name => {
    if (!data.people.some(p => p.name.toLowerCase() === name.toLowerCase())) {
      data.people.push({ id: newId(), name, code: genCode(), isAdmin: false, isPlanner: true, visibleIds: [], items: [] });
      changed = true;
    }
  });
  if (!Array.isArray(data.purchasers)) {
    data.purchasers = DEFAULT_PURCHASERS.slice();
    changed = true;
  }
  if (!data.planning || typeof data.planning !== 'object' || !Array.isArray(data.planning.columns)) {
    data.planning = {
      columns: DEFAULT_PLANNING_COLUMNS.map(label => ({ id: newId(), label })),
      rows: []
    };
    changed = true;
  }
  return { data, changed };
}

async function loadData(store) {
  const raw = await loadRaw(store);
  const { data, changed } = ensureMigrated(raw);
  if (changed) await saveData(store, data);
  return data;
}

// Who may delete an item: admins always; otherwise only whoever added it. Items with no
// recorded adder (added before this rule, or via the public quick-add page) can be removed
// by the list's owner, but not by other non-admins.
function canDeleteItem(viewer, person, item) {
  if (viewer.isAdmin) return true;
  if (item.addedBy) return item.addedBy === viewer.id;
  return viewer.id === person.id;
}

function findViewer(data, code) {
  if (!code) return null;
  const mp = masterPin();
  if (mp && code === mp) {
    return { id: 'master', name: 'Admin override', isAdmin: true, isPlanner: true, visibleIds: data.people.map(p => p.id), isMaster: true };
  }
  const person = data.people.find(p => p.code === code);
  if (!person) return null;
  return { id: person.id, name: person.name, isAdmin: !!person.isAdmin, isPlanner: !!person.isPlanner, visibleIds: person.visibleIds || [], isMaster: false };
}

function canSee(viewer, personId) {
  if (!viewer) return false;
  if (viewer.isMaster) return true;
  if (viewer.id === personId) return true; // own list — always visible, contents masked separately
  return viewer.visibleIds.includes(personId);
}

exports.handler = async (event) => {
  const store = makeStore();
  if (event.httpMethod === 'OPTIONS') return json(200, { ok: true });

  const action = (event.queryStringParameters && event.queryStringParameters.action) || null;

  if (event.httpMethod === 'POST' && action === 'verify') {
    const body = parseBody(event) || {};
    const data = await loadData(store);
    const viewer = findViewer(data, clean(body.code, 50));
    if (!viewer) return json(200, { ok: false });
    return json(200, { ok: true, id: viewer.id, name: viewer.name, isAdmin: viewer.isAdmin, isPlanner: viewer.isPlanner });
  }

  // Public, unauthenticated GET: names only, for the quick-add dropdown. No items, no codes.
  if (event.httpMethod === 'GET' && !codeFromEvent(event)) {
    const data = await loadData(store);
    return json(200, { people: data.people.map(p => ({ id: p.id, name: p.name })) });
  }

  if (event.httpMethod === 'GET') {
    const data = await loadData(store);
    const viewer = findViewer(data, codeFromEvent(event));
    if (!viewer) return json(401, { error: 'Invalid code.' });
    const people = data.people
      .filter(p => canSee(viewer, p.id))
      .map(p => {
        const isOwn = viewer.id === p.id;
        return {
          id: p.id,
          name: p.name,
          isOwn,
          items: p.items.map(it => isOwn
            ? { id: it.id, item: it.item, link: it.link, notes: it.notes, holiday: it.holiday, purchaser: '', purchased: false, canDelete: canDeleteItem(viewer, p, it) }
            : { ...it, canDelete: canDeleteItem(viewer, p, it) })
        };
      });
    const responseBody = { viewer: { id: viewer.id, name: viewer.name, isAdmin: viewer.isAdmin, isPlanner: viewer.isPlanner }, people, purchasers: data.purchasers };
    // Planning data is only ever included in the response for an actual planner — a
    // non-planner (including other admins) never receives this key, not even empty.
    if (viewer.isPlanner) responseBody.planning = data.planning;
    return json(200, responseBody);
  }

  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed.' });

  const body = parseBody(event);
  if (!body) return json(400, { error: 'Bad request body.' });

  // Public, no code needed: append-only, used by the quick-add page.
  if (action === 'quickadd') {
    const { personId, item, link, notes } = body;
    const itemText = clean(item, 300);
    if (!personId || !itemText) return json(400, { error: 'Missing person or item.' });
    const data = await loadData(store);
    const person = data.people.find(p => p.id === personId);
    if (!person) return json(404, { error: 'No such list.' });
    const newItem = { id: newId(), item: itemText, purchaser: '', purchased: false, holiday: 'Either', link: clean(link, 500), notes: clean(notes, 500) };
    person.items.push(newItem);
    await saveData(store, data);
    return json(200, { ok: true, item: newItem });
  }

  // Everything else needs a valid personal code.
  const data = await loadData(store);
  const viewer = findViewer(data, codeFromEvent(event));
  if (!viewer) return json(401, { error: 'Invalid code.' });

  function requireAccess(personId) {
    if (!canSee(viewer, personId)) throw { status: 403, error: 'No access to that list.' };
    return data.people.find(p => p.id === personId);
  }
  function requireAdmin() {
    if (!viewer.isAdmin) throw { status: 403, error: 'Admins only.' };
  }
  function requirePlanner() {
    // Deliberately 404, not 403: a non-planner should see no sign this exists at all.
    if (!viewer.isPlanner) throw { status: 404, error: 'Not found.' };
  }

  try {
    if (action === 'addItem') {
      const person = requireAccess(body.personId);
      const isOwn = viewer.id === person.id;
      const newItem = {
        id: newId(),
        item: clean(body.item, 300),
        purchaser: isOwn ? '' : clean(body.purchaser, 100),
        purchased: false,
        holiday: body.holiday || 'Either',
        link: clean(body.link, 500),
        notes: clean(body.notes, 500),
        addedBy: viewer.id
      };
      person.items.push(newItem);
      await saveData(store, data);
      return json(200, { ok: true, item: { ...(isOwn ? { ...newItem, purchaser: '', purchased: false } : newItem), canDelete: true } });
    }

    if (action === 'updateItem') {
      const person = requireAccess(body.personId);
      const item = person.items.find(i => i.id === body.itemId);
      if (!item) return json(404, { error: 'Item not found.' });
      const isOwn = viewer.id === person.id;
      const patch = body.patch || {};
      if ('item' in patch) item.item = clean(patch.item, 300);
      if ('link' in patch) item.link = clean(patch.link, 500);
      if ('notes' in patch) item.notes = clean(patch.notes, 500);
      if ('holiday' in patch) item.holiday = patch.holiday;
      // Purchase info can never be set by the list's own owner, even if they try.
      if (!isOwn) {
        if ('purchaser' in patch) item.purchaser = clean(patch.purchaser, 100);
        if ('purchased' in patch) item.purchased = !!patch.purchased;
      }
      await saveData(store, data);
      return json(200, { ok: true });
    }

    if (action === 'deleteItem') {
      const person = requireAccess(body.personId);
      const target = person.items.find(i => i.id === body.itemId);
      if (!target) return json(404, { error: 'Item not found.' });
      if (!canDeleteItem(viewer, person, target)) {
        return json(403, { error: "You can only remove items you added." });
      }
      person.items = person.items.filter(i => i.id !== body.itemId);
      await saveData(store, data);
      return json(200, { ok: true });
    }

    if (action === 'bulkAdd') {
      const person = requireAccess(body.personId);
      const isOwn = viewer.id === person.id;
      const incoming = Array.isArray(body.items) ? body.items.slice(0, 200) : [];
      const created = incoming
        .map(row => ({
          id: newId(), item: clean(row.item, 300), purchaser: '', purchased: false,
          holiday: 'Either', link: clean(row.link, 500), notes: clean(row.notes, 500), addedBy: viewer.id
        }))
        .filter(row => row.item);
      if (!created.length) return json(400, { error: 'No valid rows to import.' });
      person.items.push(...created);
      await saveData(store, data);
      return json(200, { ok: true, items: created.map(it => ({ ...(isOwn ? { ...it, purchaser: '', purchased: false } : it), canDelete: true })) });
    }

    if (action === 'addPerson') {
      requireAdmin();
      const name = clean(body.name, 60);
      if (!name) return json(400, { error: 'Name required.' });
      const newPerson = { id: newId(), name, code: genCode(), isAdmin: false, visibleIds: [], items: [] };
      data.people.push(newPerson);
      await saveData(store, data);
      return json(200, { ok: true, person: { id: newPerson.id, name: newPerson.name, isOwn: false, items: [] } });
    }

    if (action === 'removePerson') {
      requireAdmin();
      data.people = data.people.filter(p => p.id !== body.personId);
      data.people.forEach(p => { p.visibleIds = p.visibleIds.filter(id => id !== body.personId); });
      await saveData(store, data);
      return json(200, { ok: true });
    }

    if (action === 'adminRoster') {
      requireAdmin();
      return json(200, {
        people: data.people.map(p => ({
          id: p.id,
          name: p.name,
          // A planner's code is never shown to an admin who isn't also a planner — otherwise
          // any admin could read it here and log in as that person to reach the private
          // planning board. The name and admin flag are still visible either way.
          code: (p.isPlanner && !viewer.isPlanner) ? null : p.code,
          isAdmin: !!p.isAdmin,
          visibleIds: p.visibleIds || []
        }))
      });
    }

    if (action === 'setPermissions') {
      requireAdmin();
      const person = data.people.find(p => p.id === body.personId);
      if (!person) return json(404, { error: 'No such person.' });
      const validIds = new Set(data.people.map(p => p.id));
      person.visibleIds = Array.isArray(body.visibleIds) ? body.visibleIds.filter(id => validIds.has(id) && id !== person.id) : [];
      await saveData(store, data);
      return json(200, { ok: true });
    }

    if (action === 'setAdmin') {
      requireAdmin();
      const person = data.people.find(p => p.id === body.personId);
      if (!person) return json(404, { error: 'No such person.' });
      person.isAdmin = !!body.isAdmin;
      await saveData(store, data);
      return json(200, { ok: true });
    }

    if (action === 'regenerateCode') {
      requireAdmin();
      const person = data.people.find(p => p.id === body.personId);
      if (!person) return json(404, { error: 'No such person.' });
      // A non-planner admin can't touch a planner's code at all — not even reset it —
      // so there's no path to ever learning or controlling it.
      if (person.isPlanner && !viewer.isPlanner) throw { status: 403, error: "Can't manage that person's code." };
      person.code = genCode();
      await saveData(store, data);
      return json(200, { ok: true, code: person.code });
    }

    if (action === 'setCode') {
      requireAdmin();
      const code = clean(body.code, 40);
      if (!code) return json(400, { error: 'Code required.' });
      if (data.people.some(p => p.code === code && p.id !== body.personId)) {
        return json(400, { error: 'That code is already taken by someone else.' });
      }
      const person = data.people.find(p => p.id === body.personId);
      if (!person) return json(404, { error: 'No such person.' });
      if (person.isPlanner && !viewer.isPlanner) throw { status: 403, error: "Can't manage that person's code." };
      person.code = code;
      await saveData(store, data);
      return json(200, { ok: true });
    }

    if (action === 'addPurchaser') {
      requireAdmin();
      const name = clean(body.name, 40);
      if (!name) return json(400, { error: 'Name required.' });
      if (data.purchasers.some(p => p.toLowerCase() === name.toLowerCase())) {
        return json(400, { error: 'That name is already on the list.' });
      }
      if (data.purchasers.length >= 40) return json(400, { error: 'That\'s a lot of purchasers — remove one first.' });
      data.purchasers.push(name);
      await saveData(store, data);
      return json(200, { ok: true, purchasers: data.purchasers });
    }

    if (action === 'removePurchaser') {
      requireAdmin();
      const name = clean(body.name, 40);
      data.purchasers = data.purchasers.filter(p => p !== name);
      await saveData(store, data);
      return json(200, { ok: true, purchasers: data.purchasers });
    }

    // ---- Private parents-only planning board (Chris & Jill only) ----

    if (action === 'planningAddColumn') {
      requirePlanner();
      const label = clean(body.label, 40);
      if (!label) return json(400, { error: 'Name required.' });
      const col = { id: newId(), label };
      data.planning.columns.push(col);
      data.planning.rows.forEach(r => ensureCell(r, col.id));
      await saveData(store, data);
      return json(200, { ok: true, column: col });
    }

    if (action === 'planningRenameColumn') {
      requirePlanner();
      const col = data.planning.columns.find(c => c.id === body.columnId);
      if (!col) return json(404, { error: 'No such column.' });
      col.label = clean(body.label, 40) || col.label;
      await saveData(store, data);
      return json(200, { ok: true });
    }

    if (action === 'planningDeleteColumn') {
      requirePlanner();
      data.planning.columns = data.planning.columns.filter(c => c.id !== body.columnId);
      data.planning.rows.forEach(r => { if (r.cells) delete r.cells[body.columnId]; });
      await saveData(store, data);
      return json(200, { ok: true });
    }

    if (action === 'planningAddRow') {
      requirePlanner();
      const category = clean(body.category, 60);
      if (!category) return json(400, { error: 'Category required.' });
      const row = { id: newId(), category, cells: {} };
      data.planning.columns.forEach(c => ensureCell(row, c.id));
      data.planning.rows.push(row);
      await saveData(store, data);
      return json(200, { ok: true, row });
    }

    if (action === 'planningRenameRow') {
      requirePlanner();
      const row = data.planning.rows.find(r => r.id === body.rowId);
      if (!row) return json(404, { error: 'No such row.' });
      row.category = clean(body.category, 60) || row.category;
      await saveData(store, data);
      return json(200, { ok: true });
    }

    if (action === 'planningDeleteRow') {
      requirePlanner();
      data.planning.rows = data.planning.rows.filter(r => r.id !== body.rowId);
      await saveData(store, data);
      return json(200, { ok: true });
    }

    if (action === 'planningUpdateCell') {
      requirePlanner();
      const row = data.planning.rows.find(r => r.id === body.rowId);
      if (!row) return json(404, { error: 'No such row.' });
      const cell = ensureCell(row, body.columnId);
      const patch = body.patch || {};
      if ('item' in patch) cell.item = clean(patch.item, 200);
      if ('cost' in patch) cell.cost = cleanCost(patch.cost);
      if ('done' in patch) cell.done = !!patch.done;
      await saveData(store, data);
      return json(200, { ok: true });
    }
  } catch (err) {
    if (err && err.status) return json(err.status, { error: err.error });
    throw err;
  }

  return json(400, { error: 'Unknown action.' });
};
