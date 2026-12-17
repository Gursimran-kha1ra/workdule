# Going live on Render: step by step

This puts Workdule online at `https://transworld.YOURDOMAIN` for a small pilot.
Allow about an hour the first time. Every step is done once, except **8. Updating**.

**What you need**
- Your GitHub account
- A Render account (render.com). Sign up with your GitHub account. Render asks for a card because the web service and the database are paid plans.
- Access to your domain's DNS at Hostinger
- A password manager, for the secrets and passwords below

**Before you start, know this**
- **Cost:** two paid items on Render, the web service and the database. Check the current prices on render.com/pricing before you confirm. Free plans are not used on purpose: a free web service goes to sleep (a guard pressing *Clock in* would wait about a minute), and only paid databases have point-in-time recovery.
- **Where the data lives:** Render has no Canadian region; the data is stored in Oregon, USA. BC's private-sector privacy law (PIPA) has no rule that data must stay in Canada (that rule applied to public bodies), but tell your guards in the pilot notice. This is not legal advice; ask your lawyer if a client contract requires data to stay in Canada.
- **Pilot rule:** keep your current check-in process running. Missed clock-in alerts are not built yet (Phase 3).

---

## 1. Put the code on GitHub (private)

1. Install Git, once. In PowerShell:
   ```powershell
   winget install --id Git.Git -e
   ```
   Close and reopen VS Code afterwards.
2. Tell Git who you are, once:
   ```powershell
   git config --global user.name "Your Name"
   git config --global user.email "you@example.com"
   ```
3. On github.com, click **New repository**:
   - Name: `workdule`
   - Choose **Private**. This matters: the code includes your real rosters, with guard names.
   - Do **not** add a README, .gitignore or licence.
   - Click **Create repository**.
4. In VS Code's terminal (replace `YOUR-GITHUB-NAME`):
   ```powershell
   cd C:\dev\workdule
   git init
   git add .
   git status
   ```
   Check the list `git status` prints. **`.env` must NOT be in it** (it is excluded on purpose, since it holds your local passwords). If you see `.env`, stop and tell me.
   ```powershell
   git commit -m "Workdule Phase 2 + go-live kit"
   git branch -M main
   git remote add origin https://github.com/YOUR-GITHUB-NAME/workdule.git
   git push -u origin main
   ```
   A browser window may ask you to sign in to GitHub. Allow it.

## 2. Create the service and database on Render

1. On render.com: **New → Blueprint**. Connect your GitHub account if asked, then pick the `workdule` repository.
2. Render reads `render.yaml` and shows two items: **workdule** (web service) and **workdule-db** (database). It asks for two values:
   - **APP_DOMAIN**: your domain **without** the company part. For example, if Trans World will be at `transworld.mydomain.com`, type `mydomain.com`.
   - **GEOCODER_EMAIL**: your email (labels the address lookups).
3. Click **Apply** (or **Deploy Blueprint**). The first deploy takes a few minutes.
4. Open the **workdule** service, then **Logs**. Success looks like:
   ```
   Database: connected as "workdule", row-level security enforced.
   Workdule running on port 10000
   ```
5. **Save the encryption key now.** Go to the **workdule** service, then **Environment**, and reveal **ENCRYPTION_KEY**. Copy it into your password manager. If it is ever lost or changed, anyone using two-step login has to set it up again.

## 3. Create your company and your admin login

1. Open the **workdule** service, then the **Shell** tab.
2. Paste this, with your own email and name:
   ```bash
   node scripts/prod-setup.js --slug transworld --name "Trans World Security" --template transworld --admin-email you@yourcompany.com --admin-name "Your Name"
   ```
   - `--template transworld` adds your client (Cirus), your sites and your teams. It does not add shifts, demo logins or test data.
   - You can also add `--platform-email you@yourcompany.com`. That creates the Workdule platform login (the list of companies), which isn't needed for the pilot.
3. It prints your login page, your email and a **16-character password, shown only once**. Put it in your password manager.

Run the command again and it refuses, so you can't create the company twice by accident.

## 4. Point your domain to Render (Hostinger)

1. Open the **workdule** service, then **Settings → Custom Domains → Add Custom Domain**. Type `transworld.mydomain.com` (your domain).
2. Render shows a **CNAME** target like `workdule-xxxx.onrender.com`. Copy it.
3. In Hostinger, open **hPanel → Domains → your domain → DNS / Nameservers → DNS records** and add a record:
   - **Type:** CNAME
   - **Name:** `transworld`
   - **Target / Points to:** the `...onrender.com` value from Render
   - **TTL:** leave the default

   If a record named `transworld` already exists, delete it first.
4. Back in Render, click **Verify**. It can take a few minutes up to an hour. Render then adds the HTTPS certificate automatically.

You don't need to change anything else at Hostinger. Your main domain keeps working as it does today.

## 5. First login and set-up

1. Open **https://transworld.mydomain.com/login** and log in with the password from step 3.
2. **Sites:** open **Main Site → Edit**. Best done standing at the guard post with your phone: press **Use my current location**, check the pin, set the radius (start with 40–50 m), and save.
3. **People:** add your pilot guards (name, phone, licence expiry).
4. **Users:** add a login for each pilot guard. Choose the role **Guard**, link it to their People record, and give them a password.
5. **Schedule:** add their shifts and press **Publish schedule changes**.

## 6. Guards' phones

Send each pilot guard their link and password. On their phone:
1. Open `https://transworld.mydomain.com/login` and log in.
2. Add the page to the home screen, so it opens like an app:
   - **iPhone:** Share → Add to Home Screen
   - **Android:** ⋮ → Add to Home screen
3. At their first clock-in, they must **Allow** location.
   - If they pressed Don't Allow on an **iPhone**: Settings → Privacy & Security → Location Services → Safari Websites → While Using.
   - On **Android Chrome**: tap the icon next to the address bar → Permissions → Location → Allow.

Give them the pilot notice: location is recorded only when they press Clock in or Clock out.

## 7. Check it worked

- One guard clocks in **at the site**. In the office, **Time clock** shows them, with the distance and accuracy.
- Note the "± m" the phones report at your site. If good phones are refused near the gate, increase the radius.

## 8. Updating Workdule later

When I send you a new version:
```powershell
cd C:\dev\workdule
# unzip the new version over the folder first
npm install
npm test
git add .
git commit -m "Update"
git push
```
Render sees the push, runs the database updates (`npm run db:migrate`) first, then switches to the new version. If the updates fail, the old version keeps running.

## Everyday answers

- **Someone forgot their password:** there is no email yet, so: they (or you) press **Forgot password** on the login page and enter their email. The reset link then appears in **Render → workdule → Logs** (search for `email to`). Copy the link and send it to them (it works once and expires). The Users page sets a password only when a login is first created.
- **Backups:** paid Render databases keep a point-in-time recovery window. Before a big change you can also take an export from the database's page in Render.
- **Adding another company later:** run step 3 again with their slug and admin, then add `theirslug.mydomain.com` as in step 4.

## If something goes wrong

| You see | Meaning and fix |
| --- | --- |
| Logs: `Refusing to start` with "BYPASSRLS" or "does not FORCE" | The database would not keep companies apart, so the app stops rather than risk it. Don't change database users; send me the log lines. |
| Logs: `Invalid environment settings` | A setting is missing or wrong. The line says which one (often APP_DOMAIN). Fix it under **Environment**, and Render restarts the app. |
| Browser: "No organization found at …" | APP_DOMAIN doesn't match your domain, or the company wasn't created (step 3). |
| Custom domain won't verify | The CNAME isn't saved yet or has a typo, or an old `transworld` record is still there. DNS changes can take up to an hour. |
| Phone: "could not read your location" | Location permission is off for the browser (see step 6), or the phone's Location setting is off. |
