# FF Fire Tour

Free Fire টুর্নামেন্ট প্ল্যাটফর্ম — মোবাইল-ফার্স্ট web app + Android (Capacitor) app + আলাদা সিক্রেট অ্যাডমিন প্যানেল।
Firebase (Auth + Firestore) দিয়ে ইউজার, ওয়ালেট, টুর্নামেন্ট ও পেমেন্ট রিয়েল-টাইমে চলে।

## লাইভ

- Web: https://ff-fire-tour.onrender.com
- Admin: https://ff-fire-tour.onrender.com/control-x7k9m (অ্যাক্সেস কোড auroragate নয়—কোডটি সিক্রেট)
- Android APK: `/downloads/ff-fire-tour.apk`

## ফিচার

### ইউজার
- Free Fire টুর্নামেন্ট/ক্যাম্পেইন লিস্ট, গেম • ম্যাপ • মোড সহ
- ম্যাচ শুরুর **লাইভ কাউন্টডাউন টাইমার**
- ওয়ালেট: bKash / Nagad / Rocket ডিপোজিট (Sender + TrxID), উইথড্র (Personal / Agent / Merchant)
- জয়েন করলে এন্ট্রি ফি ওয়ালেট থেকে কাটা হয়
- **আমার ম্যাচ**: ম্যাচ আইডি, রুম আইডি ও পাসওয়ার্ড (অ্যাডমিন সেট করার পরেই দেখা যায়), কিল ও প্রাইজ স্ট্যাটাস

### অ্যাডমিন (`/control-x7k9m`)
- ক্যাম্পেইন তৈরি: গেম/ম্যাপ/মোড/ম্যাচ টাইপ, শুরুর সময়, এন্ট্রি ফি, প্রাইজ পুল, **প্রতি কিল প্রাইজ**
- **রুম আইডি / পাসওয়ার্ড / ম্যাচ আইডি পরে সেট** — তাড়াহুড়ো করে ক্যাম্পেইন বানিয়ে পরে রুম বসানো যায়
- শুরুর সময় পার হওয়ার পরও রুম আইডি/পাস না থাকলে ক্যাম্পেইন **অটো-ক্যান্সেল** এবং সব জয়েনকৃত প্লেয়ারের এন্ট্রি ফি **অটো-রিফান্ড** (idempotent, ডাবল রিফান্ড হয় না)
- রেজিস্ট্রেশন রো-তে **কয়টা কিল** ইনপুট + Approve → `kills × প্রতি কিল প্রাইজ` ওয়ালেটে যোগ
- ডিপোজিট approve/reject, উইথড্র approve/reject, স্থায়ী পেমেন্ট নম্বর ও ডাউনলোড লিংক

### অ্যাপ
- Capacitor Android build, লোগো-ভিত্তিক adaptive icon
- `npm run cap:sync` → `android/` project, CI-তে APK বিল্ড

## ডেভেলপমেন্ট

```bash
npm install
npm run dev      # Vite dev server
npm run build    # production build -> dist/
npm start        # Express static + SPA fallback (PORT)
```

## ডিপ্লয়

- Render: `render.yaml` (web service `ff-fire-tour`, `npm install && npm run build`, `npm start`)
- APK: `.github/workflows/android-apk.yml` push করলে APK artifact তৈরি হয়

## ব্র্যান্ড

নতুন লোগো `public/logo.svg` (Fire-গ্রেডিয়েন্টে iconic “F”) থেকে আইকন জেনারেট হয়:

```bash
npm i --no-save sharp
node scripts/gen-icons.mjs
```
