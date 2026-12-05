import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const out = new URL('./dist/', import.meta.url)
const buyer = readFileSync(
  new URL('./vane-buyer/SKILL.md', import.meta.url),
  'utf8',
)
const seller = readFileSync(
  new URL('./vane-seller/SKILL.md', import.meta.url),
  'utf8',
)

mkdirSync(out, { recursive: true })
writeFileSync(
  new URL('index.js', out),
  `export const vaneBuyer = ${JSON.stringify(buyer)};\nexport const vaneSeller = ${JSON.stringify(seller)};\n`,
)
