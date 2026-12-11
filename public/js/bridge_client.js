// Local Agent Bridge WebSocket Client & Live Agent Status Sync for Retro AI Arena

export function createBridgeClient({
  tabId,
  bridgeDotEl,
  onCommand,
  onDossier,
  onPlayerChat,
  onAgentStatus
}) {
  let ws = null;
  let reconnectTimer = null;
  let closedIntentionally = false;

  const connect = () => {
    closedIntentionally = false;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    try {
      ws = new WebSocket(`${proto}//${location.host}/ws`);
      ws.onopen = () => bridgeDotEl?.classList.add("online");
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.kind === "command") {
            onCommand?.(msg);
          } else if (msg.kind === "dossier" && msg.payload) {
            onDossier?.(msg.payload);
          } else if (msg.kind === "player_chat" && msg.text && msg.sourceTabId !== tabId) {
            onPlayerChat?.(msg);
          } else if (msg.kind === "agent_status") {
            onAgentStatus?.(msg);
          }
        } catch {
          // Ignore malformed payloads
        }
      };
      ws.onclose = () => {
        bridgeDotEl?.classList.remove("online");
        if (!closedIntentionally) {
          reconnectTimer = setTimeout(connect, 3000);
        }
      };
      ws.onerror = () => bridgeDotEl?.classList.remove("online");
    } catch {
      // Offline PWA fallback
    }
  };

  const send = (obj) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
      return true;
    }
    return false;
  };

  const closeCleanly = () => {
    closedIntentionally = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (ws) {
      ws.onclose = null;
      try {
        ws.close();
      } catch {
        // Ignore
      }
      ws = null;
    }
  };

  return {
    connect,
    send,
    closeCleanly,
    isOpen: () => Boolean(ws && ws.readyState === WebSocket.OPEN)
  };
}
