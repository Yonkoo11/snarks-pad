## UI Revamp Progress (SNARKS pad web, 2026-09-28)

### Phase 1: Audit
- [x] Run automated audit script (plus a re-run over extracted Svelte style blocks)
- [x] Heuristic pass (visibility of status: mode banner, quote states; error prevention: address hint before signing; recognition: exact message shown before signing)
- [x] Visual inventory
- [x] Top issues with severity (design/ui-revamp-audit.md)

### Phase 2: Plan
- [x] Findings summarised in design/ui-revamp-audit.md
- Deviation, named: no user approval gate. The owner put the session in auto mode and is asleep; fixes are small and all inside the chosen direction's brief.

### Phase 3: Implement
- [x] Tokens already from design/build-brief.md
- [x] Hard-rule fixes (contrast, 16px inputs, ARIA roles)
- [x] Animation: functional 160ms cubic-bezier(.4,0,.2,1), one 700ms entrance on the taped drawing, no loops, reduced-motion kills .taped by name
- [x] Accessibility pass (focus-visible global ring, 44px targets, error text with icon, progressbar ARIA)

### Phase 4: Validate
- [x] Audit re-run: only the CF-2 false positive remains
- [x] Blur/squint: primary pink button is the focal point on Home, Coin, Opt-in; banner reads first
- [x] Before/after documented (design/ui-revamp-before-after.md)
