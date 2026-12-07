// "ZEC at or above $K" prediction market on pm-AMM (Solana devnet), resolved from Phoenix's oracle price.
//   node ops/zec-market.cjs create <strike> <minutes>   make the market from the builder wallet
//   node ops/zec-market.cjs resolve <marketPda>          after it ends: read Phoenix's ZEC oracle price, resolve YES if >= strike
// Env: WALLET (path to a devnet keypair json, default ./devnet-wallet.json), RPC_URL (default public devnet).
// Devnet only: the program id also runs on mainnet with real USDC, so the mint and RPC are pinned below.
// Deps (install beside this file or set NODE_PATH): @pm-amm/sdk @solana/web3.js @anchor-lang/core
const fs = require('fs')
const { Connection, Keypair, PublicKey } = require('@solana/web3.js')
const { AnchorProvider, Wallet } = require('@anchor-lang/core')
const { PmAmmClient } = require('@pm-amm/sdk')

const RPC = process.env.RPC_URL || 'https://api.devnet.solana.com'
if (/mainnet/i.test(RPC)) throw new Error('refusing a mainnet RPC')
const PROGRAM_ID = new PublicKey('GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y')
const MUSDC = new PublicKey('3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ')
const PHOENIX = 'https://perp-api.phoenix.trade'

const getJson = async (path) => { const r = await fetch(PHOENIX + path); if (!r.ok) throw new Error(`Phoenix ${r.status} ${path}`); return r.json() }
const oracle = async () => { const n = Number((await getJson('/v1/market/ZEC/stats/latest')).oracle_price); if (!(n > 0)) throw new Error('bad oracle price'); return n }

// P(price at expiry >= strike) under a lognormal walk with zero drift and the last week's hourly volatility.
// A starting price for the pool, not a forecast; traders move it from there.
function startingBps(spot, strike, hours, closes) {
  const r = []
  for (let i = 1; i < closes.length; i++) r.push(Math.log(closes[i] / closes[i - 1]))
  const mean = r.reduce((a, b) => a + b, 0) / r.length
  const sd = Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1))
  const z = (Math.log(strike / spot) + 0.5 * sd * sd * hours) / (sd * Math.sqrt(hours))
  const erf = (x) => { const t = 1 / (1 + 0.3275911 * Math.abs(x)); const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return x >= 0 ? y : -y }
  const p = 0.5 * (1 - erf(z / Math.SQRT2))
  return Math.min(9900, Math.max(100, Math.round(p * 1e4)))
}

function client() {
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.WALLET || './devnet-wallet.json', 'utf8'))))
  const provider = new AnchorProvider(new Connection(RPC, 'confirmed'), new Wallet(kp), { commitment: 'confirmed' })
  return PmAmmClient.fromProvider(provider, PROGRAM_ID, MUSDC)
}

async function create(strike, minutes) {
  if (!(strike > 0) || !(minutes >= 5)) throw new Error('usage: create <strike> <minutes >= 5>')
  const [spot, candles] = await Promise.all([oracle(), getJson('/candles?symbol=ZEC&timeframe=1h&limit=168')])
  const closes = candles.map((c) => Number(c.close)).filter((x) => x > 0)
  const bps = startingBps(spot, strike, minutes / 60, closes)
  const end = new Date(Date.now() + minutes * 60_000)
  const name = minutes >= 1440 ? `ZEC at or above $${strike} by ${end.toISOString().slice(0, 16).replace('T', ' ')} UTC` : `ZEC at or above $${strike} in ${minutes} min`
  const { marketId, marketPda } = await client().send.createMarket({ name, durationSecs: minutes * 60, initialPriceBps: bps, depositUsdc: 50 })
  console.log(JSON.stringify({ name, spot, strike, startingYesBps: bps, marketId: String(marketId), marketPda: String(marketPda), endsAt: end.toISOString() }))
}

async function resolve(pda) {
  const c = client()
  const m = await c.fetchMarket(new PublicKey(pda))
  if (!m) throw new Error('no such market')
  const end = m.endTs.toNumber()
  if (Date.now() / 1000 < end) throw new Error(`not over yet: ends ${new Date(end * 1000).toISOString()}`)
  const strike = Number(/\$([\d.]+)/.exec(Buffer.from(m.name).toString().replace(/\0+$/, ''))?.[1])
  if (!(strike > 0)) throw new Error('cannot read the strike from the market name')
  const price = await oracle()
  const side = price >= strike ? 'yes' : 'no'
  await c.send.resolveMarket(new PublicKey(pda), side)
  console.log(JSON.stringify({ marketPda: pda, strike, phoenixOraclePrice: price, resolved: side, at: new Date().toISOString() }))
}

const [cmd, a, b] = process.argv.slice(2)
;(cmd === 'create' ? create(Number(a), Number(b)) : cmd === 'resolve' ? resolve(a) : Promise.reject(new Error('create <strike> <minutes> | resolve <marketPda>')))
  .catch((e) => { console.error(String(e.message || e)); process.exit(1) })
