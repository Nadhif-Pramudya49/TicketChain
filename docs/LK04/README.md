# LK04 — Skrip Pengujian Unit Smart Contract

Skrip unit test otomatis menggunakan Hardhat (Mocha + Ethers + Chai) berada di:

- [`smart-contract/test/TicketChain.test.js`](../../smart-contract/test/TicketChain.test.js)

Mencakup 7 kelompok pengujian (20 kasus uji):
1. Deploy & Validasi Constructor
2. Manajemen Petugas & Penutupan Acara
3. Pembelian Awal & Anti-Calo
4. Atomic Resale
5. Check-In & Koreksi Ganda
6. Pembatalan, Refund, & Pencairan
7. Keamanan & Akses Publik (termasuk simulasi serangan reentrancy)

Simpan dokumen pengumpulan LK04 (PDF/Word) di folder ini jika diperlukan.
