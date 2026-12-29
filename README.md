# The Ambassadors of Knowledge - Official Website

> **School Motto:** *"Your Bright Future Starts Here"*  
> **Location:** Dhok Badam Satramile, Bhara Kahu, Islamabad, Pakistan  
> **Phone:** 03475409209  
> **Email:** shahzadalishahjaffri@gmail.com  
> **Target Domain:** [https://aokschool.online](https://aokschool.online)

---

## 🏫 About the Website

This website is a modern, responsive, high-performance static web application built with HTML5, CSS3, and vanilla JavaScript for **The Ambassadors of Knowledge** school. It provides complete transparency on classes offered (Playgroup to 10th grade with specialized Arts group in 9th & 10th), monthly fees, campus location, and direct admission inquiry channels via WhatsApp and Email.

---

## 📁 Project Structure

```text
AOK.website/
├── admin/                      # Complete School Admin Dashboard Suite
│   ├── css/
│   │   └── admin.css           # Modern dashboard UI & print challan stylesheets
│   ├── js/
│   │   ├── db.js               # Reactive school database engine & seed data
│   │   ├── auth.js             # Session auth & role permissions
│   │   └── admin.js            # Dashboard UI controller, charts & print engine
│   ├── index.html              # Main multi-view admin dashboard application
│   └── login.html              # Secure admin login portal
├── assets/
│   └── images/
│       ├── logo.png             # School logo insignia
│       ├── logo.PNG             # Original logo copy
│       ├── favicon.svg          # Vector favicon
│       ├── principal.jpg        # Principal / Director leadership photo
│       └── gallery/             # Campus & event gallery photos
├── css/
│   └── style.css               # Design system & responsive styles
├── js/
│   └── main.js                 # Navigation, fee calculator & contact actions
├── index.html                  # Homepage & highlights
├── about.html                  # Vision, mission & school story
├── academics.html              # Programs from Playgroup to 10th Arts
├── fees.html                   # Fee schedule & interactive calculator
├── contact.html                # Campus address, phone, WhatsApp & map
├── 404.html                    # Branded error page
├── sitemap.xml                 # Search engine sitemap
├── robots.txt                  # Search crawler directives
├── vercel.json                 # Vercel deployment configuration
├── .gitignore                  # Git ignore rules
└── README.md                   # Documentation & setup guide
```

---

## 🔐 Hardened School Admin CMS

The admin portal is strictly protected behind **server-side authentication** at `/admin` (login at `/admin/login`). **There are no default, demo, or hardcoded passwords.**

### Security Architecture
- **Zero Public Access:** Privileged dashboard files live outside the public directory in `private/admin/` and are served only after server-side session verification. All `/api/admin/*` endpoints require a valid session cookie (`401 Unauthorized` otherwise).
- **Hashed Passwords:** PBKDF2-SHA256 (`210,000` iterations, unique 16-byte random salt per user, constant-time comparison).
- **Session Cookies:** HMAC-SHA256 signed session tokens stored as SHA-256 hashes server-side; cookies use `HttpOnly`, `SameSite=Strict`, and `Secure` (on HTTPS / production).
- **CSRF Protection:** Pre-login double-submit cookie + per-session `X-CSRF-Token` synchronizer header verified on every mutating request (`POST`/`PUT`/`PATCH`/`DELETE`), plus `Origin`/`Referer` verification.
- **Rate Limiting:** Per-IP and per-username sliding-window lockout (`429 Too Many Requests` + `Retry-After`) on login, plus rate limiting on public inquiries.
- **Input Validation & XSS Sanitization:** Server-side schema/type/length/enum/URL validation, HTML tag stripping, strict escaping, magic-byte image validation (JPEG/PNG/GIF/WebP only — SVG blocked), and strict `Content-Security-Policy` (`script-src 'self'`).
- **Logout & Password Change:** Logout deletes the server session and expires the cookie. Password change verifies the current password, enforces strong password rules, rotates the current session, and invalidates all other sessions.
- **Secrets in `.env`:** All runtime secrets live in `.env` (gitignored). See `.env.example`.

### First-Time Setup (Create the First Admin Account)

1. Copy `.env.example` to `.env` and set a strong random `SESSION_SECRET` (at least 32 characters).
2. Create your first admin account (prompts for username, email, name, and masked password):
   - **Windows PowerShell:**
     ```powershell
     .\scripts\create-admin.ps1
     ```
   - **Node.js (Linux/macOS/Windows):**
     ```bash
     npm run create-admin
     ```
3. Start the secure server:
   - **Windows PowerShell:**
     ```powershell
     powershell -ExecutionPolicy Bypass -File .\serve.ps1
     ```
   - **Node.js:**
     ```bash
     npm start
     ```
4. Sign in at `http://localhost:3000/admin/login`.

> **Deployment Note (Vercel / Serverless):** This repository includes `vercel.json` and `api/index.js` for Node.js serverless deployment. Because serverless filesystems are ephemeral, deploy on a persistent Node.js host/volume (running `node server.js`) or swap `lib/store.js` and upload storage to persistent Vercel KV/Postgres + Vercel Blob for multi-instance production persistence.

### Core Modules
1. **Dashboard Overview:** Live KPI stat cards (Announcements, Events, Gallery Items, Inquiries) plus Student, Faculty, and Fee Recovery summary.
2. **Banners & Website CMS:** Edit homepage hero banner (with drag-and-drop background image upload), top announcement strip (Draft/Published), contact info, principal message, tuition fees, and vision/mission.
3. **Announcements & Notice Board:** Full Create, Edit, Delete, Draft/Published toggle, optional banner image upload.
4. **Events Calendar:** Full Create, Edit, Delete, Draft/Published toggle, date/time/location, drag-and-drop cover photo upload.
5. **Photo Gallery Manager:** Full Create, Edit, Delete, Draft/Published toggle, drag-and-drop image upload with live preview.
6. **Faculty & Staff Directory:** Full Create, Edit, Delete, Draft/Published visibility toggle, optional portrait upload.
7. **Live Site Preview:** Embedded responsive preview drawer (Desktop, Tablet, Mobile) for all public pages.
8. **Admissions Inquiries CRM:** Captures submissions from the public inquiry form via `POST /api/public/inquiries` (validated & rate-limited).
9. **Students, Fees & Security Audit Log:** Student registry, fee tracking, JSON backup/restore, password-change flow, and server-verified security audit trail.

---

## 🚀 How to Run Locally

Always use the **hardened server** (never a plain static file server like `python -m http.server`, which bypasses auth guards):

### Option A: Windows PowerShell (Zero Installs)
```powershell
powershell -ExecutionPolicy Bypass -File .\serve.ps1
```

### Option B: Node.js (>= 18)
```bash
npm start
```

Then visit:
- Public Website: `http://localhost:3000/`
- Admin Sign In: `http://localhost:3000/admin/login`

---

## 🐙 Push to GitHub

1. If you haven't installed Git, install it from [git-scm.com](https://git-scm.com/).
2. Create a new repository on your GitHub account (e.g. `aok-website`).
3. Run the following commands in PowerShell inside this directory:
```powershell
git init
git add .
git commit -m "Initial commit of The Ambassadors of Knowledge school website"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/aok-website.git
git push -u origin main
```

---

## ▲ Deploy on Vercel & Map `aokschool.online`

1. Go to [Vercel](https://vercel.com/) and sign in with your GitHub account.
2. Click **"Add New"** > **"Project"**.
3. Import your `aok-website` repository.
4. Leave **Framework Preset** as **"Other"** (Root Directory: `./`).
5. Click **"Deploy"**.
6. Once deployed:
   - Go to your Project **Settings** > **Domains**.
   - Enter `aokschool.online` and click **Add**.
   - Vercel will provide the DNS records (CNAME or A record) to enter in your domain registrar's DNS panel.

---

## 🔍 Google Search Console Verification

1. Go to [Google Search Console](https://search.google.com/search-console).
2. Choose **URL prefix** and enter `https://aokschool.online`.
3. Under the **HTML tag** verification method, copy the `content` code provided by Google (e.g. `content="abc123xyz..."`).
4. In each HTML file (`index.html`, `about.html`, `academics.html`, `fees.html`, `contact.html`), replace:
   ```html
   <meta name="google-site-verification" content="GOOGLE_SEARCH_CONSOLE_KEY">
   ```
   with your token:
   ```html
   <meta name="google-site-verification" content="abc123xyz...">
   ```
5. Commit and push the change, then click **Verify** in Search Console.
6. Submit your sitemap URL: `https://aokschool.online/sitemap.xml`.

---

## 📊 Google Analytics 4 (GA4) Setup

1. Create a Google Analytics 4 property at [analytics.google.com](https://analytics.google.com).
2. Create a Web Stream for `https://aokschool.online` to get your **Measurement ID** (e.g. `G-1234567890`).
3. In each HTML file, replace `G-XXXXXXXXXX` with your actual ID:
   ```html
   <script async src="https://www.googletagmanager.com/gtag/js?id=G-1234567890"></script>
   <script>
     window.dataLayer = window.dataLayer || [];
     function gtag(){dataLayer.push(arguments);}
     gtag('js', new Date());
     gtag('config', 'G-1234567890');
   </script>
   ```

---

## 📞 School Contact Reference
- **Campus:** Dhok Badam, Satramile, Bhara Kahu, Islamabad
- **Phone:** 03475409209
- **Email:** shahzadalishahjaffri@gmail.com
- **Monthly Fees:**
  - Playgroup, Nursery, Prep: Rs. 1,500
  - Class 1: Rs. 1,600
  - Classes 2, 3, 4: Rs. 1,800
  - Class 5: Rs. 2,000
  - Classes 6, 7, 8: Rs. 2,200
  - Pre-9, Class 9, Class 10 (Arts): Rs. 2,500
