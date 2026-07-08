// SSE subscriber registry. Each session id maps to a set of open responses.
const subscribers = new Map(); // sessionId -> Set<res>

export function subscribe(sessionId, res) {
  if (!subscribers.has(sessionId)) subscribers.set(sessionId, new Set());
  subscribers.get(sessionId).add(res);

  const heartbeat = setInterval(() => {
    try {
      res.write(': heartbeat\n\n');
    } catch {
      /* cleaned up on close */
    }
  }, 15000);

  res.on('close', () => {
    clearInterval(heartbeat);
    const set = subscribers.get(sessionId);
    if (set) {
      set.delete(res);
      if (set.size === 0) subscribers.delete(sessionId);
    }
  });
}

export function broadcast(sessionId, event, data) {
  const set = subscribers.get(sessionId);
  if (!set || set.size === 0) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of set) {
    try {
      res.write(payload);
    } catch {
      set.delete(res);
    }
  }
}
