import react from '@vitejs/plugin-react'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defineConfig, type ProxyOptions, type ServerOptions } from 'vite'

function devServer(): ServerOptions {
  const path = join(homedir(), '.config', 'zakatchain', 'railway-proxy.json')
  const lan = process.env.VITE_LAN_PREVIEW === 'true'
  const host = lan ? true : (process.env.VITE_DEV_HOST?.trim() || '127.0.0.1')
  if (!existsSync(path)) {
    const local = { target: 'http://127.0.0.1:5000', changeOrigin: true }
    return { host, proxy: { '/api': local, '/uploads': local } }
  }

  // This credential belongs to the local Node process. Never expose it via VITE_* or define.
  if (host !== '127.0.0.1' || (statSync(path).mode & 0o077)) {
    throw new Error('Railway staging requires loopback and a private proxy configuration')
  }
  let settings: { target?: unknown; token?: unknown }
  try {
    settings = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw new Error('Cannot read staging proxy configuration')
  }
  const { target, token } = settings ?? {}
  if (typeof target !== 'string' || !/^https:\/\/zakatchain-staging(?:-[a-z0-9]+)*\.up\.railway\.app$/.test(target)
    || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
    throw new Error('Invalid staging proxy configuration')
  }
  const proxy: ProxyOptions = {
    target, changeOrigin: true, secure: true, followRedirects: false,
    bypass(req) {
      const { origin, host, 'sec-fetch-site': site } = req.headers
      if (req.socket.remoteAddress !== '127.0.0.1' || host !== '127.0.0.1:5173'
        || (origin && origin !== 'http://127.0.0.1:5173')
        || (site && site !== 'same-origin' && site !== 'none')) return false
      delete req.headers['x-zc-proxy-token']
    },
    configure(server) {
      server.on('proxyReq', outgoing => outgoing.setHeader('x-zc-proxy-token', token))
    },
  }
  return { host, port: 5173, strictPort: true, cors: false, proxy: { '/api': proxy, '/uploads': proxy } }
}

export default defineConfig(({ command }) => ({
  plugins: [react()],
  server: command === 'serve' ? devServer() : {},
  build: {
    rolldownOptions: {
      output: {
        manualChunks: (id) => {
          if (!id.includes('node_modules')) return undefined
          if (
            id.includes('/react/') ||
            id.includes('/react-dom/') ||
            id.includes('/react-router') ||
            id.includes('/scheduler/') ||
            id.includes('/react-is/') ||
            id.includes('/use-sync-external-store/')
          ) {
            return 'vendor-react'
          }
          if (id.includes('/viem/')) {
            return 'vendor-web3'
          }
          if (id.includes('/@tanstack/')) {
            return 'vendor-query'
          }
          if (id.includes('/lucide-react/')) {
            return 'vendor-icons'
          }
          if (id.includes('/leaflet/') || id.includes('/react-leaflet/')) {
            return 'vendor-map'
          }
          if (id.includes('/axios/')) {
            return 'vendor-http'
          }
          if (id.includes('/qrcode.react/')) {
            return 'vendor-qr'
          }
          return undefined
        },
      },
    },
  },
}))
