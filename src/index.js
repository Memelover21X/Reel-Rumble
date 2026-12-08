// Worker entry: /ws goes to the room's Durable Object, everything else is the static game.
import { GAME_VERSION } from '../public/shared.js';
export { Lake } from './lake.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/version') {
      return Response.json({ version: GAME_VERSION }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected a WebSocket upgrade', { status: 426 });
      }
      const room = (url.searchParams.get('room') || 'main').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32) || 'main';
      const stub = env.LAKE.get(env.LAKE.idFromName(room));
      return stub.fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
};
