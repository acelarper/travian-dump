import { DurableObject } from 'cloudflare:workers';

export { default } from './worker.mjs';

// Only the Worker can publish. Viewers receive a revision number, never a booking request.
export class BoardUpdates extends DurableObject {
  async fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    // Catch a booking made between the browser's initial GET and subscription.
    const latest = await this.env.DB.prepare('SELECT MAX(id) AS revision FROM reservations').first('revision');
    server.send(String(latest ?? 0));
    return new Response(null, { status: 101, webSocket: client });
  }

  publish(revision) {
    for (const socket of this.ctx.getWebSockets()) {
      try { socket.send(String(revision)); } catch { /* A viewer disconnected during delivery. */ }
    }
  }

  webSocketMessage(socket) { socket.close(1008, 'Read-only channel'); }
  webSocketClose(socket) { socket.close(); }
}
