// Builds src/data/countries-states.json, the bundled list behind the country and state pickers (src/lib/geo.ts).
// Source: the country-state-city npm package (v3, ISO 3166 countries and their subdivisions). It is not a dependency of
// the app: install it in a scratch folder and run  node scripts/gen-countries-states.cjs <scratch>/node_modules/country-state-city
const path = process.argv[2]
if (!path) { console.error('usage: node scripts/gen-countries-states.cjs <path to country-state-city>'); process.exit(1) }
const { Country, State } = require(require('path').resolve(path))
const out = Country.getAllCountries()
  .map((c) => ({ c: c.isoCode, n: c.name, s: [...new Set(State.getStatesOfCountry(c.isoCode).map((s) => s.name.trim()))].sort((a, b) => a.localeCompare(b)) }))
  .sort((a, b) => a.n.localeCompare(b.n))
require('fs').writeFileSync(require('path').join(__dirname, '../src/data/countries-states.json'), JSON.stringify(out))
console.log(out.length, 'countries', out.reduce((t, c) => t + c.s.length, 0), 'states')
