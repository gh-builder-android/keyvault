# SSLCommerz Setup

## বাংলা
1. SSLCommerz থেকে **sandbox** Store ID ও Store Password নিন (developer.sslcommerz.com থেকে রেজিস্ট্রেশন)।
2. Cloudflare Worker → Settings → Variables and Secrets-এ **Secret** হিসেবে যোগ করুন: `SSLC_STORE_ID`, `SSLC_STORE_PASSWORD`।
3. SSLCommerz মার্চেন্ট প্যানেলে IPN URL দিন: `https://<আপনার-worker>/api/shop/ipn`
4. KeyVault প্যানেল → প্রজেক্ট → **বিক্রি (SSLCommerz)** → প্ল্যান ও দাম যোগ করুন → কেনার লিংক কপি করুন।
5. লিংক খুলে টেস্ট পেমেন্ট করুন। কোড পাওয়া গেলে ডেমোতে রিডিম করে দেখুন।
6. সব ঠিক থাকলে আসল Store ID ও Password বসান এবং `SSLC_LIVE` নামে Secret যোগ করে মান দিন `true`।

`risk_level` বেশি হলে কোড আটকে থাকে; SSLCommerz প্যানেলে যাচাই করে KeyVault-এ অনুমোদন দিন। রিফান্ড দিলে কোডটি হাতে বাতিল করুন (অর্ডার আইডি দিয়ে খুঁজুন)।

## English
1. Get a **sandbox** Store ID and Store Password from SSLCommerz (register via developer.sslcommerz.com).
2. In the Worker add **Secrets** `SSLC_STORE_ID` and `SSLC_STORE_PASSWORD`.
3. In the SSLCommerz merchant panel set the IPN URL: `https://<your-worker>/api/shop/ipn`
4. In KeyVault open a project → sales section → add plans and prices → copy the buy link.
5. Make a test payment, then redeem the code in the demo app.
6. For real money use your live credentials and add Secret `SSLC_LIVE` = `true`.

Risky payments are held until you approve them. After a refund, revoke the code yourself (search by order ID).
