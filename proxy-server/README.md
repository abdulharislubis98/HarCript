# HarCript v3.2 — Proxy Read-Only Binance Futures (Anti Geo-Block)

Server Node.js ringan (**0 dependency**, tidak butuh `npm install`) untuk menggantikan Cloudflare Workers yang sering diblokir Binance Futures (`451` / `403`).

**Keamanan:**
- Murni **Read-Only** (hanya izinkan `health`, data market publik, `positions`, `orders`, `balance`).
- **Tidak ada** endpoint pasang order, batal order, atau withdraw.
- API Key & Secret cukup disimpan di **Environment Variables** server (tidak disimpan di HP/GitHub).
- Mendukung `PROXY_PIN` (opsional) dengan perbandingan *constant-time*.

---

## Opsi A (Paling Gampang & Gratis): Deploy ke **Render (Frankfurt EU)**

1. Buka [dashboard.render.com](https://dashboard.render.com) → login dengan **GitHub**.
2. Klik **New +** → **Blueprint**.
3. Pilih repo **`abdulharislubis98/HarCript`** → file `render.yaml` otomatis terbaca (**region: Frankfurt EU**, **plan: Free**).
4. Saat diminta mengisi Environment Variables, masukkan:
   - **`BINANCE_API_KEY`** → API Key Read-Only Binance kamu
   - **`BINANCE_API_SECRET`** → Secret Key Read-Only Binance kamu
   - **`PROXY_PIN`** *(opsional, disarankan)* → PIN bebas buatanmu
5. Klik **Apply / Deploy**. Tunggu ~1 menit sampai status **Live**.
6. Copy URL servisnya (contoh: `https://harcript-binance-proxy.onrender.com`).
7. Di HP buka **HarCript v3.2 → ⚙️ API**:
   - Tempel URL itu di **Binance Proxy URL**
   - Biarkan kolom Binance Key/Secret **kosong** (isi **Proxy PIN** jika tadi diset)
   - Klik **`🧪 Tes Proxy`** → **`Simpan`**
   - Masuk tab **🛡️ HarCheck** → klik **`🔄 Sync Binance`**!

> **Catatan Free Tier Render:** Jika servis lama tidak dipakai (>15 menit), server akan tidur dan butuh ~15–30 detik saat pertama kali bangun (*cold start*). HarCript v3.2 sudah diset timeout 35 detik agar tetap sabar menunggu.

---

## Opsi B (Alternatif Gratis EU): **Koyeb (Frankfurt EU)**

1. Login ke [app.koyeb.com](https://app.koyeb.com) dengan GitHub.
2. Create Service → pilih repo `abdulharislubis98/HarCript`.
3. Set **Work directory:** `proxy-server` dan **Builder:** Dockerfile (atau Node buildpack `node server.js`).
4. Pilih region **Frankfurt (`fra`)**.
5. Tambahkan Environment Variables: `BINANCE_API_KEY`, `BINANCE_API_SECRET`, dan `PROXY_PIN` (opsional).
6. Deploy, lalu tempel URL Koyeb ke **HarCript → ⚙️ API → Binance Proxy URL**.

---

## Opsi C (Tokyo Asia — Super Cepat): **Fly.io (`nrt` Tokyo)**

Jalankan dari folder `proxy-server/`:

```bash
fly launch --copy-config --no-deploy
fly secrets set BINANCE_API_KEY="API_KEY_MU" BINANCE_API_SECRET="SECRET_MU" PROXY_PIN="PIN_BEBAS"
fly deploy
```
