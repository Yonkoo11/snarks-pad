# Record your voice: updates-video

I recorded the screen. You record the words. Read the blocks below in one take, at a normal speaking pace.
The guide voice reads 164 words in 62s (158 words a minute); you do not need to match it exactly, because the video re-times itself to your voice.

## How

1. Quiet room, phone or laptop mic about a hand's width from your mouth.
2. QuickTime Player, File, New Audio Recording (or Voice Memos on your phone). One take; if you trip, pause, and say the sentence again. I cut the slip.
3. Keep pauses under 4 seconds. Say the product name the way you want it heard.
4. Save it as `updates-video/video/my-voice.m4a` and tell me "voice is in". I check every word and rebuild the video.

## What to say

| # | Time | On screen | Say | Seconds |
|---|---|---|---|---|
| 1 | 0:00.0 | the product: market (Explore) | This is snarks pad, live on mainnet. Explore is a trader's table now. Twenty four hour change, volume, and a live trades tape underneath. Sort by volume with one click. | 14 |
| 2 | 0:13.6 | the product: coin (Coin page) | Open a coin. The price and the day's change sit at the top, and the buy box is right beside them. Pick an amount, and the quote appears. On | 9 |
| 3 | 0:22.7 | the product in a window: phone | a phone, the buy button is on the first screen. No scrolling to find it. | 5 |
| 4 | 0:27.5 | the product: wallet | Switch wallets in the middle of a signature, and the page now drops the result instead of crediting the wrong account. The point of the pad has not changed. Holders are paid in zee ee see. Solana zee ee see by default. | 14 |
| 5 | 0:41.9 | the product: shielded (Opt in to shielded) | Add your zee cash address and it arrives as native zee ee see in your own shielded wallet. | 6 |
| 6 | 0:47.7 | the product: treasury (Mainnet payouts) | Eight payout rounds so far, three hundred and one payments to wallets. The amounts are small. The | 6 |
| 7 | 0:53.8 | the product: zcash-proof | latest shielded batch is one zee cash transaction, to two addresses. Here it is on the explorer. It is shielded, so the amounts stay hidden. | 10 |

## Swapping it in (I run these)

```bash
cd video/engine && cp -n public/vo.wav public/vo-kore.wav
ffmpeg -y -i ../my-voice.m4a -ac 1 -ar 24000 public/vo.wav
python3 ~/.claude/skills/demo-video/engine/tools/vo.py --script ../vo-script.txt --out public/vo.wav --check-only > vo-report.txt
./build.sh demo ../out/demo.mp4 ../SCRIPT.md
```
