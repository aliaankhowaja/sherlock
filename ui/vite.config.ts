import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import { defineConfig } from 'vite'

// The API: `sherlock serve` on :3000 by default. Point the dev proxy elsewhere with SHERLOCK_URL=http://127.0.0.1:PORT.
const api = process.env.SHERLOCK_URL ?? 'http://127.0.0.1:3000'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] })
  ],
  server: {
    proxy: {
      '/api': {
        target: api,
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            proxyReq.setHeader('origin', api)
            proxyReq.removeHeader('sec-fetch-site')
          })
        },
      },
    },
  },
})
