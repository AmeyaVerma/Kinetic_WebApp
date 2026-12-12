import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { sentryVitePlugin } from '@sentry/vite-plugin'

// Sentry source maps (docs/SENTRY_SETUP.md): only when all three build settings exist in Vercel. The maps are uploaded
// to Sentry and then deleted from dist, so they are never served. Without these settings the build is unchanged.
const sentryUpload = Boolean(process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_ORG && process.env.SENTRY_PROJECT)

// Siddharth 154: each build gets an id, baked into the code and written to /version.json, so an open tab can tell
// that a new version went live and load it (src/lib/appVersion.tsx).
const BUILD_ID = [(process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 12), Date.now().toString(36)].filter(Boolean).join('-')
const versionFile = (): Plugin => ({
  name: 'app-version-file',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID }) })
  },
})

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  define: { __APP_BUILD__: JSON.stringify(command === 'build' ? BUILD_ID : 'dev') },
  plugins: [
    react(),
    versionFile(),
    ...(sentryUpload
      ? [
          sentryVitePlugin({
            org: process.env.SENTRY_ORG,
            project: process.env.SENTRY_PROJECT,
            authToken: process.env.SENTRY_AUTH_TOKEN,
            telemetry: false,
            release: process.env.VERCEL_GIT_COMMIT_SHA ? { name: process.env.VERCEL_GIT_COMMIT_SHA } : undefined,
            sourcemaps: { filesToDeleteAfterUpload: ['./dist/**/*.map'] },
          }),
        ]
      : []),
  ],
  build: sentryUpload ? { sourcemap: 'hidden' } : undefined,
}))
