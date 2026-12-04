# Putting the Culture Diary online

About 30–45 minutes, once. Everything runs on free plans. The only money involved is
a small prepaid top-up for Claude (it reads the ticket emails and screenshots).

You'll create five free accounts. Use the same email for all of them.

| Account | What it's for | Cost |
|---|---|---|
| GitHub | Holds the app's code | Free |
| Vercel | Runs the app, sends the daily reminders | Free (Hobby plan) |
| Neon (inside Vercel) | The database | Free |
| Anthropic Console | Claude reading emails and screenshots | Prepaid, a few pounds lasts a long time on Claude Haiku |
| Postmark | Receives forwarded ticket emails | Free developer plan (check its current limit) |

Your private settings are in `my-private-settings.txt`, next to this guide. Keep that file to yourself.

---

## 1. Put the code on GitHub
1. Sign up at github.com.
2. Create a new **private** repository called `culture-diary` (no README).
3. Tell Claude the repository name. Claude will upload the code for you.

## 2. Create the app on Vercel
1. Sign up at vercel.com with "Continue with GitHub".
2. **Add New… → Project**, pick `culture-diary`, press **Deploy**. (It deploys, but won't work until steps 3–5 are done.)

## 3. Add the database
1. In the Vercel project, open **Storage → Create Database → Neon** (free plan), region London if offered.
2. Connect it to the project. Vercel adds `DATABASE_URL` for you.

## 4. Get a Claude key
1. Sign up at console.anthropic.com (separate from your normal Claude subscription).
2. **Billing**: add credit (the smallest amount offered). Then set a **monthly spend limit** of a couple of pounds, so it can never cost more.
3. **API keys → Create key**. Copy it. You only see it once.

## 5. Add the settings
In Vercel: **Project → Settings → Environment Variables**. Add each line from
`my-private-settings.txt` (name on the left of `=`, value on the right), plus:
- `ANTHROPIC_API_KEY` = the key from step 4.

Then **Deployments → ⋯ → Redeploy**.

Open `https://<your-project>.vercel.app/?join=<your INVITE_CODE>` on your phone. That's the group link.

## 6. Email forwarding (optional, can do later)
1. Sign up at postmarkapp.com and create a **Server**.
2. Open the server's **Default Inbound Stream → Settings**:
   - Copy the **inbound address** (looks like `abc123@inbound.postmarkapp.com`). Add it in Vercel as `INBOUND_ADDRESS`.
   - Set the **webhook URL** to `https://<your-project>.vercel.app/api/inbound/<your INBOUND_SECRET>`.
3. Redeploy in Vercel. Each person now sees their own forwarding address under **Me** in the app, with Gmail steps.

## 7. Invite the group
In the app, tap **Me → Invite friends → Send on WhatsApp**. Ask everyone to:
1. Open the link, type their name and a 4-digit PIN.
2. Add it to their home screen (instructions are under **Me**).
3. Turn on notifications and subscribe to the calendar (also under **Me**).

---

### Good to know
- **Changing the invite link**: change `INVITE_CODE` in Vercel and redeploy. Existing members stay signed in.
- **Forgotten PIN**: there's no reset button yet. Ask Claude, or delete the person's row in the Neon `members` table so they can join again.
- **Reminders** go out once a day around 9–10am UK time: a month, 2 weeks and 1 week before, and on the day (booked people only).
- **Running it on a computer for testing**: `npm install`, then `npm run dev`, then open `http://localhost:3000/?join=local`. Tests: `npm test`.
