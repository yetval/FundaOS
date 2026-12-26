# The 60-second demo

Runway, a customer's bug, an investor's question. The live fix takes too long for a minute, so you do it beforehand and show the reply that comes out of it. For the live version, see "The 3-minute demo" in the README.

## Before you go on

1. Reset the sample repo: `node demo/setup.mjs --reset` (leave out `--reset` the first time).
2. In the app, press **Skip, show me the demo**, or **Demo** at the top right and **Start the sample over**. Check your name in Settings too, since replies are signed with it. If you run the backend yourself instead: stop it, delete `api/fundaos.db`, and start it again with `DEMO_MODE=true` and `DEV_USER_NAME` set to your name. Then open the app.
3. Do the fix: Inbox, Priya's email, **Fix with AI**, choose `~/lumen-app`, **Start anyway** (Sam is assigned to a similar issue), and approve the change. Check it with `npm run export -- brightpath` in that folder. It should write the file instead of timing out. Then press **Is it fixed?** under Priya's email. The app never says so by itself.
4. Don't press Send on anything. Close the fix beside the email with **×**.
5. If you set `ANTHROPIC_API_KEY`, the AI takes longer to write than this script allows. Press **Reply with the fix** on Priya's email and **Draft** on Dana's now, and read both. They're saved, so on stage you only open and send them. Without a key, the replies are sample drafts and appear at once, even with no internet.
6. Close the open email with **Esc**, because the inbox opens where you left it. Then go to Home. **Runway** is at the top right, beside the brief. Stop there.

If you rehearse again, repeat step 2. The app remembers the fix, and that you said it works, as long as you don't reset the sample repo, so you can skip steps 1 and 3.

## The script

| Time | Click | Say |
| --- | --- | --- |
| 0:00 | Nothing yet. Runway shows 15.5 months. | "This is FundaOS, the first app a founder opens in the morning. We have fifteen and a half months of runway, from our bank balance and what we burn." |
| 0:10 | **+** in the Runway card. It drops to 13.7 months. | "If I hire one more person, it's thirteen point seven. No spreadsheet." |
| 0:17 | **Inbox**, then **Priya Raman**. | "Two emails need me today. Priya's export keeps failing, and she has a board meeting Friday." |
| 0:25 | Point at **Fix with AI**. | "This button opens Claude Code right beside her email, in our repo, with her report already loaded. It asks before every change. I ran it earlier, and the fix is ready." |
| 0:36 | **Reply with the fix** (skip this if you did step 5), then **⌘↵**. If the cursor isn't in the reply yet, the first press only puts it there, so press again. Dana's email opens by itself. | "Here's the reply with the fix. I read it, and send." |
| 0:43 | **Draft** (skip this if you did step 5). | "Dana is an investor. She wants revenue, growth and runway. The numbers come straight from Stripe and Mercury." |
| 0:52 | **⌘↵**, twice if the cursor isn't in the reply. The inbox says "No urgent mail." | "Send. Both emails are done, and nothing went out without me." |
| Spare time | **Home**. Priya is still there: **Shipped?**, then **Tell Priya**. | "And it doesn't forget her. She stays here until she's heard that it works." |

Prefer the keyboard? **⌘2** opens the inbox, **↓** opens Priya's email, and **⌘1** goes back to Home. Stay out of the text box, or the arrow keys move the cursor instead.

This is sample data for a made-up company, and demo mode emails no one. Say so if anyone asks.

## If something goes wrong

- **No "Reply with the fix" button:** the fix was never started from this email on this computer. Press **Draft** and carry on.
- **It asks "Is it fixed for Priya?":** you didn't say so in step 3. Press **Yes, write the reply**.
- **"Nothing has changed in ~/lumen-app yet":** the sample repo was reset after the fix. Press **Draft** and carry on.
- **"Reconnecting…" in the top bar:** the backend stopped. The last numbers stay on screen, and Runway still works, so keep talking while someone starts the backend. The app picks up again within a few seconds.
- **"Can't reach your FundaOS server" when you open the app:** start the backend. The app carries on by itself.
- **A label says "Fixed wording, AI didn't answer":** the AI failed or took over 20 seconds, so the app used its standard reply. The numbers are still right. Send it, and say so if anyone asks.
- **You marked an email done by mistake:** press **Z** within 6 seconds. The same goes for a reply, for 8 seconds after Send.
- **You already pressed + before starting:** press **−** until it says 0 hires.
