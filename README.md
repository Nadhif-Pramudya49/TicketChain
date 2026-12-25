# TicketChain — Tiket Digital Terverifikasi dengan Batas Harga Jual Kembali

Proyek tugas mata kuliah **Teknologi Blockchain** (Semester 5) oleh **Kelompok 4 — FourthChain**.

TicketChain adalah aplikasi tiket digital berbasis blockchain (MVP) yang dirancang untuk mencegah pemalsuan tiket, penjualan tiket ganda, dan praktik penjualan kembali dengan harga tidak wajar melalui batas harga jual kembali (*resale price cap*), *escrow*, dan verifikasi check-in dengan mekanisme koreksi persetujuan ganda.

## Anggota Kelompok (FourthChain)

| NIM | Nama |
| :--- | :--- |
| 24523179 | Nadhif Pramudya |
| 24523269 | Muhammad Refah Rantisi |
| 24523263 | Najwa Khairun Nisa |
| 24523151 | Muh. Daffa Ulhaq |

## Struktur Repository

```text
.
├── docs/
│   ├── LK01/                        # Ide aplikasi terdesentralisasi (awal & revisi)
│   ├── LK02/                        # Perancangan smart contract (ONCHAIN/OFFCHAIN & diagram)
│   ├── LK03/                        # Dokumentasi pemrograman smart contract
│   ├── LK04/                        # Dokumentasi skrip pengujian unit
│   └── LK05/                        # Laporan & bukti hasil pengujian unit
├── smart-contract/
│   ├── contracts/
│   │   ├── TicketChain.sol          # Smart contract utama (Solidity 0.8.34)
│   │   └── test/                    # Kontrak pendukung pengujian (simulasi serangan)
│   ├── test/
│   │   └── TicketChain.test.js      # Skrip unit test Hardhat (20 kasus uji)
│   ├── hardhat.config.js
│   ├── package.json
│   └── package-lock.json
├── .gitignore
└── README.md
```

## Progres Tugas (LK01 – LK05)

| Tahap | Deskripsi | Lokasi | Status |
| :--- | :--- | :--- | :--- |
| **LK01** | Ide DApp (revisi) | [`docs/LK01/`](docs/LK01/) | Selesai |
| **LK02** | Perancangan Smart Contract | [`docs/LK02/`](docs/LK02/) | Selesai |
| **LK03** | Pemrograman Smart Contract | [`smart-contract/contracts/TicketChain.sol`](smart-contract/contracts/TicketChain.sol) | Kode tersedia |
| **LK04** | Skrip Pengujian Unit | [`smart-contract/test/TicketChain.test.js`](smart-contract/test/TicketChain.test.js) | Skrip tersedia |
| **LK05** | Hasil Pengujian Unit | [`docs/LK05/`](docs/LK05/) | Menunggu laporan |

## Cara Menjalankan Smart Contract & Unit Test

### Prasyarat
- **Node.js** (disarankan versi LTS)
- **npm**

### Langkah-langkah

```bash
cd smart-contract
npm install
npm run compile
npm test
```

Atau menggunakan perintah Hardhat secara langsung:

```bash
npx hardhat compile
npx hardhat test
```

## Keamanan

- **Jangan pernah** meng-commit file `.env`, *private key*, atau *seed phrase* MetaMask ke repository ini.
- Seluruh pengujian saat ini dijalankan di jaringan lokal sementara Hardhat (belum di-deploy ke testnet maupun mainnet).
