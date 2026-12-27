# KeyVault — নিজের রিডিম কোড সার্ভার (Cloudflare Workers + D1)

প্রজেক্ট তৈরি, কোড বানানো, মেয়াদ, ডিভাইস সীমা, বাতিল, ডিভাইস রিসেট, মেয়াদ বাড়ানো,
পেমেন্ট API, 2FA ও অডিট লগ।

## চালু করা (শুধু ব্রাউজার দিয়ে)
1. GitHub-এ নতুন repo বানান। **Add file → Create new file**-এ নামের ঘরে পুরো পথ লিখুন
   (যেমন `src/worker.js`, `public/app.js`), তাহলে ফোল্ডার নিজে তৈরি হবে। সব ফাইল যোগ করুন।
2. Cloudflare → **Workers & Pages → Create → Import a repository** → repo বেছে নিন।
   Project name দিন `keyvault` (`wrangler.jsonc`-এর `name`-এর সাথে মিলতে হবে)।
   Deploy command: `npx wrangler deploy`। D1 ডাটাবেস নিজে তৈরি হবে, টেবিলও নিজে তৈরি হবে।
3. Worker → **Settings → Variables and Secrets** → দুটোই **Secret** হিসেবে যোগ করুন:
   - `ADMIN_PASSWORD`: কমপক্ষে ১২ অক্ষর, অন্য কোথাও ব্যবহার করেননি এমন
   - `MASTER_KEY`: কমপক্ষে ৩২টি এলোমেলো অক্ষর (পাসওয়ার্ড ম্যানেজার দিয়ে বানান)
4. `https://keyvault.<আপনার-subdomain>.workers.dev` খুলে লগইন করুন, সাথে সাথে **2FA চালু করুন**।

**MASTER_KEY আলাদা করে সংরক্ষণ করুন। বদলালে বা হারালে আগের সব কোড ও প্রজেক্ট key অকেজো হবে।**

ফোন হারিয়ে 2FA-তে আটকে গেলে: Cloudflare → D1 → Console:
`DELETE FROM settings WHERE k IN ('totp','totp_pending','totp_step');`

GitHub ও Cloudflare অ্যাকাউন্টেও 2FA চালু রাখুন; ওখানে ঢুকতে পারলে সবই বদলানো যায়।

## ফর্ক করলে
ফর্ক করে ওপরের ২–৪ ধাপ করুন। রিপোতে কোনো পাসওয়ার্ড বা key নেই; প্রত্যেকের ডাটা আলাদা।

## ডেমো অ্যাপ দিয়ে পরীক্ষা (GitHub Pages)
1. GitHub repo → **Settings → Pages** → Source: *Deploy from a branch*, Branch: `main`, Folder: `/docs` → Save।
   (ফ্রি অ্যাকাউন্টে repo **Public** হতে হবে। রিপোতে কোনো গোপন তথ্য নেই।)
2. পেজটি খুলুন। যে origin দেখাবে সেটা Worker → Settings → Variables and Secrets-এ `DEMO_ORIGIN` নামে **Secret** হিসেবে দিন।
3. ড্যাশবোর্ডে প্রজেক্ট বানান (পরীক্ষার জন্য প্যাকেজ `com.example.demo`, SHA-256 হিসেবে ৬৪টা `a`)।
4. প্রজেক্টের "অ্যাপে যা লাগবে" → "সব কপি" → ডেমোতে পেস্ট করুন, একটা কোড বানিয়ে রিডিম করুন।

পরীক্ষা শেষে `DEMO_ORIGIN` মুছে দিলে বাইরের ওয়েবপেজ থেকে API ডাকা আবার বন্ধ হবে।
