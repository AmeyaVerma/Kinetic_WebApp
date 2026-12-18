const mem = () => { const m = new Map(); return { getItem: (k) => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) } }
const listeners = {}
globalThis.document = { visibilityState: 'visible', hidden: false, addEventListener: (t, f) => (listeners[t] ??= []).push(f), removeEventListener() {}, documentElement: { dataset: {} } }
globalThis.__fireVis = () => (listeners.visibilitychange ?? []).forEach((f) => f())
globalThis.__reloads = 0
globalThis.window = globalThis
Object.defineProperty(globalThis, 'location', { value: { hostname: 'www.shippingdesk.in', origin: 'https://www.shippingdesk.in', reload: () => { globalThis.__reloads++ }, assign() {} } })
globalThis.localStorage = mem(); globalThis.sessionStorage = mem()
globalThis.addEventListener = () => {}
sessionStorage.setItem('kinetic.pickedCompany', 'T1')
