import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import vue from '@vitejs/plugin-vue'
import { defineConfig, type Plugin } from 'vite'
import tailwindcss from '@tailwindcss/vite'

function snrSnapshotFileApi(): Plugin {
  let snapshotPath = ''

  return {
    name: 'snr-snapshot-file-api',
    configResolved(config) {
      snapshotPath = path.resolve(
        config.root,
        process.env.SNR_SNAPSHOT_PATH ?? path.join('..', 'bingx_smc_bot', 'snr_snapshot.json'),
      )
    },
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const pathname = new URL(request.url ?? '/', 'http://localhost').pathname
        if (pathname !== '/api/snr-snapshot') {
          next()
          return
        }

        response.setHeader('Content-Type', 'application/json; charset=utf-8')
        response.setHeader('Cache-Control', 'no-store')
        if (request.method !== 'GET') {
          response.statusCode = 405
          response.setHeader('Allow', 'GET')
          response.end(JSON.stringify({ error: 'Method not allowed' }))
          return
        }

        try {
          const contents = await readFile(snapshotPath, 'utf8')
          response.statusCode = 200
          response.end(contents)
        } catch (error) {
          if (isMissingFile(error)) {
            response.statusCode = 404
            response.end(JSON.stringify({ error: 'snr_snapshot.json not found' }))
            return
          }
          console.error('Unable to read snr_snapshot.json', error)
          response.statusCode = 500
          response.end(JSON.stringify({ error: 'Unable to read snr_snapshot.json' }))
        }
      })
    },
  }
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'ENOENT'
  )
}

function watchlistFileApi(): Plugin {
  let watchlistPath = ''

  return {
    name: 'watchlist-file-api',
    configResolved(config) {
      watchlistPath = path.join(config.root, 'watchlist.json')
    },
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const pathname = new URL(request.url ?? '/', 'http://localhost').pathname
        if (pathname !== '/api/watchlist') {
          next()
          return
        }

        response.setHeader('Content-Type', 'application/json; charset=utf-8')
        response.setHeader('Cache-Control', 'no-store')
        if (request.method === 'GET') {
          try {
            const contents = await readFile(watchlistPath, 'utf8')
            response.statusCode = 200
            response.end(contents)
          } catch (error) {
            if (isMissingFile(error)) {
              response.statusCode = 404
              response.end(JSON.stringify({ error: 'watchlist.json not found' }))
              return
            }
            console.error('Unable to read watchlist.json', error)
            response.statusCode = 500
            response.end(JSON.stringify({ error: 'Unable to read watchlist.json' }))
          }
          return
        }

        if (request.method !== 'POST') {
          response.statusCode = 405
          response.setHeader('Allow', 'GET, POST')
          response.end(JSON.stringify({ error: 'Method not allowed' }))
          return
        }

        try {
          const chunks: Buffer[] = []
          for await (const chunk of request) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
          }
          const payload: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          if (
            !Array.isArray(payload) ||
            !payload.every((symbol) => typeof symbol === 'string' && symbol.trim().length > 0)
          ) {
            response.statusCode = 400
            response.end(JSON.stringify({ error: 'Expected an array of non-empty symbol strings' }))
            return
          }

          await writeFile(watchlistPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
          response.statusCode = 200
          response.end(JSON.stringify({ ok: true }))
        } catch (error) {
          if (error instanceof SyntaxError) {
            response.statusCode = 400
            response.end(JSON.stringify({ error: 'Invalid JSON payload' }))
            return
          }
          console.error('Unable to write watchlist.json', error)
          response.statusCode = 500
          response.end(JSON.stringify({ error: 'Unable to write watchlist.json' }))
        }
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [watchlistFileApi(), snrSnapshotFileApi(), vue(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
    proxy: {
      '/bingx': {
        target: 'https://open-api.bingx.com',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/bingx/, ''),
      },
    },
  },
})
