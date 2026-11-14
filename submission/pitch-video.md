# Pitch video (Colosseum, separate from the demo)

The form: "introduce yourselves, tell us what you're building, and tell us why you're the people to build it. Nothing fancy required. We're interested in how you think and communicate. YouTube, Loom, or Vimeo. Up to 2 minutes."

Decisions behind this script: research/PITCH-AND-DEMO-LESSONS-2026-10-10.md (a Colosseum winner's article, the judges' AMA notes, a two-time winner's playbook, Colosseum's own blog).

## Do you need to show your face?
The rule does not require it. The advice from people who have won says yes: record it yourself, show your face, let the judges see who is behind the product. Colosseum scores "founder communication", and the pitch is the one place they meet you. So: you on camera for the two minutes, or a Loom with your face in the corner over the product. Not a voice-over on slides.

## How to record
- Loom (Colosseum says it prefers Loom over YouTube), camera on, screen showing snarks.fun or the test site behind you. Keep a YouTube unlisted copy as the backup link.
- One take is fine. Under two minutes. The owner reads at about 132 words a minute (measured on the demo voice, 2026-10-12), so the 240-word v3 script runs about 1:49 at that pace with breaths, and 1:55 if you slow down for the numbers.
- Before recording, read it once to someone who has never heard of the pad. If they cannot say back what it does, cut words until they can.
- Say it in your own words. Change any line that does not sound like you. No sales words, no buzzwords.
- The lines in square brackets are yours to fill or cut. Say only what you want public about yourself.

## Script v3 (2026-10-12; traction first, then problem, solution, how big, why you)

Order changed from v2 after the owner read a Colosseum thread on deck construction: open with the most impressive true thing for instant credibility. Still no deck; the live site is the backdrop.

Hi, I'm [first name]. I'm a medical intern who builds with AI tools. This is SNARKS pad. It's live on mainnet, it has paid two rounds, and yesterday forty-seven holder wallets got paid in ZEC, most of them not ours.

The problem. Since August, memecoins on Solana have paid ZEC to eighty-six thousand wallets. Almost none of it reached Zcash. It sits on Solana, in public, because moving it means a swap and a fee every payday, and nobody does that for small amounts.

SNARKS pad is a launchpad where every coin trades against ZEC and part of every trading fee pays the people holding the coin. Opt in once with your Zcash address and your share lands in your shielded wallet. The pad swaps once for everyone and sends one shielded transaction. The public sees the batch, not who got what.

Where it stands. The first round, October seventh, sent a shielded batch to the first opted-in wallets. Six coins launched, four by other people, one graduated. The code is public.

How big. Every launchpad fee today goes to the platform and the creator. If paying it to holders in shielded ZEC works for one coin, it works for any coin that wants to pay holders privately.

Why me. I'm not a traditional engineer. I shipped a real payout on mainnet before asking anyone to trust it, and I wrote down exactly what the pad hides and what it doesn't. Thanks.

## Check before you say it (re-checked 2026-10-12 10:50 UTC)
- "eighty-six thousand wallets": company/THESIS.md block 1 (Ben, Dune, 2026-09-24). Holds.
- "yesterday forty-seven holder wallets": say "yesterday" only if you record on Oct 13; on Oct 12 say "this morning". Two rounds: live /api/epochs lists 2026-10-07 and 2026-10-12, both status ok.
- "forty-seven holder wallets": ai/progress.md 2026-10-12 08:52 UTC (47 wallets, 6 batches, 3,073,969 zats as Solana ZEC). Shielded share that round was under the minimum and carried; do not say the Oct 12 round was shielded.
- "Six coins launched, four by other people, one has graduated": live /api/stats coins 6, graduated 1; the "four by other wallets" line is from submission/meteora-dbc.md (2026-10-11). Re-check /api/stats on the day.
- Opt-ins: live /api/stats says 6. Not in the script; say it only if asked.
- No test count in the script: the 1,450 figure is a 2026-10-07 run and a test-gate ruling is pending in another session. If asked, say "the test runs are in the README".
- Word count: 240 (counted 2026-10-12). At the demo pace that is 1:49; stop and re-record if a rehearsal runs past 1:58.
- "medical intern" and "[first name]" are yours to keep or cut.

## First time on camera: the run sheet (2026-10-12)

What you are making: a two-minute Loom, your face in a bubble over the live site. No editing, no slides. The link is what you file (Colosseum presentation video; the same link goes in the Meteora sidetrack's "Loom/video presentation" box).

1. Install (10 min). loom.com, sign in with Google, download the Mac app (the Chrome extension also works). Open it: choose "Screen + Cam", full screen, your MacBook camera and MacBook microphone. Camera bubble: bottom left, small. Record a 10 second test, play it back with the volume up. If you hear a fan or an echo, move rooms.
2. Stage the screen (5 min). Chrome, one window, one tab: https://snarks.fun on Explore, light theme, 1440 wide. Close Slack, mail, notifications (Focus: Do Not Disturb). Bookmark bar hidden. Second tab ready: snarks.fun Payouts page.
3. Stage you (5 min). Window light in front of your face, never behind. Camera at eye level: stack books under the laptop. Plain wall behind you. Same shirt as any photo on the site is not needed; just not white or busy stripes.
4. Rehearse (15 min). Read the script out loud three times with a timer. Then put it away and say it from the five beats: problem, pad, where it stands, how big, why me. Under 2:00 every time. Change any line that does not sound like you; keep the numbers.
5. Record (10 min). Look at the camera lens, not at your bubble, for the first line and the "why me". Scroll Explore slowly while you describe the pad. Switch to the Payouts tab when you say "two rounds have paid". If you stumble: stop, breathe, say the sentence again from its first word, keep going. Loom lets you trim that out. Three takes maximum; pick the one where you sound like yourself, not the one with the fewest slips.
6. Finish (10 min). In Loom: trim the start and end, title "SNARKS pad, Crypto World's Fair pitch", sharing "Anyone with the link". Open the link in a private window to check it plays. Download the MP4 and upload it to YouTube as Unlisted (backup link). Paste both links into submission/colosseum.md and submission/meteora-dbc.md.
7. Send me the Loom link. I check length, loudness, and that every number said matches the live site that minute.

## Pitch deck (2026-10-12)

Ten slides, built in the pad's own look (paper, ink, pink; Gaegu and Atkinson Hyperlegible), ordered traction first: cover, what already happened, the ZEC memecoin wave, what is broken, the product, one swap one shielded transaction, what it hides and what it does not, how big, what happens next, why me. Speaker notes under each slide are the script v3 lines. Every number is from /api/stats, the README, or the Dune dashboard; the fee split on slide 5 is the README's 0.20 / 0.10 / 0.70.

Use: share the link from the deck's Share menu (it is private until then), or download it as PDF or PPTX for the Meteora "pitch deck" field. For the Loom, put the deck full screen behind you and step through it as you read.

## Script v4, matched to the deck (2026-10-12, about 238 words, about 1:48 at 132 words a minute)

Slide 1 (cover). Hi, I'm [first name], a medical intern who builds with AI tools. This is SNARKS pad. It's live on mainnet, it has paid two rounds, and this morning forty-seven holder wallets got paid in ZEC, most of them not ours.

Slides 3 and 4 (wave, problem). Since August, memecoins on Solana have paid ZEC to eighty-six thousand wallets. Almost none of it reached Zcash. It sits on Solana, in public, because moving it means a swap and a fee every payday, and nobody does that for small amounts.

Slides 5 and 6 (pad, how). SNARKS pad is a launchpad where every coin trades against ZEC and part of every trading fee pays the people holding the coin. Opt in once with your Zcash address and your share lands in your shielded wallet. The pad swaps once for everyone and sends one shielded transaction, so the public sees the batch, not who got what.

Slide 7 (guardrails). I wrote down what it hides and what it doesn't. The pad still knows which address is whose. The chain doesn't.

Slide 8 (big). Six coins have launched, four by other people, one has graduated. The code is public. If paying holders in shielded ZEC works for one coin, it works for any coin that wants to pay holders privately.

Slide 9 (next). The next round is October fourteenth, and it runs whether or not we win anything.

Slide 10 (why me). I'm not a traditional engineer. I shipped a real payout on mainnet before asking anyone to trust it. Thanks.

Skip slide 2 (traction); slide 1 already says it. Record on Oct 12: "this morning". On Oct 13: "yesterday".
