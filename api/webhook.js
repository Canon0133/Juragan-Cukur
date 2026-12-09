export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ message: 'Method Not Allowed' });
  }

  try {
    const data = req.body;

    console.log('=== NOTIF SAWERIA MASUK ===');
    console.log('ID Transaksi :', data.id);
    console.log('Nama Pengirim:', data.donator_name);
    console.log('Email        :', data.donator_email);
    console.log('Nominal      :', data.amount_raw);
    console.log('Pesan / Kode :', data.message);

    return res.status(200).json({ status: 'ok', received: true });
  } catch (error) {
    console.error('Error memproses webhook:', error);
    return res.status(500).json({ status: 'error' });
  }
}
