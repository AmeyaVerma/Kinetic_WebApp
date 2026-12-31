// Writes the still pictures of the liquid (src/lib/flow.ts at FLOW_REST) into index.html, one per company, so the reload into a company keeps the
// picture that was on screen. Run it again after changing the colours or the drawing:  node scripts/flow-still.mjs   (needs Playwright's Chromium)
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { createHash } from 'node:crypto'; import { createRequire } from 'node:module'
import { build } from 'vite'
export const flowStamp = (src) => createHash('md5').update(src.match(/export const FLOW_INKS[\s\S]*?\n}/)[0] + src.match(/export const FLOW_REST = \d+/)[0] + src.match(/const FRAG = `[\s\S]*?`/)[0]).digest('hex').slice(0, 12)
if (process.argv[1]?.endsWith('flow-still.mjs')) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-'))
  await build({ configFile: false, publicDir: false, logLevel: 'error', build: { lib: { entry: 'src/lib/flow.ts', formats: ['iife'], name: 'F', fileName: () => 'flow.js' }, outDir: out } })
  let pw; try { pw = createRequire(import.meta.url)('playwright') } catch { pw = createRequire(process.execPath.replace(/bin\/node$/, 'lib/node_modules/'))('playwright') }
  const b = await pw.chromium.launch(), p = await b.newPage({ viewport: { width: 1600, height: 1000 } }), vars = []
  await p.setContent('<style>.sd-flow{position:fixed;inset:0;width:100%;height:100%}</style>'); await p.addScriptTag({ content: fs.readFileSync(`${out}/flow.js`, 'utf8') })
  for (const k of ['rks', 'kinetic', 'fedrex']) {
    const url = await p.evaluate((ink) => { const F = window.F; if (!F.flowStand(ink)) throw new Error('no WebGL2'); const s = document.querySelector('canvas.sd-flow'), c = document.createElement('canvas'); c.width = 480; c.height = 300; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(s, 0, 0, 480, 300); F.flowEnd(); return c.toDataURL('image/webp', 0.8) }, k)
    vars.push(`        --still-${k}: url("${url}") 0 0 / 100% 100% no-repeat fixed;`)
  }
  await b.close()
  const html = fs.readFileSync('index.html', 'utf8'), stamp = flowStamp(fs.readFileSync('src/lib/flow.ts', 'utf8'))
  fs.writeFileSync('index.html', html.replace(/(flow-still:start[^\n]*\n)[\s\S]*?( *\/\* flow-still:end)/, (_, a, z) => `${a}      :root { /* ${stamp} */\n${vars.join('\n')}\n      }\n${z}`))
  console.log('stills written', stamp, vars.map((v) => v.length))
}
