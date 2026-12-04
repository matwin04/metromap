// =========================
// WEBSOCKET FEEDS
// =========================

// Opens a feed that reconnects on its own until close() is called.
function connectFeed(url, onData) {
  let ws = null;
  let pingTimer = null;
  let retryTimer = null;
  let closed = false;

  const open = () => {
    ws = new WebSocket(url);

    ws.onopen = () => {
      console.log(`WebSocket connected: ${url}`);
      pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send("ping");
      }, PING_MS);
    };

    ws.onmessage = (event) => {
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return; // non-JSON frames (e.g. pong)
      }
      if (!data || typeof data !== "object") return; // "Error: …" strings
      try {
        onData(data);
      } catch (err) {
        console.error(`Error handling message from ${url}:`, err);
      }
    };

    ws.onerror = (err) => console.error(`WebSocket error: ${url}`, err);

    ws.onclose = () => {
      clearInterval(pingTimer);
      if (closed) return;
      console.log(`WebSocket closed, reconnecting: ${url}`);
      retryTimer = setTimeout(open, RECONNECT_MS);
    };
  };

  open();

  return {
    close() {
      closed = true;
      clearTimeout(retryTimer);
      clearInterval(pingTimer);
      ws?.close();
    }
  };
}
