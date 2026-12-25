import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { sentryVitePlugin } from '@sentry/vite-plugin'
import { keepOldAssets } from './scripts/keepOldAssets.ts'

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
// F198: open screens keep working after a release: the last day's files come along (scripts/keepOldAssets.ts). Only a live build on Vercel fetches them.
const liveSite = process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : (process.env.KEEP_ASSETS_FROM ?? null)
const oldAssets = (): Plugin => ({
  name: 'app-old-assets',
  apply: 'build',
  async closeBundle() {
    try { const r = await keepOldAssets('dist', liveSite); console.log(`old files kept: ${r.kept} (${r.note})`) } catch (e) { console.warn('old files not kept:', (e as Error).message) }
  },
})

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  define: { __APP_BUILD__: JSON.stringify(command === 'build' ? BUILD_ID : (process.env.PREVIEW_BUILD_ID ?? 'dev')) },
  plugins: [
    react(),
    versionFile(),
    oldAssets(),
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
  build: {
    ...(sentryUpload ? { sourcemap: 'hidden' as const } : {}),
    // Speed (Siddharth, 23 Dec). Library code sits in its own files, whose names only change when a library does, so a release no longer makes every
    // phone download it again. The many small files of a screen are fetched ahead instead (src/lib/warmPages.ts).
    // Do not group our own shared code here: tried 23 Dec, it pulled 600 kB of page code into the start-up download.
    rolldownOptions: { output: { codeSplitting: { groups: [
      { name: 'lib-react', test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler|zustand|use-sync-external-store|cookie|set-cookie-parser)[\\/]/, priority: 40 },
      { name: 'lib-data', test: /node_modules[\\/](@supabase|iceberg-js|tslib)[\\/]/, priority: 39 },
    ] } } },
  },
}))
