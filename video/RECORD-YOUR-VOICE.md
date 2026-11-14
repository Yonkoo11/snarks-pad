# Record your voice: snarks-launchpad

I recorded the screen. You record the words. Read the blocks below in one take, at a normal speaking pace.
The guide voice reads 404 words in 162s (150 words a minute); you do not need to match it exactly, because the video re-times itself to your voice.

## How

1. Quiet room, phone or laptop mic about a hand's width from your mouth.
2. QuickTime Player, File, New Audio Recording (or Voice Memos on your phone). One take; if you trip, pause, and say the sentence again. I cut the slip.
3. Keep pauses under 4 seconds. Say the product name the way you want it heard.
4. Save it as `snarks-launchpad/video/my-voice.m4a` and tell me "voice is in". I check every word and rebuild the video.

## What to say

| # | Time | On screen | Say | Seconds |
|---|---|---|---|---|
| 1 | 0:00.0 | the product: market | This is snarks pad, a launchpad on Solana. Every coin launched here pays its holders in zeck, shielded if you opt in. I'll launch one on Meteora, buy some, and show a real payout on mainnet. | 15 |
| 2 | 0:19.3 | the product: connect (Step 1 · Connect a wallet) | First, a wallet. The test site gives me one in this tab, so nothing here is real money. | 7 |
| 3 | 0:25.9 | the product: launch (Step 2 · Launch a coin) | Launching is a form and one signature. I give it a name, a ticker and a picture. The fee is one percent on the curve, paid in zeck, and it's fixed at launch. I add a first buy and sign. A few seconds later plane is live. Holders earn from the next payout, and the coin page opens. | 23 |
| 4 | 0:46.8 | the product: buy | Now I buy half a zeck worth of plane on the Meteora bonding curve. One signature. That gets me seventy million plane, about a fifth of the way to graduation. | 12 |
| 5 | 0:57.8 | the product: fixed | Token info lists what's fixed on chain, each with a Verify link. In the launch window the fee starts at ninety-nine percent and falls over five seconds, so bots can't buy up the launch. Graduation is at six point six seven zeck. After that it's Meteora's pool, with the liquidity locked for good. | 21 |
| 6 | 1:19.2 | the product: shielded (Step 4 · Opt in to shielded delivery) | Rewards arrive as Solana zeck by default. If I want native zeck in my own shielded wallet, I paste my Zcash address and sign a message. There's no transaction and no fee. Shielded delivery is on. | 14 |
| 7 | 1:34.4 | the product: solana-proof | Here is some proof outside the app. On Solana's explorer, plane is a Token twenty twenty-two mint, and the Meteora Dynamic Bonding Curve swaps are right there in its history. | 12 |
| 8 | 1:44.8 | the product: close (Mainnet · Payouts, round 1) | Over to mainnet. This is the live Payouts page. Round one ran on October seventh on our own test coin, with the payout minimums lowered. It claimed the fees, which are already zeck, swapped the shielded share to native zeck, and paid two of our opted-in wallets in one shielded Zcash transaction. | 20 |
| 9 | 2:03.6 | the product: zcash-proof | Here's that transaction on the Zcash explorer. It's shielded, so there are no public inputs or outputs. This explorer doesn't decode version six transactions yet, so it lists no actions. It does show the block, the size and the fee: fifteen thousand zats, which is our rate for a two-output batch. | 20 |
| 10 | 2:24.1 | the product: hidden | The app spells out what stays public: your Solana wallet, its balance, and that the pad paid a batch this week, and how much. And what stays hidden: which Zcash address you're paid to, and where that zeck goes next. | 16 |
| 11 | 2:40.4 | the product: close2 | That's snarks pad. Round one is paid on mainnet, and every coin launched here pays its holders the same way. | 8 |

## Swapping it in (I run these)

```bash
cd video/engine && cp -n public/vo.wav public/vo-kore.wav
ffmpeg -y -i ../my-voice.m4a -ac 1 -ar 24000 public/vo.wav
python3 ~/.claude/skills/demo-video/engine/tools/vo.py --script ../vo-script.txt --out public/vo.wav --check-only > vo-report.txt
./build.sh demo ../out/demo.mp4 ../SCRIPT.md
```
