// The one switch for the third-party pool provider (GeckoTerminal). On mainnet it is on unless the build sets VITE_CHART_SOURCE=recorded,
// which keeps every visitor's browser off the provider and shows the pad's own recorded trades, labelled as such. pool.ts and candleSource.ts
// refuse every provider read while it is off, so a caller that forgets to ask cannot leak one.
import type { PadMode } from './types'

export const providerOff = (): boolean => import.meta.env.VITE_CHART_SOURCE === 'recorded'
export const poolProviderOn = (mode: PadMode | null): boolean => mode === 'mainnet' && !providerOff()
