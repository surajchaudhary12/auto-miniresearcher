export const API_BASE = 'http://localhost:8090';

export async function createSession(topic, domain, ideaTarget, compareGrounding = false) {
  const res = await fetch(`${API_BASE}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic, domain, ideaTarget, compareGrounding }),
  });
  if (!res.ok) throw new Error((await res.json()).error || `HTTP ${res.status}`);
  return res.json();
}

export async function fetchSessions() {
  const res = await fetch(`${API_BASE}/api/sessions`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function fetchResults(sessionId) {
  const res = await fetch(`${API_BASE}/api/sessions/${sessionId}/results`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function fetchLogs(sessionId) {
  const res = await fetch(`${API_BASE}/api/sessions/${sessionId}/logs`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function refineIdea(ideaId, feedback) {
  const res = await fetch(`${API_BASE}/api/ideas/${ideaId}/refine`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ feedback }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
  return res.json();
}

export async function deepDive(ideaId, regenerate = false) {
  const res = await fetch(`${API_BASE}/api/ideas/${ideaId}/deep-dive`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ regenerate }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
  return res.json();
}

export async function setPin(sessionId, pinned) {
  const res = await fetch(`${API_BASE}/api/sessions/${sessionId}/pin`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pinned }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
