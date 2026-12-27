# KeyVault Guide / গাইড

[English](#english) · [বাংলা](#bangla)

---

<a id="english"></a>
## English

### What is it?
You create **redeem codes**. A buyer types a code into your app, the app asks your server, and premium unlocks.

`Buyer pays → you give a code → app sends it to KeyVault → KeyVault returns a signed token → premium on`

### What each file does
| File | Job |
|---|---|
| `src/worker.js` | The server: login, projects, codes, verification |
| `public/index.html`, `app.js`, `style.css` | Your admin panel |
| `docs/index.html`, `demo.js` | Demo app for testing (GitHub Pages) |
| `wrangler.jsonc` | Cloudflare settings and database link |
| `package.json` | Deploy tool version |
| `test/run.mjs` | Automatic tests (`npm test`, Node 22+) |
| `INTEGRATION.md` | Code for your real app |

### Setup, step by step
**Step 1: Accounts.** Create free GitHub and Cloudflare accounts. Turn on two-factor login on both.

**Step 2: Get the code.** Press **Fork** on this repository. (Or create a new repository and upload the files, keeping the same folders.)

**Step 3: Deploy.** In Cloudflare open **Workers & Pages → Create → Import a repository** and pick your repository.
- Project name: `keyvault` (must match `name` in `wrangler.jsonc`)
- Deploy command: `npx wrangler deploy`

The D1 database and its tables are created automatically.

**Step 4: Add secrets.** Worker → **Settings → Variables and Secrets** → add as type **Secret**:
| Name | Value |
|---|---|
| `ADMIN_PASSWORD` | Your panel password, 12+ characters |
| `MASTER_KEY` | 32+ random characters (use a password manager) |

⚠️ Save `MASTER_KEY` somewhere safe. If you change or lose it, old codes and projects stop working.

**Step 5: Log in.** Open `https://keyvault.<your-subdomain>.workers.dev` and enter your password.

**Step 6: Turn on 2FA.** Press the red 2FA button, add the key to Google Authenticator or Aegis, type the 6 digits.

**Step 7: Create a project.** Enter app name, package name, and SHA-256 (or SHA-1) of your signing certificate.

**Step 8: Create codes.** Open the project, choose days (`0` = lifetime), how many codes and devices per code. **Copy them at once; they are shown only one time.**

### Test with the demo app
1. GitHub repo → **Settings → Pages** → Deploy from a branch → `main`, folder `/docs` → Save. (Free accounts need a public repository.)
2. Open the Pages link. It shows an address called the origin.
3. In the Worker, add a **Secret** `DEMO_ORIGIN` with that address.
4. For testing, create a project with package `com.example.demo` and SHA-256 of 64 letters `a`.
5. In the project open the app details box, copy all, paste into the demo, enter a code, press redeem.
6. ✅ means it works. Revoke the code, check again: premium turns off.

When done, delete `DEMO_ORIGIN`.

### Panel buttons
| Action | What happens |
|---|---|
| Revoke / restore | Turns one code off or on |
| Reset device | Frees the device slots (buyer changed phone) |
| +30 days | Extends a time-limited code |
| Payment API key | Lets your own payment server create codes (see `INTEGRATION.md`) |
| Disable / delete project | Stops or removes the whole project |
| Log out everywhere | Ends every admin session |
| Log | History of important actions |

### Problems
| What you see | Fix |
|---|---|
| `secrets_not_set` | Add both secrets with the required length |
| Deploy fails on name | Match the Cloudflare project name and `wrangler.jsonc` |
| Deploy fails on database | Create a D1 database in Cloudflare, add `"database_name"` and `"database_id"` to the `DB` entry |
| Demo cannot reach server | Check the API link and `DEMO_ORIGIN` |
| `too_many_requests` | Wait (login: 15 minutes, app: 1 minute) |
| Lost your 2FA phone | D1 → Console: `DELETE FROM settings WHERE k IN ('totp','totp_pending','totp_step');` |

### Security limits
No system is 100% safe. Package name and SHA are not secrets, and a modified APK can skip the check. Never put your password, `MASTER_KEY` or payment key in the repository or app. Google Play apps generally must use Play Billing for digital features.

---

<a id="bangla"></a>
## বাংলা

### এটা কী?
আপনি **রিডিম কোড** বানাবেন। ক্রেতা অ্যাপে কোড লিখবে, অ্যাপ আপনার সার্ভারকে জিজ্ঞেস করবে, তারপর প্রিমিয়াম চালু হবে।

`ক্রেতা টাকা দেয় → আপনি কোড দেন → অ্যাপ কোড পাঠায় → সার্ভার সাইন করা টোকেন দেয় → প্রিমিয়াম চালু`

### কোন ফাইলের কী কাজ
| ফাইল | কাজ |
|---|---|
| `src/worker.js` | সার্ভার: লগইন, প্রজেক্ট, কোড, যাচাই |
| `public/index.html`, `app.js`, `style.css` | আপনার অ্যাডমিন প্যানেল |
| `docs/index.html`, `demo.js` | পরীক্ষার ডেমো অ্যাপ (GitHub Pages) |
| `wrangler.jsonc` | Cloudflare সেটিংস ও ডাটাবেস সংযোগ |
| `package.json` | ডিপ্লয় টুলের ভার্সন |
| `test/run.mjs` | স্বয়ংক্রিয় টেস্ট (`npm test`, Node 22+) |
| `INTEGRATION.md` | আসল অ্যাপে বসানোর কোড |

### ধাপে ধাপে সেটআপ
**ধাপ ১: অ্যাকাউন্ট।** ফ্রি GitHub ও Cloudflare অ্যাকাউন্ট খুলুন। দুটোতেই two-factor চালু করুন।

**ধাপ ২: কোড নিন।** এই repo-তে **Fork** চাপুন। (অথবা নতুন repo বানিয়ে ফোল্ডারের গঠন ঠিক রেখে ফাইল তুলুন।)

**ধাপ ৩: ডিপ্লয়।** Cloudflare-এ **Workers & Pages → Create → Import a repository** → আপনার repo বেছে নিন।
- Project name: `keyvault` (`wrangler.jsonc`-এর `name`-এর সাথে মিলতে হবে)
- Deploy command: `npx wrangler deploy`

D1 ডাটাবেস ও টেবিল নিজে থেকেই তৈরি হবে।

**ধাপ ৪: Secret যোগ করুন।** Worker → **Settings → Variables and Secrets** → টাইপ **Secret**:
| নাম | মান |
|---|---|
| `ADMIN_PASSWORD` | প্যানেলের পাসওয়ার্ড, ১২+ অক্ষর |
| `MASTER_KEY` | ৩২+ এলোমেলো অক্ষর (পাসওয়ার্ড ম্যানেজার দিয়ে বানান) |

⚠️ `MASTER_KEY` নিরাপদে রেখে দিন। বদলালে বা হারালে আগের কোড ও প্রজেক্ট অকেজো হবে।

**ধাপ ৫: লগইন।** `https://keyvault.<আপনার-subdomain>.workers.dev` খুলে পাসওয়ার্ড দিন।

**ধাপ ৬: 2FA চালু।** লাল 2FA বাটন চাপুন, Google Authenticator বা Aegis-এ key যোগ করে ৬ সংখ্যা লিখুন।

**ধাপ ৭: প্রজেক্ট বানান।** অ্যাপের নাম, প্যাকেজ নেম আর signing certificate-এর SHA-256 (বা SHA-1) দিন।

**ধাপ ৮: কোড বানান।** প্রজেক্ট খুলে দিন (`0` = লাইফটাইম), কয়টি কোড ও প্রতি কোডে কয়টি ডিভাইস ঠিক করুন। **সাথে সাথে কপি করুন; কোড একবারই দেখানো হয়।**

### ডেমো দিয়ে পরীক্ষা
১. GitHub repo → **Settings → Pages** → Deploy from a branch → `main`, ফোল্ডার `/docs` → Save। (ফ্রি অ্যাকাউন্টে repo Public হতে হবে।)
২. Pages লিংক খুলুন। সেখানে একটা ঠিকানা (origin) দেখাবে।
৩. Worker-এ `DEMO_ORIGIN` নামে **Secret** যোগ করে সেই ঠিকানা দিন।
৪. পরীক্ষার জন্য প্যাকেজ `com.example.demo` ও SHA-256-এ ৬৪টা `a` দিয়ে প্রজেক্ট বানান।
৫. প্রজেক্টের **"অ্যাপে যা লাগবে"** → **"সব কপি"** → ডেমোতে পেস্ট করে কোড দিন, রিডিম চাপুন।
৬. ✅ মানে চলছে। কোড বাতিল করে আবার যাচাই করুন: প্রিমিয়াম বন্ধ হবে।

শেষে `DEMO_ORIGIN` মুছে দিন।

### প্যানেলের বাটন
| বাটন | কী হয় |
|---|---|
| বাতিল / ফিরিয়ে আনুন | একটি কোড বন্ধ বা চালু করে |
| ডিভাইস রিসেট | ডিভাইসের জায়গা খালি করে (ক্রেতা ফোন বদলালে) |
| +৩০ দিন | মেয়াদি কোডের সময় বাড়ায় |
| পেমেন্ট API key | আপনার পেমেন্ট সার্ভার দিয়ে কোড বানানো (`INTEGRATION.md`) |
| প্রজেক্ট বন্ধ / মুছুন | পুরো প্রজেক্ট থামায় বা সরায় |
| সব ডিভাইস থেকে লগআউট | সব অ্যাডমিন সেশন শেষ করে |
| লগ | গুরুত্বপূর্ণ কাজের ইতিহাস |

### সমস্যা হলে
| কী দেখছেন | সমাধান |
|---|---|
| `secrets_not_set` | ঠিক দৈর্ঘ্যের দুটো Secret যোগ করুন |
| নাম নিয়ে ডিপ্লয় error | Cloudflare-এর project name ও `wrangler.jsonc` মিলান |
| ডাটাবেস নিয়ে ডিপ্লয় error | Cloudflare-এ D1 বানিয়ে `DB` অংশে `"database_name"` ও `"database_id"` যোগ করুন |
| ডেমো সার্ভারে পৌঁছায় না | API লিংক ও `DEMO_ORIGIN` দেখুন |
| `too_many_requests` | অপেক্ষা করুন (লগইন ১৫ মিনিট, অ্যাপ ১ মিনিট) |
| 2FA-র ফোন হারিয়েছে | D1 → Console: `DELETE FROM settings WHERE k IN ('totp','totp_pending','totp_step');` |

### নিরাপত্তার সীমা
কোনো সিস্টেম ১০০% নিরাপদ নয়। প্যাকেজ নেম ও SHA গোপন নয়, আর মডিফাই করা APK যাচাই এড়াতে পারে। পাসওয়ার্ড, `MASTER_KEY` বা পেমেন্ট key কখনো repo বা অ্যাপে রাখবেন না। Google Play-র অ্যাপে ডিজিটাল ফিচারের জন্য সাধারণত Play Billing বাধ্যতামূলক।
