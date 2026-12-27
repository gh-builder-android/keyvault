# অ্যাপের সাথে যুক্ত করা

`POST /api/v1/redeem` (প্রথমবার) ও `POST /api/v1/check` (পরে যাচাই), `Content-Type: application/json`

```json
{"project":"<Project ID>","code":"XXXXX-XXXXX-XXXXX-XXXXX","package":"com.example.app",
 "sha256":"<অ্যাপের signing SHA-256>","device":"<ইনস্টলে বানানো র‍্যান্ডম UUID>","nonce":"<প্রতিবার নতুন UUID>"}
```

উত্তরের `token` = `payload.signature`। অ্যাপকে অবশ্যই signature যাচাই করতে হবে (Kotlin):

```kotlin
fun verifyToken(token: String, publicKey: String, projectId: String, pkg: String, device: String): JSONObject? = try {
    val (data, sig) = token.split(".")
    val key = KeyFactory.getInstance("EC")
        .generatePublic(X509EncodedKeySpec(Base64.decode(publicKey, Base64.DEFAULT)))
    val ok = Signature.getInstance("SHA256withECDSA").run {
        initVerify(key); update(data.toByteArray()); verify(Base64.decode(sig, Base64.URL_SAFE))
    }
    val p = JSONObject(String(Base64.decode(data, Base64.URL_SAFE)))
    val now = System.currentTimeMillis() / 1000
    p.takeIf { ok && it.getString("project") == projectId && it.getString("package") == pkg &&
        it.getString("device") == device && now < it.getLong("validUntil") }
} catch (e: Exception) { null }
```

- অনলাইন উত্তরে `nonce` আপনার পাঠানো nonce-এর সমান কি না দেখুন।
- token সেভ রাখুন; `validUntil` (সর্বোচ্চ ৩ দিন) পার হলে আবার `/check` করুন।

## পেমেন্ট সার্ভার থেকে কোড বানানো
`POST /api/v1/issue`, হেডার `Authorization: Bearer <পেমেন্ট API key>`,
বডি `{"project":"<ID>","orderId":"<ইউনিক TrxID>","days":30}`।
পেমেন্ট সত্যি হয়েছে কি না যাচাই করে তবেই ডাকবেন। এই key অ্যাপ বা ওয়েবপেজে রাখবেন না।

## সীমাবদ্ধতা
প্যাকেজ নেম ও SHA গোপন নয়, নকল করা যায়। APK মডিফাই করে যাচাইয়ের অংশ কেটে ফেলাও সম্ভব।
