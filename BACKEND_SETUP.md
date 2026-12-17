# IQ & EQ Test — Umumiy Onlayn Reyting Backend Sozlamasi

Saytning umumiy IQ reytingi xavfsiz backend orqali ishlaydi. Maxfiy API kalitlari (`SUPABASE_SERVICE_ROLE_KEY`, `APP_SECRET`) **hech qachon frontend kodiga joylashtirilmaydi** — ular faqat server muhitida (`.env` yoki hosting Environment Variables) saqlanadi.

## 1. Mahalliy (lokal) ishga tushirish

```bash
node server.js
```

So‘ng brauzerda `http://localhost:3000` manzilini oching.
- Agar Supabase ulanmagan bo‘lsa, server avtomatik ravishda `data/leaderboard.json` bazasidan foydalanadi va barcha qurilmalar/brauzerlar uchun umumiy reytingni saqlaydi.

## 2. Supabase (Bulutli umumiy baza) ulash — Tavsiya etiladi

1. [Supabase](https://supabase.com) da yangi loyiha yarating.
2. **SQL Editor** bo‘limiga kirib, `supabase/schema.sql` faylidagi SQL kodni ishga tushiring.
3. `.env.example` faylidan `.env` nusxa yarating va quyidagilarni to‘ldiring:
   ```env
   PORT=3000
   APP_SECRET=kamida-32-belgili-maxfiy-satr
   SUPABASE_URL=https://sizning-loyihangiz.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=sizning-service-role-kalitingiz
   ```
4. Serverni qayta ishga tushiring (`node server.js`) yoki **Vercel / Render / Railway** ga joylashtirib, ushbu Environment Variables larni platforma sozlamalariga kiriting.

## 3. Soxta va takroriy natijalardan himoya qanday ishlaydi?

- **Bir martalik HMAC token**: IQ testi boshlanganda server imzolangan `attemptId` va `token` beradi. Bir urinish faqat 1 marta qabul qilinadi.
- **Serverda qayta hisoblash**: Foydalanuvchi yuborgan javoblar serverda `questions.js` va `config.js` asosida tekshirilib, IQ balli serverning o‘zida hisoblanadi (brauzerdan soxta ball yuborib bo‘lmaydi).
- **Minimal vaqt va tezlik cheklovi**: Juda tez (bot) yuborishlar va ketma-ket spam so‘rovlar bloklanadi.
- **Eng yaxshi natija (Best Score Upsert)**: Bir foydalanuvchi qayta test topshirsa, reytingda dublikat qatorlar ko‘paymaydi — faqat uning eng yuqori IQ natijasi saqlanadi.
