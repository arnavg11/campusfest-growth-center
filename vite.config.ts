import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/** Serves api/chat.js during `npm run dev`, mirroring the Vercel function. */
function devApi(): Plugin {
  return {
    name: 'dev-api',
    configureServer(server) {
      server.middlewares.use('/api/chat', async (req, res) => {
        const chunks: Buffer[] = []
        for await (const c of req) chunks.push(c as Buffer)
        const mod = await server.ssrLoadModule('/api/chat.js')
        const shim: any = {
          status(code: number) { res.statusCode = code; return shim },
          json(obj: unknown) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(obj)) },
        }
        let body: unknown = {}
        try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}') } catch { body = {} }
        await mod.default({ method: req.method, body }, shim)
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  for (const k of ['GEMINI_API_KEY', 'GEMINI_MODEL']) if (env[k] && !process.env[k]) process.env[k] = env[k]
  return { plugins: [react(), devApi()], build: { chunkSizeWarningLimit: 1200 } }
})
