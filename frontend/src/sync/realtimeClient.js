import { getWsUrl } from '../api/client.js';

/**
 * Persistent WebSocket client with automatic exponential-backoff reconnect,
 * heartbeat ping/pong, request/ack correlation, and browser online/offline tracking.
 */
export class RealtimeClient {
  constructor({ token, onStatusChange, onMessage }) {
    this.token = token;
    this.onStatusChange = onStatusChange;
    this.onMessage = onMessage;
    this.ws = null;
    this.closedIntentionally = false;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    this.pendingRequests = new Map();
    this.status = navigator.onLine ? 'reconnecting' : 'offline';

    this.handleOnline = () => {
      if (!this.closedIntentionally) {
        this.reconnectAttempts = 0;
        this.connect();
      }
    };

    this.handleOffline = () => {
      this.setStatus('offline');
      if (this.ws) {
        this.ws.close();
      }
    };

    window.addEventListener('online', this.handleOnline);
    window.addEventListener('offline', this.handleOffline);
  }

  setStatus(nextStatus) {
    if (this.status !== nextStatus) {
      this.status = nextStatus;
      this.onStatusChange?.(nextStatus);
    }
  }

  connect() {
    if (this.closedIntentionally || !this.token) return;
    if (!navigator.onLine) {
      this.setStatus('offline');
      return;
    }
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.setStatus('reconnecting');
    clearTimeout(this.reconnectTimer);

    const ws = new WebSocket(getWsUrl(this.token));
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.reconnectAttempts = 0;
      this.setStatus('online');
      this.startHeartbeat();
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'pong') return;

        if (msg.type === 'mutation.ack' && msg.requestId && this.pendingRequests.has(msg.requestId)) {
          const { resolve, timer } = this.pendingRequests.get(msg.requestId);
          clearTimeout(timer);
          this.pendingRequests.delete(msg.requestId);
          resolve(msg);
        }

        this.onMessage?.(msg);
      } catch (err) {
        console.error('[WS] Failed to parse message', err);
      }
    };

    ws.onclose = () => {
      this.stopHeartbeat();
      // Reject pending mutation acks so callers can fallback/queue offline
      for (const [reqId, pending] of this.pendingRequests.entries()) {
        clearTimeout(pending.timer);
        pending.reject(new Error('WebSocket disconnected'));
        this.pendingRequests.delete(reqId);
      }

      if (this.closedIntentionally) return;
      if (!navigator.onLine) {
        this.setStatus('offline');
        return;
      }
      this.setStatus('reconnecting');
      const delay = Math.min(1000 * 2 ** this.reconnectAttempts, 12000);
      this.reconnectAttempts += 1;
      this.reconnectTimer = setTimeout(() => this.connect(), delay);
    };

    ws.onerror = () => {
      // onclose handles reconnect
    };
  }

  startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'ping' }));
      }
    }, 20000);
  }

  stopHeartbeat() {
    clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  isOpen() {
    return this.ws?.readyState === WebSocket.OPEN && navigator.onLine;
  }

  send(payload) {
    if (!this.isOpen()) return false;
    this.ws.send(JSON.stringify(payload));
    return true;
  }

  sendMutation({ boardId, clientMutationId, mutationType, payload, timeoutMs = 8000 }) {
    return new Promise((resolve, reject) => {
      if (!this.isOpen()) {
        reject(new Error('Offline'));
        return;
      }

      const requestId = `req-${crypto.randomUUID()}`;
      const timer = setTimeout(() => {
        this.pendingRequests.delete(requestId);
        reject(new Error('Mutation acknowledgment timed out'));
      }, timeoutMs);

      this.pendingRequests.set(requestId, { resolve, reject, timer });

      this.ws.send(
        JSON.stringify({
          type: 'board.mutate',
          requestId,
          boardId,
          clientMutationId,
          mutationType,
          payload,
        })
      );
    });
  }

  disconnect() {
    this.closedIntentionally = true;
    clearTimeout(this.reconnectTimer);
    this.stopHeartbeat();
    window.removeEventListener('online', this.handleOnline);
    window.removeEventListener('offline', this.handleOffline);
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}
