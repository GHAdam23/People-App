# Setting up People App

Two one-time jobs: publish the app on GitHub Pages (so phones can install it), then connect Google
sign-in (so devices can sync through Google Drive). About 15 minutes in all.

The app's web address will be **https://ghadam23.github.io/People-App/**.

---

## 1. Publish on GitHub Pages

Every push to `main` builds the app and publishes it (`.github/workflows/pages.yml`).
GitHub only needs to be told to accept it:

1. On GitHub, open the **People-App** repository → **Settings** → **Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. Go to the **Actions** tab → **Publish to GitHub Pages** → **Run workflow** (or push anything to `main`).
4. After a minute or two the app is live at the address above.

**If Pages isn't offered:** GitHub Pages for a *private* repository needs a paid GitHub plan (Pro is
$4/month). On a free account, either make the repository public (Settings → General → Danger Zone →
Change visibility — this shares the app's *code* only; nobody's contacts are ever in the repository),
or host it elsewhere for free (Cloudflare Pages and Netlify both work with private repositories).

### Install on a phone

- **iPhone:** open the address in **Safari** → Share → **Add to Home Screen**. (Use the installed
  app from then on — iOS keeps its data; a plain Safari tab may be cleared after weeks unused.)
- **Android:** open it in **Chrome** → **Install app** (or ⋮ → Add to Home screen).

---

## 2. Google Drive sync

The app signs in with Google straight from the browser and keeps one file, *People App data.json*,
in the user's own Drive. It asks only for the `drive.file` permission: it can see the files it
created, nothing else in the Drive. Google needs to know the app exists:

1. Go to **https://console.cloud.google.com** and sign in. Create a project (top bar → project
   picker → **New project**), e.g. "People App".
2. **APIs & Services → Library** → search **Google Drive API** → **Enable**.
3. **Google Auth Platform** (also called *OAuth consent screen*) → **Get started**:
   - App name **People App**, your email as support and contact email.
   - Audience: **External**.
   - **Branding:** app home page `https://ghadam23.github.io/People-App/`, privacy policy
     `https://ghadam23.github.io/People-App/privacy.html`, authorized domain `ghadam23.github.io`.
     **Leave the logo empty** — uploading a logo is what sends the app to Google for review.
4. **Data access** → **Add or remove scopes** → tick **`.../auth/drive.file`** → Update → Save.
5. **Audience:** simplest is to stay in **Testing** and add your Gmail address (and anyone else's who
   will use it, up to 100) under **Test users**. Google shows a "Google hasn't verified this app"
   screen at sign-in — choose **Continue**. Or **Publish app** (to "In production") with no logo:
   `drive.file` is a non-sensitive permission, so no review is needed.
6. **Clients** → **Create client** → type **Web application**, name "People App":
   - **Authorized JavaScript origins:** `https://ghadam23.github.io`
     (add `http://localhost:5173` too, to try it on a computer with `npm run dev`)
   - **Authorized redirect URIs:** `https://ghadam23.github.io/People-App/`
     (and `http://localhost:5173/` for local testing) — the trailing `/` matters.
   - **Create**, then copy the **Client ID** (ends in `.apps.googleusercontent.com`). It isn't a
     secret; it just identifies the app to Google.
7. On GitHub: **People-App → Settings → Secrets and variables → Actions → Variables** tab →
   **New repository variable**: name `GOOGLE_CLIENT_ID`, value = the client ID.
8. **Actions → Publish to GitHub Pages → Run workflow.** When it finishes, Settings in the app shows
   **Sync with Google Drive**.

For local testing, put the ID in a file named `.env.local` in the project folder
(`VITE_GOOGLE_CLIENT_ID=…apps.googleusercontent.com`; it's ignored by git) and run `npm run dev`.

### Using it

- **First device** (the one with your data): Settings → **Sync with Google Drive** → sign in → allow.
  The file is created in your Drive.
- **Each other device:** install the app, and on the welcome screen tap **Sync with Google Drive**
  (or Settings → Sync with Google Drive). Your people come across.
- Changes sync a few seconds after you make them, when you switch back to the app, and every couple
  of minutes while it's open. Edits on two devices are merged; deletions stick.
- Google's sign-in lasts an hour; after that the app quickly renews it when you next open it (a
  brief hop to Google and back). If Google needs you, the top bar says **Sign in to sync**.
