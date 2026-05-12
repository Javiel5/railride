async function post(topic, payload, extraHeaders = {}) {
  if (!topic) throw new Error('ntfy topic not configured');

  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(`https://ntfy.sh/${topic}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...extraHeaders,
      },
      body: JSON.stringify({
        topic,
        ...payload,
      }),
      signal: ctrl.signal,
    });
    clearTimeout(id);
    if (!res.ok) throw new Error(`ntfy HTTP ${res.status}`);
    return res;
  } catch (e) {
    clearTimeout(id);
    throw e;
  }
}

export async function sendNow(topic, title, message, priority = 4) {
  return post(topic, { title, message, priority, tags: ['train'] });
}

export async function sendScheduled(topic, title, message, atDate, messageId) {
  // atDate: a Date object for when ntfy should deliver the message
  return post(
    topic,
    { title, message, priority: 4, tags: ['train'] },
    {
      At: atDate.toISOString(),
      'Message-Id': messageId,
    }
  );
}

export async function cancelScheduled(topic, messageId) {
  if (!topic || !messageId) return;
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), 6000);
  try {
    await fetch(`https://ntfy.sh/${topic}/${messageId}`, {
      method: 'DELETE',
      signal: ctrl.signal,
    });
  } catch {
    // silently ignore
  } finally {
    clearTimeout(id);
  }
}

export function generateMessageId() {
  return `railride-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export async function sendTest(topic) {
  return sendNow(topic, '🚆 RailRide Test', 'Push notifications are working!', 3);
}
