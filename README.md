# AL 2027 Command Planner (GitHub Pages + Google Sheets)

A dark-mode hybrid daily 24-hour study planner & progress tracker built for your A-Level preparation through **August 3, 2027** — **100% free forever**, no expiring server trials, and zero risk of losing your data.

---

## Features Included
- **1 Page per Month (`Dec 2026` → `Aug 2027`) + All-Months Overview Page**
- **Live Exam Countdown** to **August 3, 2027** (customizable in Settings)
- **24-Hour Daily Table (`04:00 - 05:00` → `03:00 - 04:00`)**
  - Subject / Activity tag, **Hours Worked**, **What I Did (Worked)**, **Hours Wasted**, **What I Did (Wasted)**, plus `1W / ½ / 1X` quick-log buttons
  - Automatic **End-of-Day Totals** & Focus Efficiency %
- **Daily & Next-Day Task Checklist + End-of-Day Reset**
  - Switch between **Day Plan** and **Next-Day Plan**, tick off completed tasks (`✓`), and hit **🌙 End-of-Day Reset** at night to automatically carry over unfinished tasks to tomorrow or reset fresh
- **Monthly Day-by-Day Graph** & **Color-Coded Calendar Picker**
- **All-Months Progress Graph**, **Cumulative Hours Curve**, **9-Month Consistency Map**, and **Subject Hours Split**
- **Instant Local Save + Automatic Google Sheets Sync** (plus 1-click `.json` & `.csv` backup exports)

---

## Step 1: Connect Your Google Sheet (2 Minutes, Free Forever)

1. Open [sheets.new](https://sheets.new) to create a blank Google Sheet in your Google account, and name it **`AL 2027 Study Tracker`**.
2. In the top menu, click **Extensions → Apps Script**.
3. Delete any starter code in the editor and paste the entire contents of [`google-apps-script/Code.gs`](./google-apps-script/Code.gs).
4. Change `SECRET_PASSCODE` at the top of `Code.gs` to any secret phrase you like (for example, `'my-al-2027-pass'`), then press **Ctrl + S** to save.
5. Click **Deploy** (top-right blue button) → **New deployment**:
   - Click the gear icon next to *Select type* → choose **Web app**
   - **Execute as:** `Me`
   - **Who has access:** `Anyone` *(your passcode blocks unauthorized access while allowing GitHub Pages to sync)*
   - Click **Deploy** → **Authorize access** (if Google shows *"Google hasn't verified this app"*, click **Advanced → Go to project (unsafe) → Allow** — that's normal because *you* are the author of your own script).
6. Copy the **Web app URL** (it ends with `/exec`).
7. Open your **AL Study Tracker app** → click **⚙ Sheets & Settings** (top right) → paste your **Web app URL** and **Secret Passcode** → click **Save & Sync**!

### What Your Google Sheet Will Look Like Automatically:
- `Daily_Summary` tab: Clean day-by-day summary of Worked hrs, Wasted hrs, Efficiency %, and Tasks completed (great for asking **Gemini in Google Sheets** questions!).
- `Tasks_Planner` tab: Every planned & ticked task.
- Monthly tabs (`Dec_2026`, `Jan_2027`, …, `Aug_2027`): Clean logged hours and End-of-Day summary rows.

---

## Step 2: Host Free Forever on GitHub Pages (Access on Phone & PC)

1. Create a free repository on [GitHub](https://github.com/new) (e.g., `al-study-tracker`).
2. Upload `index.html`, `styles.css`, and `app.js` to the repository root.
3. Go to repository **Settings → Pages**:
   - Under **Build and deployment → Source**, choose **Deploy from a branch**
   - Branch: `main` (folder `/ (root)`) → click **Save**.
4. In ~60 seconds, your tracker will be live forever at:
   `https://<your-github-username>.github.io/al-study-tracker/`
5. Open that link on both your **PC** and **Phone**, enter your Apps Script URL + Passcode once in **⚙ Sheets & Settings**, and both devices stay synced with your Google Sheet!
