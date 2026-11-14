# ui-revamp audit: SNARKS pad web (2026-09-28)

Automated: `node ~/.claude/skills/ui-revamp/scripts/audit.js web/src` scans .css/.ts only, so it saw app.css and missed every Svelte <style> block. Re-run on the extracted style blocks (15 files): clamp 3, box-shadow 14, inset 5, focus-visible 1 (global), hover-with-depth 5. One violation: CF-2 "only 1 surface background level". False positive: the check counts hex background literals; this build uses three surface tokens (--paper, --paper-2, --paper-3) plus pixel-offset shadows (drop-shadow on .slice panels, because clip-path clips box-shadow).

Top issues found by hand (severity 0-4):
1. (3) --ink-3 on paper was 4.15:1, below AA for 12px caps labels. Fixed: #6f6457 (5.04:1).
2. (3) Zcash address textarea at 14px, iOS zooms on focus. Fixed: 16px.
3. (2) Wallet popover claimed role=menu without arrow-key support. Fixed: roles removed, plain buttons.
4. (2) Step numbers in Gaegu read "1" as "I". Fixed: mono numerals.
5. (2) Opt-in step 2 heading rendered at 14px (field label rule overrode .h3). Fixed.
6. (2) Treasury bar showed 128% as a full bar, saying nothing. Fixed: dark part = owed out of treasury, with a caption.
7. (2) Home phone: Trade button below the fold. Fixed: headline + drawing side by side, compact banner/nav; Trade button at ~790px of 844.
8. (1) Coin list had no empty state. Fixed.
9. (1) Dark panels hard to separate from the page. Fixed: inset top highlight on dark panels.

Visual inventory: radius tokens 6/12/18/999 plus the 28px slice cut (16px on phone); spacing ladder 4..96; fonts Gaegu 700 (display only), Atkinson Hyperlegible 400/700, JetBrains Mono 400/500 (numbers, addresses); one accent (pink).
