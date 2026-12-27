const crypto = require('crypto');
const { initializeApp, cert, getApps } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

if (!getApps().length) {
  const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  if (sa.private_key) sa.private_key = sa.private_key.replace(/\\n/g, '\n');
  initializeApp({ credential: cert(sa) });
}
const db = getFirestore();
const RATE = 100; // Rp100 = 1 Diamond (Rp100.000 = 1.000 Diamond)

// Verifikasi tanda tangan Saweria (wajib, biar orang lain tidak bisa kirim webhook palsu)
function signatureOk(req, d) {
  const key = process.env.SAWERIA_STREAM_KEY;
  if (!key) return false;
  const got = String(req.headers['saweria-callback-signature'] || '');
  const base = `${d.version || ''}${d.id}${d.amount_raw}${d.donator_name || ''}${d.donator_email || ''}`;
  const exp = crypto.createHmac('sha256', key).update(base).digest('hex');
  const a = Buffer.from(got), b = Buffer.from(exp);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(200).json({ ok: true });
  try {
    let body = req.body;
    if (typeof body === 'string') body = JSON.parse(body);
    const d = (body && body.data && body.data.id ? body.data : body) || {};
    if (!d.id || d.amount_raw == null) return res.status(200).json({ ok: false, error: 'payload' });
    if (!signatureOk(req, d)) {
      console.error('Signature ditolak untuk transaksi', d.id);
      return res.status(200).json({ ok: false, error: 'signature' });
    }

    const id = String(d.id);
    const amount = Number(d.amount_raw) || 0;
    const diamonds = Math.floor(amount / RATE);
    const email = String(d.donator_email || '').trim().toLowerCase();
    const message = String(d.message || '');
    const m = message.toUpperCase().match(/JC-?\s*([A-Z0-9]{6})/);
    const code = m ? 'JC-' + m[1] : '';

    const txRef = db.collection('saweria_transactions').doc(id);
    const result = await db.runTransaction(async (t) => {
      if ((await t.get(txRef)).exists) return 'duplicate';

      const info = { amount, diamonds, email, message: message.slice(0, 200), createdAt: FieldValue.serverTimestamp() };
      if (diamonds < 1) {
        t.set(txRef, { ...info, status: 'ignored' });
        return 'ignored';
      }

      // Cari pemilik: Kode Unik di pesan dulu, kalau tidak ada baru email
      let hits = [];
      if (code) hits = (await t.get(db.collection('wallets').where('code', '==', code).limit(2))).docs;
      if (!hits.length && email) hits = (await t.get(db.collection('wallets').where('email', '==', email).limit(2))).docs;

      if (hits.length === 1) {
        t.set(hits[0].ref, { diamonds: FieldValue.increment(diamonds) }, { merge: true });
        t.set(txRef, { ...info, status: 'credited', uid: hits[0].id });
        return 'credited';
      }
      // Tidak ketemu (atau ambigu): simpan buat diklaim pemain pakai ID transaksi
      t.set(db.collection('unclaimed_payments').doc(id), { diamonds, amount, createdAt: FieldValue.serverTimestamp() });
      t.set(txRef, { ...info, status: 'unclaimed' });
      return 'unclaimed';
    });

    // Teruskan sinyal donasi valid ke game The Dealer
    await fetch('https://thedealer.vercel.app', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(d)
    }).catch(() => {});
    
    return res.status(200).json({ ok: true, result });
  } catch (err) {
    console.error('Webhook error:', err);
    return res.status(200).json({ ok: false, error: 'internal' });
  }
};
          
