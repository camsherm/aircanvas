import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

// Serve only the four runtime assets from the pinned package. User-supplied model
// weights never pass through the server or become part of a static deployment.
const runtime = new Map();
for (const suffix of ['internal', 'nosimd_internal']) {
  for (const extension of ['js', 'wasm']) {
    const file = 'wasm/vision_wasm_' + suffix + '.' + extension;
    runtime.set('/' + file, new URL('./node_modules/@mediapipe/tasks-vision/' + file, import.meta.url));
  }
}
const visionRuntime = {
  name: 'vision-runtime',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const file = runtime.get(req.url);
      if (!file) return next();
      res.setHeader('Content-Type', req.url.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
      res.end(readFileSync(file));
    });
  },
  generateBundle() {
    for (const [route, file] of runtime) {
      this.emitFile({ type: 'asset', fileName: route.slice(1), source: readFileSync(file) });
    }
    this.emitFile({ type: 'asset', fileName: 'LICENSE.txt', source: readFileSync('LICENSE') });
    this.emitFile({
      type: 'asset',
      fileName: 'THIRD_PARTY_NOTICES.txt',
      source: readFileSync('THIRD_PARTY_NOTICES.txt'),
    });
  },
};

export default defineConfig({
  plugins: [
    visionRuntime,
    {
      name: 'local-responsive-qa',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url === '/__studioqa') {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.end(
              '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>AirCanvas studio integration QA</title></head><body><script type="module" src="/src/qa-studio.js"></script></body></html>',
            );
          }
          if (req.url === '/__handqa') {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.end(
              '<!doctype html><html><head><title>AirCanvas hand inference QA</title></head><body><script type="module" src="/src/qa-hands.js"></script></body></html>',
            );
          }
          if (!req.url.startsWith('/__qa?')) return next();
          const url = new URL(req.url, 'http://localhost');
          const width = Math.max(320, Math.min(1600, Number(url.searchParams.get('width')) || 390));
          const height = Math.max(320, Math.min(1200, Number(url.searchParams.get('height')) || 844));
          const scale = Math.min(1, 650 / height, 1200 / width);
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(
            `<!doctype html><html><head><title>AirCanvas · Responsive QA</title></head><body style="margin:0;background:#c8c7c3;display:grid;place-items:start center;padding:20px;box-sizing:border-box;height:100vh;overflow:hidden"><iframe title="AirCanvas responsive preview" src="/?__qa=1" style="width:${width}px;height:${height}px;border:0;border-radius:24px;box-shadow:0 15px 50px #0002;transform:scale(${scale});transform-origin:top center;flex-shrink:0"></iframe></body></html>`,
          );
        });
      },
    },
  ],
  worker: { rollupOptions: { output: { inlineDynamicImports: true } } },
  build: {
    chunkSizeWarningLimit: 800,
    rollupOptions: { output: { manualChunks: { three: ['three'], vision: ['@mediapipe/tasks-vision'] } } },
  },
});
