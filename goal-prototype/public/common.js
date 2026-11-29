/* global io */
const BASE = window.GOAL_BASE || '';
const socket = io({ path: `${BASE}/socket.io` });
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* idem */ } },
};
function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg; document.body.appendChild(t);
  setTimeout(() => t.remove(), 2500);
}
function secondsLeft(endsAt) { return Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)); }
function maxOf(obj) { return Math.max(1, ...Object.values(obj || {})); }
function wodText(v) {
  return `<div class="wod"><b>${esc(v.format)}</b><br>${v.chosen.map((ex) => `${esc(v.reps[ex])} ${esc(ex)}`).join('<br>')}</div>`;
}
