import { getStore } from "@netlify/blobs";

const KEY = "florida-2026";

const empty = () => ({ checked: {}, custom: [], removed: {}, updated: 0 });

function clean(s, max = 120) {
  return String(s || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
}

export default async (req) => {
  const store = getStore({ name: "florida-trip", consistency: "strong" });
  const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };

  let state = (await store.get(KEY, { type: "json" })) || empty();

  if (req.method === "GET") {
    return new Response(JSON.stringify(state), { headers });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers });
  }

  let op;
  try { op = await req.json(); } catch { op = null; }
  if (!op || typeof op.type !== "string") {
    return new Response(JSON.stringify({ error: "Bad request" }), { status: 400, headers });
  }

  const id = clean(op.id, 60);
  switch (op.type) {
    case "toggle":
      if (!id) break;
      if (op.checked) state.checked[id] = true; else delete state.checked[id];
      break;
    case "add": {
      const text = clean(op.text);
      const who = clean(op.who, 20);
      const cat = clean(op.cat, 40) || "Added";
      if (!text || !who) break;
      if (state.custom.length > 500) break;
      state.custom.push({ id: "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), who, cat, text });
      break;
    }
    case "remove":
      if (!id) break;
      if (id.startsWith("c")) state.custom = state.custom.filter((c) => c.id !== id);
      else state.removed[id] = true;
      delete state.checked[id];
      break;
    case "restore":
      state.removed = {};
      break;
    case "reset":
      state.checked = {};
      break;
    default:
      return new Response(JSON.stringify({ error: "Unknown op" }), { status: 400, headers });
  }

  state.updated = Date.now();
  await store.setJSON(KEY, state);
  return new Response(JSON.stringify(state), { headers });
};

export const config = { path: "/api/state" };
