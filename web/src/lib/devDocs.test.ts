import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { ENDPOINTS } from './devDocs'

const dir = new URL('../../../design/measure/dev-api/', import.meta.url)
const fixture = (id: string) => JSON.parse(readFileSync(new URL(`${id.replace('-', '_')}.json`, dir), 'utf8'))
const at = (v: any, path: string) => path ? path.split('.').reduce((a, k) => a?.[k], v) : v

for (const e of ENDPOINTS) {
  test(`${e.id}: documented fields equal the live capture's keys`, () => {
    const live = Object.keys(at(fixture(e.id), e.rows)).sort()
    const doc = e.fields.map((f) => f[0]).sort()
    expect(doc).toEqual(live)
  })
  test(`${e.id}: the example is real JSON using documented fields only`, () => {
    const ex = JSON.parse(e.example)
    const row = at(ex, e.rows)
    const names = new Set(e.fields.map((f) => f[0]))
    for (const k of Object.keys(row)) expect(names.has(k)).toBe(true)
  })
}
