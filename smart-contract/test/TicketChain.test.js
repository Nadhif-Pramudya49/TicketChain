import { expect } from "chai";
import { network } from "hardhat";

const { ethers, networkHelpers } = await network.getOrCreate();

describe("TicketChain Smart Contract (LK02)", function () {
  const EVENT_ID = 101n;
  const MAX_TICKETS = 3n;
  const INITIAL_PRICE = ethers.parseEther("0.1");
  const MAX_RESALE_PRICE = ethers.parseEther("0.15");
  const MAX_CORRECTIONS = 2n;
  const CORRECTION_WINDOW = 900n; // 15 menit
  const REASON_HASH = ethers.keccak256(ethers.toUtf8Bytes("Salah scan antrean gerbang A"));
  const ZERO_BYTES32 = ethers.ZeroHash;
  const ZERO_ADDRESS = ethers.ZeroAddress;

  const EventStatus = { Active: 0n, Closed: 1n, Cancelled: 2n };
  const TicketStatus = { Active: 0n, Listed: 1n, Used: 2n, Refunded: 3n };

  async function deployFixture() {
    const [organizer, officer, officer2, buyer1, buyer2, buyer3, buyer4, outsider] =
      await ethers.getSigners();

    const now = BigInt(await networkHelpers.time.latest());
    const checkInOpenTime = now + 3600n; // +1 jam
    const eventStartTime = now + 7200n; // +2 jam

    const contract = await ethers.deployContract("TicketChain", [
      EVENT_ID,
      MAX_TICKETS,
      INITIAL_PRICE,
      MAX_RESALE_PRICE,
      checkInOpenTime,
      eventStartTime,
      MAX_CORRECTIONS,
    ]);

    return {
      contract,
      organizer,
      officer,
      officer2,
      buyer1,
      buyer2,
      buyer3,
      buyer4,
      outsider,
      checkInOpenTime,
      eventStartTime,
    };
  }

  async function assertEscrowInvariant(contract) {
    const cfg = await contract.eventConfig();
    const balance = await ethers.provider.getBalance(await contract.getAddress());
    expect(balance).to.equal(cfg.escrowBalance);
  }

  // =========================================================================
  // 1. Deploy & Validasi Constructor
  // =========================================================================
  describe("1. Deploy & Validasi Constructor", function () {
    it("berhasil deploy, mengunci parameter, dan memancarkan EventCreated lengkap", async function () {
      const [organizer] = await ethers.getSigners();
      const now = BigInt(await networkHelpers.time.latest());
      const checkInOpenTime = now + 3600n;
      const eventStartTime = now + 7200n;

      const contract = await ethers.deployContract("TicketChain", [
        EVENT_ID,
        MAX_TICKETS,
        INITIAL_PRICE,
        MAX_RESALE_PRICE,
        checkInOpenTime,
        eventStartTime,
        MAX_CORRECTIONS,
      ]);
      const deployTx = contract.deploymentTransaction();

      await expect(deployTx)
        .to.emit(contract, "EventCreated")
        .withArgs(
          EVENT_ID,
          organizer.address,
          MAX_TICKETS,
          INITIAL_PRICE,
          MAX_RESALE_PRICE,
          checkInOpenTime,
          eventStartTime,
          MAX_CORRECTIONS
        );

      const cfg = await contract.eventConfig();
      expect(cfg.eventId).to.equal(EVENT_ID);
      expect(cfg.organizer).to.equal(organizer.address);
      expect(cfg.maxTickets).to.equal(MAX_TICKETS);
      expect(cfg.soldCount).to.equal(0n);
      expect(cfg.initialPrice).to.equal(INITIAL_PRICE);
      expect(cfg.maxResalePrice).to.equal(MAX_RESALE_PRICE);
      expect(cfg.checkInOpenTime).to.equal(checkInOpenTime);
      expect(cfg.eventStartTime).to.equal(eventStartTime);
      expect(cfg.escrowBalance).to.equal(0n);
      expect(cfg.maxCorrections).to.equal(MAX_CORRECTIONS);
      expect(cfg.correctionsUsed).to.equal(0n);
      expect(cfg.proceedsWithdrawn).to.equal(false);
      expect(cfg.eventStatus).to.equal(EventStatus.Active);
      expect(await contract.CORRECTION_WINDOW()).to.equal(CORRECTION_WINDOW);
      expect(await contract.nextCorrectionId()).to.equal(1n);
      await assertEscrowInvariant(contract);
    });

    it("menolak seluruh parameter constructor yang tidak valid", async function () {
      const now = BigInt(await networkHelpers.time.latest());
      const open = now + 3600n;
      const start = now + 7200n;

      await expect(
        ethers.deployContract("TicketChain", [0n, MAX_TICKETS, INITIAL_PRICE, MAX_RESALE_PRICE, open, start, MAX_CORRECTIONS])
      ).to.be.revertedWith("ID acara harus lebih dari 0");

      await expect(
        ethers.deployContract("TicketChain", [EVENT_ID, 0n, INITIAL_PRICE, MAX_RESALE_PRICE, open, start, MAX_CORRECTIONS])
      ).to.be.revertedWith("Kuota tiket harus lebih dari 0");

      await expect(
        ethers.deployContract("TicketChain", [EVENT_ID, MAX_TICKETS, 0n, MAX_RESALE_PRICE, open, start, MAX_CORRECTIONS])
      ).to.be.revertedWith("Harga awal harus lebih dari 0");

      await expect(
        ethers.deployContract("TicketChain", [EVENT_ID, MAX_TICKETS, INITIAL_PRICE, INITIAL_PRICE - 1n, open, start, MAX_CORRECTIONS])
      ).to.be.revertedWith("Batas harga jual kembali harus >= harga awal");

      await expect(
        ethers.deployContract("TicketChain", [EVENT_ID, MAX_TICKETS, INITIAL_PRICE, MAX_RESALE_PRICE, now, start, MAX_CORRECTIONS])
      ).to.be.revertedWith("Waktu buka check-in harus di masa depan");

      await expect(
        ethers.deployContract("TicketChain", [EVENT_ID, MAX_TICKETS, INITIAL_PRICE, MAX_RESALE_PRICE, open, open - 1n, MAX_CORRECTIONS])
      ).to.be.revertedWith("Waktu mulai acara harus >= waktu buka check-in");
    });

    it("mengizinkan maxResalePrice == initialPrice dan eventStartTime == checkInOpenTime", async function () {
      const now = BigInt(await networkHelpers.time.latest());
      const open = now + 3600n;
      const contract = await ethers.deployContract("TicketChain", [
        EVENT_ID,
        MAX_TICKETS,
        INITIAL_PRICE,
        INITIAL_PRICE,
        open,
        open,
        0n,
      ]);
      const cfg = await contract.eventConfig();
      expect(cfg.maxResalePrice).to.equal(INITIAL_PRICE);
      expect(cfg.eventStartTime).to.equal(open);
    });
  });

  // =========================================================================
  // 2. Manajemen Petugas & Penutupan Acara Sebelum Penjualan
  // =========================================================================
  describe("2. Manajemen Petugas & Penutupan Acara", function () {
    it("mengizinkan organizer mendaftarkan & menonaktifkan petugas termasuk setelah eventStartTime", async function () {
      const { contract, organizer, officer, officer2, buyer1, checkInOpenTime, eventStartTime } =
        await networkHelpers.loadFixture(deployFixture);

      await expect(contract.connect(organizer).setCheckInOfficer(officer.address, true))
        .to.emit(contract, "OfficerStatusUpdated")
        .withArgs(officer.address, true);

      await contract.connect(buyer1).buyInitialTicket({ value: INITIAL_PRICE });

      // Lewat eventStartTime: tetap boleh nonaktifkan petugas bermasalah dan tambah petugas baru
      await networkHelpers.time.increaseTo(eventStartTime + 10n);

      await expect(contract.connect(organizer).setCheckInOfficer(officer.address, false))
        .to.emit(contract, "OfficerStatusUpdated")
        .withArgs(officer.address, false);

      await expect(contract.connect(officer).checkInTicket(1n)).to.be.revertedWith(
        "Hanya petugas resmi yang diizinkan"
      );

      await contract.connect(organizer).setCheckInOfficer(officer2.address, true);
      expect(checkInOpenTime).to.be.lessThan(eventStartTime);
      await expect(contract.connect(officer2).checkInTicket(1n)).to.emit(
        contract,
        "TicketCheckedIn"
      );
    });

    it("menolak pendaftaran petugas address(0), organizer sendiri, dan pemanggil non-organizer", async function () {
      const { contract, organizer, officer, outsider } =
        await networkHelpers.loadFixture(deployFixture);

      await expect(
        contract.connect(outsider).setCheckInOfficer(officer.address, true)
      ).to.be.revertedWith("Hanya penyelenggara yang diizinkan");

      await expect(
        contract.connect(organizer).setCheckInOfficer(ZERO_ADDRESS, true)
      ).to.be.revertedWith("Alamat petugas tidak valid");

      await expect(
        contract.connect(organizer).setCheckInOfficer(organizer.address, true)
      ).to.be.revertedWith("Penyelenggara tidak boleh menjadi petugas");
    });

    it("closeEventBeforeSale sukses saat soldCount == 0 dan menolak kondisi tidak sah", async function () {
      const { contract, organizer, buyer1, outsider } =
        await networkHelpers.loadFixture(deployFixture);

      await expect(contract.connect(outsider).closeEventBeforeSale()).to.be.revertedWith(
        "Hanya penyelenggara yang diizinkan"
      );

      await expect(contract.connect(organizer).closeEventBeforeSale())
        .to.emit(contract, "EventClosedBeforeSale");

      const cfg = await contract.eventConfig();
      expect(cfg.eventStatus).to.equal(EventStatus.Closed);

      // Setelah Closed, tidak bisa beli tiket maupun kelola petugas
      await expect(
        contract.connect(buyer1).buyInitialTicket({ value: INITIAL_PRICE })
      ).to.be.revertedWith("Acara tidak aktif");
      await expect(
        contract.connect(organizer).setCheckInOfficer(buyer1.address, true)
      ).to.be.revertedWith("Acara tidak aktif");
    });

    it("closeEventBeforeSale menolak jika sudah ada tiket terjual atau lewat eventStartTime", async function () {
      const { contract, organizer, buyer1, eventStartTime } =
        await networkHelpers.loadFixture(deployFixture);

      await contract.connect(buyer1).buyInitialTicket({ value: INITIAL_PRICE });
      await expect(contract.connect(organizer).closeEventBeforeSale()).to.be.revertedWith(
        "Tidak dapat menutup acara setelah ada tiket terjual"
      );

      const fresh = await deployFixture();
      await networkHelpers.time.increaseTo(fresh.eventStartTime);
      await expect(fresh.contract.connect(fresh.organizer).closeEventBeforeSale()).to.be.revertedWith(
        "Acara sudah dimulai"
      );
    });
  });

  // =========================================================================
  // 3. Pembelian Awal & Aturan Anti-Calo (1 Wallet = 1 Tiket Aktif)
  // =========================================================================
  describe("3. Pembelian Awal & Anti-Calo", function () {
    it("pembelian awal mencatat escrowBalance, OwnershipRecord, dan memancarkan TicketPurchased", async function () {
      const { contract, buyer1 } = await networkHelpers.loadFixture(deployFixture);

      await expect(contract.connect(buyer1).buyInitialTicket({ value: INITIAL_PRICE }))
        .to.emit(contract, "TicketPurchased");

      const cfg = await contract.eventConfig();
      expect(cfg.soldCount).to.equal(1n);
      expect(cfg.escrowBalance).to.equal(INITIAL_PRICE);

      const info = await contract.verifyTicket(1n);
      expect(info.owner).to.equal(buyer1.address);
      expect(info.status).to.equal(TicketStatus.Active);
      expect(info.resalePrice).to.equal(0n);
      expect(info.maxResalePrice).to.equal(MAX_RESALE_PRICE);
      expect(info.eventStatus).to.equal(EventStatus.Active);

      const history = await contract.getTicketHistory(1n);
      expect(history.length).to.equal(1);
      expect(history[0].from).to.equal(ZERO_ADDRESS);
      expect(history[0].to).to.equal(buyer1.address);
      expect(history[0].actualPrice).to.equal(INITIAL_PRICE);
      await assertEscrowInvariant(contract);
    });

    it("menolak pembelian kedua oleh wallet yang sama, nominal salah, kuota habis, dan lewat checkInOpenTime", async function () {
      const { contract, buyer1, buyer2, buyer3, buyer4, checkInOpenTime } =
        await networkHelpers.loadFixture(deployFixture);

      await contract.connect(buyer1).buyInitialTicket({ value: INITIAL_PRICE });

      // 1 wallet = maksimal 1 tiket aktif
      await expect(
        contract.connect(buyer1).buyInitialTicket({ value: INITIAL_PRICE })
      ).to.be.revertedWith("Satu wallet hanya boleh memiliki 1 tiket aktif");

      // Nominal tidak sesuai
      await expect(
        contract.connect(buyer2).buyInitialTicket({ value: INITIAL_PRICE - 1n })
      ).to.be.revertedWith("Nominal pembayaran tidak sesuai harga awal");
      await expect(
        contract.connect(buyer2).buyInitialTicket({ value: INITIAL_PRICE + 1n })
      ).to.be.revertedWith("Nominal pembayaran tidak sesuai harga awal");

      // Penuhi kuota
      await contract.connect(buyer2).buyInitialTicket({ value: INITIAL_PRICE });
      await contract.connect(buyer3).buyInitialTicket({ value: INITIAL_PRICE });

      await expect(
        contract.connect(buyer4).buyInitialTicket({ value: INITIAL_PRICE })
      ).to.be.revertedWith("Kuota tiket sudah habis");

      // Lewat checkInOpenTime
      const fresh = await deployFixture();
      await networkHelpers.time.increaseTo(fresh.checkInOpenTime);
      await expect(
        fresh.contract.connect(fresh.buyer1).buyInitialTicket({ value: INITIAL_PRICE })
      ).to.be.revertedWith("Gerbang check-in sudah dibuka");

      expect(checkInOpenTime).to.be.greaterThan(0n);
      await assertEscrowInvariant(contract);
    });
  });

  // =========================================================================
  // 4. Penawaran & Pembelian Jual Kembali Serentak (Atomic Resale)
  // =========================================================================
  describe("4. Atomic Resale", function () {
    it("listForResale, cancelResaleListing (termasuk setelah checkInOpenTime), dan validasi kepemilikan/harga", async function () {
      const { contract, officer, buyer1, buyer2, checkInOpenTime } =
        await networkHelpers.loadFixture(deployFixture);

      await contract.setCheckInOfficer(officer.address, true);
      await contract.connect(buyer1).buyInitialTicket({ value: INITIAL_PRICE });

      // Validasi listForResale
      await expect(contract.connect(buyer2).listForResale(1n, INITIAL_PRICE)).to.be.revertedWith(
        "Bukan pemilik sah tiket"
      );
      await expect(contract.connect(buyer1).listForResale(99n, INITIAL_PRICE)).to.be.revertedWith(
        "Tiket tidak ditemukan"
      );
      await expect(contract.connect(buyer1).listForResale(1n, 0n)).to.be.revertedWith(
        "Harga jual kembali tidak valid"
      );
      await expect(
        contract.connect(buyer1).listForResale(1n, MAX_RESALE_PRICE + 1n)
      ).to.be.revertedWith("Harga jual kembali tidak valid");

      await expect(contract.connect(buyer1).listForResale(1n, MAX_RESALE_PRICE))
        .to.emit(contract, "TicketListedForResale")
        .withArgs(1n, buyer1.address, MAX_RESALE_PRICE);

      // Tidak bisa ditawarkan ganda
      await expect(
        contract.connect(buyer1).listForResale(1n, INITIAL_PRICE)
      ).to.be.revertedWith("Hanya tiket aktif yang dapat ditawarkan");

      // Setelah gerbang buka, tiket Listed tidak bisa dipakai check-in sebelum dibatalkan
      await networkHelpers.time.increaseTo(checkInOpenTime + 1n);
      await expect(contract.connect(officer).checkInTicket(1n)).to.be.revertedWith(
        "Tiket tidak berstatus aktif"
      );

      // Batal listing tetap bisa dilakukan setelah checkInOpenTime!
      await expect(contract.connect(buyer1).cancelResaleListing(1n))
        .to.emit(contract, "ResaleListingCancelled")
        .withArgs(1n, buyer1.address);

      const info = await contract.verifyTicket(1n);
      expect(info.status).to.equal(TicketStatus.Active);
      expect(info.resalePrice).to.equal(0n);

      // Kini tiket bisa check-in
      await expect(contract.connect(officer).checkInTicket(1n)).to.emit(
        contract,
        "TicketCheckedIn"
      );
    });

    it("buyResaleTicket memindahkan kepemilikan & dana serentak tanpa mengubah escrowBalance", async function () {
      const { contract, buyer1, buyer2, buyer3 } =
        await networkHelpers.loadFixture(deployFixture);

      await contract.connect(buyer1).buyInitialTicket({ value: INITIAL_PRICE });
      await contract.connect(buyer2).buyInitialTicket({ value: INITIAL_PRICE });
      await contract.connect(buyer1).listForResale(1n, MAX_RESALE_PRICE);

      // Tolak beli sendiri, pembeli yang sudah punya tiket aktif, dan nominal salah
      await expect(
        contract.connect(buyer1).buyResaleTicket(1n, { value: MAX_RESALE_PRICE })
      ).to.be.revertedWith("Tidak dapat membeli tiket sendiri");
      await expect(
        contract.connect(buyer2).buyResaleTicket(1n, { value: MAX_RESALE_PRICE })
      ).to.be.revertedWith("Satu wallet hanya boleh memiliki 1 tiket aktif");
      await expect(
        contract.connect(buyer3).buyResaleTicket(1n, { value: INITIAL_PRICE })
      ).to.be.revertedWith("Nominal pembayaran tidak sesuai harga penawaran");

      const sellerBalBefore = await ethers.provider.getBalance(buyer1.address);

      await expect(
        contract.connect(buyer3).buyResaleTicket(1n, { value: MAX_RESALE_PRICE })
      ).to.emit(contract, "TicketResold");

      const sellerBalAfter = await ethers.provider.getBalance(buyer1.address);
      expect(sellerBalAfter - sellerBalBefore).to.equal(MAX_RESALE_PRICE);

      // escrowBalance tetap hanya 2 * INITIAL_PRICE
      const cfg = await contract.eventConfig();
      expect(cfg.escrowBalance).to.equal(INITIAL_PRICE * 2n);
      await assertEscrowInvariant(contract);

      // Ownership dan riwayat terbarui
      const info = await contract.verifyTicket(1n);
      expect(info.owner).to.equal(buyer3.address);
      expect(info.status).to.equal(TicketStatus.Active);
      expect(info.resalePrice).to.equal(0n);

      const history = await contract.getTicketHistory(1n);
      expect(history.length).to.equal(2);
      expect(history[1].from).to.equal(buyer1.address);
      expect(history[1].to).to.equal(buyer3.address);
      expect(history[1].actualPrice).to.equal(MAX_RESALE_PRICE);

      // Penjual lama (buyer1) kini tidak punya tiket aktif -> boleh beli tiket baru lagi
      await expect(
        contract.connect(buyer1).buyInitialTicket({ value: INITIAL_PRICE })
      ).to.emit(contract, "TicketPurchased");
      await assertEscrowInvariant(contract);
    });
  });

  // =========================================================================
  // 5. Check-In & Koreksi Persetujuan Ganda
  // =========================================================================
  describe("5. Check-In & Koreksi Ganda", function () {
    it("alur lengkap request + approve koreksi, batas kuota maxCorrections, dan penolakan requestId tidak ada", async function () {
      const { contract, organizer, officer, buyer1, checkInOpenTime } =
        await networkHelpers.loadFixture(deployFixture);

      await contract.setCheckInOfficer(officer.address, true);
      await contract.connect(buyer1).buyInitialTicket({ value: INITIAL_PRICE });

      // Tolak check-in sebelum gerbang dibuka
      await expect(contract.connect(officer).checkInTicket(1n)).to.be.revertedWith(
        "Gerbang check-in belum dibuka"
      );

      // Tolak requestId palsu (cek celah default enum 0 == Pending!)
      await expect(contract.connect(organizer).approveCheckInCorrection(0n)).to.be.revertedWith(
        "Pengajuan koreksi tidak ditemukan"
      );
      await expect(contract.connect(organizer).approveCheckInCorrection(999n)).to.be.revertedWith(
        "Pengajuan koreksi tidak ditemukan"
      );
      await expect(contract.connect(organizer).rejectCheckInCorrection(0n)).to.be.revertedWith(
        "Pengajuan koreksi tidak ditemukan"
      );
      await expect(contract.connect(organizer).rejectCheckInCorrection(999n)).to.be.revertedWith(
        "Pengajuan koreksi tidak ditemukan"
      );

      // Check-in #1
      await networkHelpers.time.increaseTo(checkInOpenTime);
      await expect(contract.connect(officer).checkInTicket(1n)).to.emit(
        contract,
        "TicketCheckedIn"
      );
      // Scan ulang tiket Used ditolak
      await expect(contract.connect(officer).checkInTicket(1n)).to.be.revertedWith(
        "Tiket tidak berstatus aktif"
      );

      // Tolak reasonHash kosong
      await expect(
        contract.connect(officer).requestCheckInCorrection(1n, ZERO_BYTES32)
      ).to.be.revertedWith("Hash alasan wajib diisi");

      // Ajukan koreksi #1
      await expect(
        contract.connect(officer).requestCheckInCorrection(1n, REASON_HASH)
      ).to.emit(contract, "CorrectionRequested");

      // Tolak duplikat Pending
      await expect(
        contract.connect(officer).requestCheckInCorrection(1n, REASON_HASH)
      ).to.be.revertedWith("Sudah ada pengajuan koreksi yang menunggu");

      // Tolak petugas menyetujui sendiri
      await expect(contract.connect(officer).approveCheckInCorrection(1n)).to.be.revertedWith(
        "Hanya penyelenggara yang diizinkan"
      );

      // Organizer setujui koreksi #1
      await expect(contract.connect(organizer).approveCheckInCorrection(1n))
        .to.emit(contract, "CorrectionApproved");

      // Tidak bisa diproses ulang
      await expect(contract.connect(organizer).approveCheckInCorrection(1n)).to.be.revertedWith(
        "Pengajuan koreksi sudah diproses"
      );

      expect((await contract.verifyTicket(1n)).status).to.equal(TicketStatus.Active);
      expect((await contract.eventConfig()).correctionsUsed).to.equal(1n);

      // Check-in #2 & koreksi #2 (mencapai MAX_CORRECTIONS = 2)
      await contract.connect(officer).checkInTicket(1n);
      await contract.connect(officer).requestCheckInCorrection(1n, REASON_HASH);
      await contract.connect(organizer).approveCheckInCorrection(2n);
      expect((await contract.eventConfig()).correctionsUsed).to.equal(2n);

      // Check-in #3 -> koreksi ke-3 ditolak karena kuota koreksi habis
      await contract.connect(officer).checkInTicket(1n);
      await expect(
        contract.connect(officer).requestCheckInCorrection(1n, REASON_HASH)
      ).to.be.revertedWith("Kuota koreksi acara sudah habis");
    });

    it("menangani pengajuan Pending yang melewati 15 menit (gagal approve, sukses reject)", async function () {
      const { contract, organizer, officer, buyer1, checkInOpenTime } =
        await networkHelpers.loadFixture(deployFixture);

      await contract.setCheckInOfficer(officer.address, true);
      await contract.connect(buyer1).buyInitialTicket({ value: INITIAL_PRICE });

      await networkHelpers.time.increaseTo(checkInOpenTime);
      await contract.connect(officer).checkInTicket(1n);
      await contract.connect(officer).requestCheckInCorrection(1n, REASON_HASH);

      // Lewati 15 menit (901 detik)
      await networkHelpers.time.increase(901);

      await expect(contract.connect(organizer).approveCheckInCorrection(1n)).to.be.revertedWith(
        "Melewati batas waktu koreksi 15 menit"
      );

      // Tetap bisa ditolak untuk membersihkan penanda pengajuan aktif
      await expect(contract.connect(organizer).rejectCheckInCorrection(1n))
        .to.emit(contract, "CorrectionRejected");

      expect((await contract.verifyTicket(1n)).status).to.equal(TicketStatus.Used);

      // Pengajuan baru setelah 15 menit tetap ditolak
      await expect(
        contract.connect(officer).requestCheckInCorrection(1n, REASON_HASH)
      ).to.be.revertedWith("Melewati batas waktu koreksi 15 menit");
    });
  });

  // =========================================================================
  // 6. Pembatalan Acara, Refund, & Pencairan Dana
  // =========================================================================
  describe("6. Pembatalan, Refund, & Pencairan", function () {
    it("cancelEvent hanya sebelum checkInOpenTime; refund Active & Listed (pasca-resale) tepat initialPrice", async function () {
      const { contract, organizer, buyer1, buyer2, buyer3, checkInOpenTime } =
        await networkHelpers.loadFixture(deployFixture);

      await contract.connect(buyer1).buyInitialTicket({ value: INITIAL_PRICE });
      await contract.connect(buyer2).buyInitialTicket({ value: INITIAL_PRICE });
      await contract.connect(buyer1).listForResale(1n, MAX_RESALE_PRICE);
      await contract.connect(buyer3).buyResaleTicket(1n, { value: MAX_RESALE_PRICE }); // buyer3 bayar 0.15 ETH
      await contract.connect(buyer2).listForResale(2n, MAX_RESALE_PRICE); // tiket 2 status Listed

      await expect(contract.connect(organizer).cancelEvent())
        .to.emit(contract, "EventCancelled");

      // Cek refund tiket 1 (Active, hasil resale) -> terima initialPrice (0.1 ETH), bukan 0.15 ETH
      const b3Before = await ethers.provider.getBalance(buyer3.address);
      const tx1 = await contract.connect(buyer3).claimRefund(1n);
      const r1 = await tx1.wait();
      const b3After = await ethers.provider.getBalance(buyer3.address);
      expect(b3After - b3Before + r1.gasUsed * r1.gasPrice).to.equal(INITIAL_PRICE);
      expect((await contract.verifyTicket(1n)).status).to.equal(TicketStatus.Refunded);

      // Klaim ganda ditolak
      await expect(contract.connect(buyer3).claimRefund(1n)).to.be.revertedWith(
        "Tiket tidak memenuhi syarat refund"
      );

      // Cek refund tiket 2 (Listed) -> tetap bisa refund, resalePrice direset 0
      await expect(contract.connect(buyer2).claimRefund(2n))
        .to.emit(contract, "RefundClaimed");
      const info2 = await contract.verifyTicket(2n);
      expect(info2.status).to.equal(TicketStatus.Refunded);
      expect(info2.resalePrice).to.equal(0n);

      expect((await contract.eventConfig()).escrowBalance).to.equal(0n);
      await assertEscrowInvariant(contract);

      // Uji cancelEvent setelah checkInOpenTime ditolak
      const fresh = await deployFixture();
      await networkHelpers.time.increaseTo(fresh.checkInOpenTime);
      await expect(fresh.contract.connect(fresh.organizer).cancelEvent()).to.be.revertedWith(
        "Gerbang check-in sudah dibuka"
      );
      expect(checkInOpenTime).to.be.greaterThan(0n);
    });

    it("withdrawProceeds hanya 1x setelah eventStartTime, status acara tetap Active untuk check-in & koreksi", async function () {
      const { contract, organizer, officer, buyer1, buyer2, eventStartTime } =
        await networkHelpers.loadFixture(deployFixture);

      await contract.setCheckInOfficer(officer.address, true);
      await contract.connect(buyer1).buyInitialTicket({ value: INITIAL_PRICE });
      await contract.connect(buyer2).buyInitialTicket({ value: INITIAL_PRICE });

      // Sebelum eventStartTime ditolak
      await expect(contract.connect(organizer).withdrawProceeds()).to.be.revertedWith(
        "Acara belum dimulai"
      );

      await networkHelpers.time.increaseTo(eventStartTime);
      const orgBefore = await ethers.provider.getBalance(organizer.address);
      const tx = await contract.connect(organizer).withdrawProceeds();
      const rcpt = await tx.wait();
      const orgAfter = await ethers.provider.getBalance(organizer.address);

      expect(orgAfter - orgBefore + rcpt.gasUsed * rcpt.gasPrice).to.equal(INITIAL_PRICE * 2n);

      const cfg = await contract.eventConfig();
      expect(cfg.escrowBalance).to.equal(0n);
      expect(cfg.proceedsWithdrawn).to.equal(true);
      expect(cfg.eventStatus).to.equal(EventStatus.Active);
      await assertEscrowInvariant(contract);

      // Penarikan kedua ditolak
      await expect(contract.connect(organizer).withdrawProceeds()).to.be.revertedWith(
        "Dana acara sudah pernah dicairkan"
      );

      // Check-in & koreksi tetap berjalan setelah pencairan dana
      await expect(contract.connect(officer).checkInTicket(1n)).to.emit(
        contract,
        "TicketCheckedIn"
      );
      await contract.connect(officer).requestCheckInCorrection(1n, REASON_HASH);
      await expect(contract.connect(organizer).approveCheckInCorrection(1n)).to.emit(
        contract,
        "CorrectionApproved"
      );
    });

    it("withdrawProceeds aman saat escrowBalance == 0", async function () {
      const { contract, organizer, eventStartTime } =
        await networkHelpers.loadFixture(deployFixture);

      await networkHelpers.time.increaseTo(eventStartTime);
      await expect(contract.connect(organizer).withdrawProceeds())
        .to.emit(contract, "ProceedsWithdrawn");
      expect((await contract.eventConfig()).proceedsWithdrawn).to.equal(true);
    });
  });

  // =========================================================================
  // 7. Akses Publik, Penolakan ETH Nyasar, & Proteksi Reentrancy
  // =========================================================================
  describe("7. Keamanan & Akses Publik", function () {
    it("verifyTicket dan getTicketHistory dapat diakses akun publik mana pun", async function () {
      const { contract, buyer1, outsider } = await networkHelpers.loadFixture(deployFixture);

      await contract.connect(buyer1).buyInitialTicket({ value: INITIAL_PRICE });
      const info = await contract.connect(outsider).verifyTicket(1n);
      expect(info.owner).to.equal(buyer1.address);
      const history = await contract.connect(outsider).getTicketHistory(1n);
      expect(history.length).to.equal(1);
    });

    it("menolak transfer ETH langsung ke alamat kontrak (tanpa receive/fallback)", async function () {
      const { contract, buyer1 } = await networkHelpers.loadFixture(deployFixture);

      await expect(
        buyer1.sendTransaction({
          to: await contract.getAddress(),
          value: ethers.parseEther("0.01"),
        })
      ).to.revert(ethers);

      await assertEscrowInvariant(contract);
    });

    it("menahan serangan reentrancy pada claimRefund", async function () {
      const { contract, organizer, buyer1 } = await networkHelpers.loadFixture(deployFixture);
      const attacker = await ethers.deployContract("ReentrancyAttacker");
      await attacker.setTarget(await contract.getAddress());

      // Attacker & buyer1 beli tiket
      await attacker.buyInitial({ value: INITIAL_PRICE });
      await contract.connect(buyer1).buyInitialTicket({ value: INITIAL_PRICE });
      await contract.connect(organizer).cancelEvent();

      await attacker.attackRefund(1n);
      expect(await attacker.reentryAttempted()).to.equal(true);
      expect(await attacker.reentrySucceeded()).to.equal(false);

      // Dana buyer1 tetap aman di escrow
      expect((await contract.eventConfig()).escrowBalance).to.equal(INITIAL_PRICE);
      await assertEscrowInvariant(contract);
    });

    it("menahan serangan reentrancy pada buyResaleTicket (seller jahat)", async function () {
      const { contract, buyer1 } = await networkHelpers.loadFixture(deployFixture);
      const attacker = await ethers.deployContract("ReentrancyAttacker");
      await attacker.setTarget(await contract.getAddress());

      await attacker.buyInitial({ value: INITIAL_PRICE });
      await attacker.listTicket(1n, MAX_RESALE_PRICE);
      await attacker.prepareResaleAttack(1n);

      await contract.connect(buyer1).buyResaleTicket(1n, { value: MAX_RESALE_PRICE });
      expect(await attacker.reentryAttempted()).to.equal(true);
      expect(await attacker.reentrySucceeded()).to.equal(false);

      expect((await contract.verifyTicket(1n)).owner).to.equal(buyer1.address);
      await assertEscrowInvariant(contract);
    });

    it("menahan serangan reentrancy pada withdrawProceeds (organizer jahat)", async function () {
      const [, buyer1] = await ethers.getSigners();
      const now = BigInt(await networkHelpers.time.latest());
      const open = now + 3600n;
      const start = now + 7200n;

      const attacker = await ethers.deployContract("ReentrancyAttacker");
      await attacker.deployTarget(
        EVENT_ID,
        MAX_TICKETS,
        INITIAL_PRICE,
        MAX_RESALE_PRICE,
        open,
        start,
        MAX_CORRECTIONS
      );
      const targetAddr = await attacker.getFunction("target")();
      const target = await ethers.getContractAt("TicketChain", targetAddr);

      await target.connect(buyer1).buyInitialTicket({ value: INITIAL_PRICE });
      await networkHelpers.time.increaseTo(start);

      await attacker.attackWithdraw();
      expect(await attacker.reentryAttempted()).to.equal(true);
      expect(await attacker.reentrySucceeded()).to.equal(false);

      expect((await target.eventConfig()).proceedsWithdrawn).to.equal(true);
      await assertEscrowInvariant(target);
    });
  });
});
