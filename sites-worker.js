export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Serve static asset if it exists
    const assetResponse = await env.ASSETS.fetch(request);
    if (assetResponse.status !== 404) return assetResponse;

    // SPA fallback: any unknown route renders the app shell
    if (request.method === 'GET' || request.method === 'HEAD') {
      const indexUrl = new URL('/index.html', url.origin);
      return env.ASSETS.fetch(new Request(indexUrl.toString(), request));
    }

    return assetResponse;
  },
};
