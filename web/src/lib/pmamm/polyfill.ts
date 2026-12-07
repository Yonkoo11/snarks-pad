// pm-AMM's SDK (via Anchor) needs a global Buffer in the browser. This file is imported first by load.ts so it runs before the SDK is evaluated.
import { Buffer } from 'buffer'
;(globalThis as { Buffer?: typeof Buffer }).Buffer ??= Buffer
