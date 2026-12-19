# NoteNest — Smart Notes Management Platform

> **Your Thoughts. Organized. Anywhere.**

NoteNest is a modern, responsive SaaS notes management platform built with React, Vite, Firebase Authentication, and Cloud Firestore. Create, edit, pin, search, filter, and organize your notes in real time across devices with light and dark themes.

---

## Features

- **Secure Authentication**: Email & password registration and login powered by Firebase Authentication, with client-side validation, password visibility toggle, and protected routes.
- **Real-Time Cloud Sync**: Instant Firestore `onSnapshot` synchronization scoped strictly to the authenticated user (`uid`).
- **Full Notes CRUD**: Create, read, update, pin/unpin, and delete notes (with confirmation dialog and toast feedback).
- **Study Group Sharing**: Add friends by email to share notes for studying, view incoming notes under **Shared with Me**, and copy shared notes into your own workspace.
- **Attachments**: Optional file attachments up to 100 MB stored in Firestore chunks (with photo auto-compression and live chunk progress).
- **Search, Filter & Sort**:
  - Instant search across note titles and content.
  - Filter by **All Notes**, **Pinned Notes**, or categories (**Personal**, **Work**, **Study**, **Ideas**).
  - Sort by **Recently updated**, **Oldest first**, or **Alphabetical (A–Z)** with pinned notes always prioritized first.
- **Dashboard Analytics**: Live summary cards for Total Notes, Pinned Notes, Active Categories, and Recently Updated (last 24h).
- **Light & Dark Themes**: Persistent theme preference stored in `localStorage`.
- **Responsive SaaS Layout**: Fixed desktop sidebar (3-column grid), collapsible tablet drawer (2-column grid), and mobile-friendly header/modal/cards (1-column grid).
- **Strict Firestore Security Rules**: Enforces authenticated ownership and schema validation on every read, create, update, and delete operation.

---

## Tech Stack

- **Frontend**: React 19, Vite, JavaScript (ES6+), HTML5, Custom CSS3 (CSS Variables, Grid, Flexbox)
- **Routing & UI**: React Router DOM, Lucide React, React Hot Toast
- **Backend**: Firebase Authentication, Cloud Firestore, Firebase Storage, Firebase Analytics
- **Deployment**: Vercel

---

## Project Structure

```text
notenest/
├── apps/
│   ├── web/                    # React + Vite web application
│   │   ├── public/
│   │   ├── src/
│   │   ├── index.html
│   │   ├── netlify.toml
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── vercel.json
│   │   └── vite.config.js
│   └── mobile/                 # Capacitor Android application
│       ├── android/
│       ├── capacitor.config.json
│       └── package.json
├── firebase/                   # Firestore & Storage rules + indexes
│   ├── firestore.indexes.json
│   ├── firestore.rules
│   └── storage.rules
├── functions/                  # Firebase Cloud Functions
│   ├── index.js
│   └── package.json
├── output/                     # APK / release build outputs
├── packages/
│   └── shared/                 # Shared Firebase, hooks, services & Capacitor connector
│       ├── src/
│       ├── package.json
│       └── tsconfig.json
├── scripts/
│   └── system-check.mjs
├── .env.example
├── .firebaserc
├── .gitignore
├── firebase.json
├── package.json
├── README.md
└── tsconfig.base.json
```

---

## Getting Started

### 1. Install Dependencies

```bash
cd notenest
npm install
```

### 2. Configure Firebase

1. Open the [Firebase Console](https://console.firebase.google.com/) and create a new project.
2. Enable **Authentication → Sign-in method → Email/Password**.
3. Create a **Cloud Firestore** database (start in production mode).
4. Register a **Web App** in Project Settings and copy your Firebase configuration values.
5. Create a `.env` file from `.env.example`:

```bash
cp .env.example .env
```

Fill in your credentials in `.env`:

```env
VITE_FIREBASE_API_KEY=your_firebase_api_key
VITE_FIREBASE_AUTH_DOMAIN=your_project_id.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your_project_id
VITE_FIREBASE_STORAGE_BUCKET=your_project_id.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=your_messaging_sender_id
VITE_FIREBASE_APP_ID=your_firebase_app_id
VITE_FIREBASE_MEASUREMENT_ID=your_measurement_id
```

### 3. Deploy Firestore & Storage Security Rules

Copy the rules from `firebase/firestore.rules` into **Firebase Console → Firestore Database → Rules**, and copy `firebase/storage.rules` into **Firebase Console → Storage → Rules** (or deploy with Firebase CLI):

```bash
firebase deploy --only firestore:rules,storage
```

The rules ensure:
- Only signed-in users can access `notes/{noteId}`.
- Users can only read, create, update, and delete notes matching their own `request.auth.uid`.
- Required fields (`uid`, `title`, `content`, `category`, `pinned`, `createdAt`, `updatedAt`) and allowed categories (`Personal`, `Work`, `Study`, `Ideas`) are validated server-side.

### 4. Run Locally

```bash
npm run dev
```

Build and preview production bundle, or sync/build the Capacitor Android APK:

```bash
npm run build
npm run preview
npm run cap:sync
npm run cap:apk
```

---

## Deploying to Netlify

`netlify.toml` and `public/_redirects` are included for client-side React Router routes and HTTP security headers.

### Option A: Deploy via GitHub + Netlify UI

1. Push the project to GitHub (`git init && git add . && git commit -m "NoteNest" && git push`).
2. In [Netlify](https://app.netlify.com/), click **Add new site → Import an existing project**.
3. Configure build settings:
   - **Base directory**: leave blank if `notenest` is your repo root (or `notenest` if the parent folder is your repo root).
   - **Build command**: `npm run build`
   - **Publish directory**: `dist`
4. Under **Site configuration → Environment variables**, add your `VITE_FIREBASE_*` keys from `.env.example`:
   - `VITE_FIREBASE_API_KEY`
   - `VITE_FIREBASE_AUTH_DOMAIN`
   - `VITE_FIREBASE_DATABASE_URL`
   - `VITE_FIREBASE_PROJECT_ID`
   - `VITE_FIREBASE_STORAGE_BUCKET`
   - `VITE_FIREBASE_MESSAGING_SENDER_ID`
   - `VITE_FIREBASE_APP_ID`
   - `VITE_FIREBASE_MEASUREMENT_ID`
5. Click **Deploy site**.

### Option B: Quick CLI Deploy

```bash
cd notenest
npm run build
npx netlify-cli deploy --prod --dir=dist
```

### Authorize Your Netlify Domain in Firebase

After deploying, copy your Netlify URL (e.g., `your-site.netlify.app`) and add it to:
- **Firebase Console → Authentication → Settings → Authorized domains → Add domain**

---

## Deploying to Vercel

### 1. Push to GitHub

```bash
git init
git add .
git commit -m "Initial NoteNest implementation"
git branch -M main
git remote add origin https://github.com/<your-username>/notenest.git
git push -u origin main
```

### 2. Deploy on Vercel

1. Import the GitHub repository in [Vercel](https://vercel.com/new).
2. Set **Framework Preset** to `Vite` (Root Directory: `notenest` if the repo contains the parent folder, or `.` if `notenest/` is the repo root).
3. Add all six `VITE_FIREBASE_*` environment variables under **Project Settings → Environment Variables**.
4. Deploy. `vercel.json` is already included to rewrite client-side routes (`/login`, `/register`) to `/index.html`.

### 3. Authorize Your Domain in Firebase

After deployment, copy your Vercel domain (e.g., `your-app.vercel.app`) and add it to:
- **Firebase Console → Authentication → Settings → Authorized domains → Add domain**

---

## Responsive Breakpoints Verified

- **1440px (Desktop)**: Fixed sidebar, 4-column stats grid, 3-column notes grid.
- **1024px & 768px (Tablet)**: Slide-out drawer sidebar, 2-column stats grid, 2-column notes grid.
- **375px (Mobile)**: Full-width search header with hamburger menu, single-column notes grid, bottom-sheet modal layout.
