// SPDX-License-Identifier: MIT
pragma solidity ^0.8.34;

/**
 * @title TicketChain
 * @notice Tiket Digital Terverifikasi dengan Batas Harga Jual Kembali (MVP: 1 acara per kontrak).
 * @dev Diimplementasikan sesuai rancangan LK02 revisi kelompok FourthChain.
 *      Standalone (tanpa import eksternal) agar siap dikompilasi di Remix IDE maupun toolchain lokal.
 */
contract TicketChain {
    // =========================================================================
    // Enumerasi
    // =========================================================================

    enum EventStatus {
        Active,
        Closed,
        Cancelled
    }

    enum TicketStatus {
        Active,
        Listed,
        Used,
        Refunded
    }

    enum CorrectionStatus {
        Pending,
        Approved,
        Rejected
    }

    // =========================================================================
    // Struct
    // =========================================================================

    struct EventConfig {
        uint256 eventId;
        address organizer;
        uint256 maxTickets;
        uint256 soldCount;
        uint256 initialPrice;
        uint256 maxResalePrice;
        uint256 checkInOpenTime;
        uint256 eventStartTime;
        uint256 escrowBalance;
        uint256 maxCorrections;
        uint256 correctionsUsed;
        bool proceedsWithdrawn;
        EventStatus eventStatus;
    }

    struct Ticket {
        uint256 ticketId;
        address owner;
        TicketStatus status;
        uint256 resalePrice;
        uint256 checkedInAt;
    }

    struct OwnershipRecord {
        address from;
        address to;
        uint256 actualPrice;
        uint256 timestamp;
    }

    struct CorrectionRequest {
        uint256 requestId;
        uint256 ticketId;
        address requestedBy;
        bytes32 reasonHash;
        uint256 requestedAt;
        address decidedBy;
        CorrectionStatus status;
    }

    // =========================================================================
    // State Variables (Visibilitas sesuai Diagram Kelas LK02)
    // =========================================================================

    uint256 public constant CORRECTION_WINDOW = 900; // 15 menit (detik)
    // Disimpan private dengan getter eksplisit agar bebas Stack too deep pada compiler default Remix (optimizer OFF)
    EventConfig private _eventConfig;
    uint256 public nextCorrectionId = 1;

    mapping(uint256 => Ticket) private tickets;
    mapping(uint256 => OwnershipRecord[]) private ticketHistory;
    mapping(address => bool) private authorizedOfficers;
    mapping(address => bool) private hasActiveTicket;
    mapping(uint256 => CorrectionRequest) private correctionRequests;
    mapping(uint256 => uint256) private activeCorrectionForTicket;
    bool private reentrancyLock;

    // =========================================================================
    // Events (Event 1 - 14 LK02)
    // =========================================================================

    event EventCreated(
        uint256 indexed eventId,
        address indexed organizer,
        uint256 maxTickets,
        uint256 initialPrice,
        uint256 maxResalePrice,
        uint256 checkInOpenTime,
        uint256 eventStartTime,
        uint256 maxCorrections
    );

    event EventClosedBeforeSale(uint256 indexed eventId, uint256 timestamp);

    event EventCancelled(uint256 indexed eventId, uint256 timestamp);

    event OfficerStatusUpdated(address indexed officer, bool isActive);

    event TicketPurchased(
        uint256 indexed ticketId,
        address indexed buyer,
        uint256 price,
        uint256 timestamp
    );

    event TicketListedForResale(
        uint256 indexed ticketId,
        address indexed seller,
        uint256 resalePrice
    );

    event ResaleListingCancelled(
        uint256 indexed ticketId,
        address indexed owner
    );

    event TicketResold(
        uint256 indexed ticketId,
        address indexed seller,
        address indexed buyer,
        uint256 actualPrice,
        uint256 timestamp
    );

    event TicketCheckedIn(
        uint256 indexed ticketId,
        address indexed officer,
        uint256 timestamp
    );

    event CorrectionRequested(
        uint256 indexed requestId,
        uint256 indexed ticketId,
        address indexed officer,
        bytes32 reasonHash,
        uint256 timestamp
    );

    event CorrectionApproved(
        uint256 indexed requestId,
        uint256 indexed ticketId,
        address indexed organizer,
        uint256 timestamp
    );

    event CorrectionRejected(
        uint256 indexed requestId,
        uint256 indexed ticketId,
        address indexed organizer,
        uint256 timestamp
    );

    event RefundClaimed(
        uint256 indexed ticketId,
        address indexed owner,
        uint256 amount,
        uint256 timestamp
    );

    event ProceedsWithdrawn(
        uint256 indexed eventId,
        address indexed organizer,
        uint256 amount,
        uint256 timestamp
    );

    // =========================================================================
    // Modifiers (Modifier 1 - 11 LK02)
    // =========================================================================

    modifier onlyOrganizer() {
        require(msg.sender == _eventConfig.organizer, "Hanya penyelenggara yang diizinkan");
        _;
    }

    modifier onlyAuthorizedOfficer() {
        require(authorizedOfficers[msg.sender], "Hanya petugas resmi yang diizinkan");
        _;
    }

    modifier onlyTicketOwner(uint256 _ticketId) {
        require(tickets[_ticketId].owner == msg.sender, "Bukan pemilik sah tiket");
        _;
    }

    modifier ticketExists(uint256 _ticketId) {
        require(
            _ticketId >= 1 && _ticketId <= _eventConfig.soldCount,
            "Tiket tidak ditemukan"
        );
        _;
    }

    modifier eventIsActive() {
        require(_eventConfig.eventStatus == EventStatus.Active, "Acara tidak aktif");
        _;
    }

    modifier eventIsCancelled() {
        require(
            _eventConfig.eventStatus == EventStatus.Cancelled,
            "Acara belum dibatalkan"
        );
        _;
    }

    modifier beforeEventStart() {
        require(
            block.timestamp < _eventConfig.eventStartTime,
            "Acara sudah dimulai"
        );
        _;
    }

    modifier afterEventStart() {
        require(
            block.timestamp >= _eventConfig.eventStartTime,
            "Acara belum dimulai"
        );
        _;
    }

    modifier beforeCheckInOpen() {
        require(
            block.timestamp < _eventConfig.checkInOpenTime,
            "Gerbang check-in sudah dibuka"
        );
        _;
    }

    modifier afterCheckInOpen() {
        require(
            block.timestamp >= _eventConfig.checkInOpenTime,
            "Gerbang check-in belum dibuka"
        );
        _;
    }

    modifier nonReentrant() {
        require(!reentrancyLock, "Reentrancy terdeteksi");
        reentrancyLock = true;
        _;
        reentrancyLock = false;
    }

    // =========================================================================
    // Fungsi (Fungsi 1 - 16 LK02)
    // =========================================================================

    /**
     * @notice 1. Menginisialisasi kontrak acara dan mengunci seluruh aturan acara.
     */
    constructor(
        uint256 _eventId,
        uint256 _maxTickets,
        uint256 _initialPrice,
        uint256 _maxResalePrice,
        uint256 _checkInOpenTime,
        uint256 _eventStartTime,
        uint256 _maxCorrections
    ) {
        require(_eventId > 0, "ID acara harus lebih dari 0");
        require(_maxTickets > 0, "Kuota tiket harus lebih dari 0");
        require(_initialPrice > 0, "Harga awal harus lebih dari 0");
        require(
            _maxResalePrice >= _initialPrice,
            "Batas harga jual kembali harus >= harga awal"
        );
        require(
            _checkInOpenTime > block.timestamp,
            "Waktu buka check-in harus di masa depan"
        );
        require(
            _eventStartTime >= _checkInOpenTime,
            "Waktu mulai acara harus >= waktu buka check-in"
        );

        _eventConfig.eventId = _eventId;
        _eventConfig.organizer = msg.sender;
        _eventConfig.maxTickets = _maxTickets;
        _eventConfig.initialPrice = _initialPrice;
        _eventConfig.maxResalePrice = _maxResalePrice;
        _eventConfig.checkInOpenTime = _checkInOpenTime;
        _eventConfig.eventStartTime = _eventStartTime;
        _eventConfig.maxCorrections = _maxCorrections;
        _eventConfig.eventStatus = EventStatus.Active;

        emit EventCreated(
            _eventConfig.eventId,
            _eventConfig.organizer,
            _eventConfig.maxTickets,
            _eventConfig.initialPrice,
            _eventConfig.maxResalePrice,
            _eventConfig.checkInOpenTime,
            _eventConfig.eventStartTime,
            _eventConfig.maxCorrections
        );
    }

    /**
     * @notice 2. Mendaftarkan atau menonaktifkan akun petugas pintu masuk.
     *         Tetap dapat dijalankan selama acara Active (termasuk setelah acara dimulai).
     */
    function setCheckInOfficer(address _officer, bool _isActive)
        external
        onlyOrganizer
        eventIsActive
    {
        require(_officer != address(0), "Alamat petugas tidak valid");
        require(
            _officer != _eventConfig.organizer,
            "Penyelenggara tidak boleh menjadi petugas"
        );

        authorizedOfficers[_officer] = _isActive;
        emit OfficerStatusUpdated(_officer, _isActive);
    }

    /**
     * @notice 3. Menutup acara karena salah pengaturan sebelum ada tiket terjual.
     */
    function closeEventBeforeSale()
        external
        onlyOrganizer
        eventIsActive
        beforeEventStart
    {
        require(
            _eventConfig.soldCount == 0,
            "Tidak dapat menutup acara setelah ada tiket terjual"
        );

        _eventConfig.eventStatus = EventStatus.Closed;
        emit EventClosedBeforeSale(_eventConfig.eventId, block.timestamp);
    }

    /**
     * @notice 4. Membeli tiket awal sesuai harga resmi. Dana ditahan di escrow.
     */
    function buyInitialTicket()
        external
        payable
        eventIsActive
        beforeCheckInOpen
    {
        require(
            _eventConfig.soldCount < _eventConfig.maxTickets,
            "Kuota tiket sudah habis"
        );
        require(
            !hasActiveTicket[msg.sender],
            "Satu wallet hanya boleh memiliki 1 tiket aktif"
        );
        require(
            msg.value == _eventConfig.initialPrice,
            "Nominal pembayaran tidak sesuai harga awal"
        );

        uint256 ticketId = ++_eventConfig.soldCount;
        _eventConfig.escrowBalance += msg.value;

        tickets[ticketId] = Ticket({
            ticketId: ticketId,
            owner: msg.sender,
            status: TicketStatus.Active,
            resalePrice: 0,
            checkedInAt: 0
        });

        hasActiveTicket[msg.sender] = true;

        ticketHistory[ticketId].push(
            OwnershipRecord({
                from: address(0),
                to: msg.sender,
                actualPrice: msg.value,
                timestamp: block.timestamp
            })
        );

        emit TicketPurchased(ticketId, msg.sender, msg.value, block.timestamp);
    }

    /**
     * @notice 5. Menawarkan tiket aktif ke jalur jual kembali resmi dalam batas harga.
     */
    function listForResale(uint256 _ticketId, uint256 _price)
        external
        ticketExists(_ticketId)
        onlyTicketOwner(_ticketId)
        eventIsActive
        beforeCheckInOpen
    {
        Ticket storage ticket = tickets[_ticketId];
        require(
            ticket.status == TicketStatus.Active,
            "Hanya tiket aktif yang dapat ditawarkan"
        );
        require(
            _price > 0 && _price <= _eventConfig.maxResalePrice,
            "Harga jual kembali tidak valid"
        );

        ticket.status = TicketStatus.Listed;
        ticket.resalePrice = _price;

        emit TicketListedForResale(_ticketId, msg.sender, _price);
    }

    /**
     * @notice 6. Membatalkan penawaran jual kembali sebelum tiket laku.
     */
    function cancelResaleListing(uint256 _ticketId)
        external
        ticketExists(_ticketId)
        onlyTicketOwner(_ticketId)
        eventIsActive
    {
        Ticket storage ticket = tickets[_ticketId];
        require(
            ticket.status == TicketStatus.Listed,
            "Tiket tidak sedang ditawarkan"
        );

        ticket.resalePrice = 0;
        ticket.status = TicketStatus.Active;

        emit ResaleListingCancelled(_ticketId, msg.sender);
    }

    /**
     * @notice 7. Membeli tiket jual kembali secara serentak (atomic).
     *         Pembayaran langsung diteruskan ke penjual tanpa mengubah escrowBalance.
     */
    function buyResaleTicket(uint256 _ticketId)
        external
        payable
        nonReentrant
        ticketExists(_ticketId)
        eventIsActive
        beforeCheckInOpen
    {
        Ticket storage ticket = tickets[_ticketId];
        require(
            ticket.status == TicketStatus.Listed,
            "Tiket tidak sedang dijual kembali"
        );

        address seller = ticket.owner;
        require(msg.sender != seller, "Tidak dapat membeli tiket sendiri");
        require(
            !hasActiveTicket[msg.sender],
            "Satu wallet hanya boleh memiliki 1 tiket aktif"
        );
        require(
            msg.value == ticket.resalePrice,
            "Nominal pembayaran tidak sesuai harga penawaran"
        );

        // Checks-Effects-Interactions
        ticket.owner = msg.sender;
        ticket.status = TicketStatus.Active;
        ticket.resalePrice = 0;
        hasActiveTicket[seller] = false;
        hasActiveTicket[msg.sender] = true;

        ticketHistory[_ticketId].push(
            OwnershipRecord({
                from: seller,
                to: msg.sender,
                actualPrice: msg.value,
                timestamp: block.timestamp
            })
        );

        (bool ok, ) = payable(seller).call{value: msg.value}("");
        require(ok, "Transfer pembayaran ke penjual gagal");

        emit TicketResold(
            _ticketId,
            seller,
            msg.sender,
            msg.value,
            block.timestamp
        );
    }

    /**
     * @notice 8. Memindai tiket aktif di pintu masuk dan menandainya Used.
     */
    function checkInTicket(uint256 _ticketId)
        external
        onlyAuthorizedOfficer
        ticketExists(_ticketId)
        eventIsActive
        afterCheckInOpen
    {
        Ticket storage ticket = tickets[_ticketId];
        require(
            ticket.status == TicketStatus.Active,
            "Tiket tidak berstatus aktif"
        );

        ticket.status = TicketStatus.Used;
        ticket.checkedInAt = block.timestamp;

        emit TicketCheckedIn(_ticketId, msg.sender, block.timestamp);
    }

    /**
     * @notice 9. Petugas mengajukan koreksi kesalahan pemindaian menggunakan hash alasan off-chain.
     */
    function requestCheckInCorrection(uint256 _ticketId, bytes32 _reasonHash)
        external
        onlyAuthorizedOfficer
        ticketExists(_ticketId)
        eventIsActive
    {
        Ticket storage ticket = tickets[_ticketId];
        require(
            ticket.status == TicketStatus.Used,
            "Hanya tiket berstatus Used yang dapat dikoreksi"
        );
        require(
            block.timestamp <= ticket.checkedInAt + CORRECTION_WINDOW,
            "Melewati batas waktu koreksi 15 menit"
        );
        require(
            _eventConfig.correctionsUsed < _eventConfig.maxCorrections,
            "Kuota koreksi acara sudah habis"
        );
        require(_reasonHash != bytes32(0), "Hash alasan wajib diisi");
        require(
            activeCorrectionForTicket[_ticketId] == 0,
            "Sudah ada pengajuan koreksi yang menunggu"
        );

        uint256 requestId = nextCorrectionId++;
        correctionRequests[requestId] = CorrectionRequest({
            requestId: requestId,
            ticketId: _ticketId,
            requestedBy: msg.sender,
            reasonHash: _reasonHash,
            requestedAt: block.timestamp,
            decidedBy: address(0),
            status: CorrectionStatus.Pending
        });

        activeCorrectionForTicket[_ticketId] = requestId;

        emit CorrectionRequested(
            requestId,
            _ticketId,
            msg.sender,
            _reasonHash,
            block.timestamp
        );
    }

    /**
     * @notice 10. Penyelenggara menyetujui pengajuan koreksi pemindaian (persetujuan ganda).
     */
    function approveCheckInCorrection(uint256 _requestId)
        external
        onlyOrganizer
        eventIsActive
    {
        CorrectionRequest storage req = correctionRequests[_requestId];
        require(req.requestId != 0, "Pengajuan koreksi tidak ditemukan");
        require(
            req.status == CorrectionStatus.Pending,
            "Pengajuan koreksi sudah diproses"
        );

        Ticket storage ticket = tickets[req.ticketId];
        require(
            ticket.status == TicketStatus.Used,
            "Tiket sudah tidak berstatus Used"
        );
        require(
            block.timestamp <= ticket.checkedInAt + CORRECTION_WINDOW,
            "Melewati batas waktu koreksi 15 menit"
        );
        require(
            _eventConfig.correctionsUsed < _eventConfig.maxCorrections,
            "Kuota koreksi acara sudah habis"
        );

        req.status = CorrectionStatus.Approved;
        req.decidedBy = msg.sender;
        _eventConfig.correctionsUsed += 1;
        ticket.status = TicketStatus.Active;
        ticket.checkedInAt = 0;
        activeCorrectionForTicket[req.ticketId] = 0;

        emit CorrectionApproved(
            _requestId,
            req.ticketId,
            msg.sender,
            block.timestamp
        );
    }

    /**
     * @notice 11. Penyelenggara menolak pengajuan koreksi pemindaian (termasuk yang lewat 15 menit).
     */
    function rejectCheckInCorrection(uint256 _requestId)
        external
        onlyOrganizer
        eventIsActive
    {
        CorrectionRequest storage req = correctionRequests[_requestId];
        require(req.requestId != 0, "Pengajuan koreksi tidak ditemukan");
        require(
            req.status == CorrectionStatus.Pending,
            "Pengajuan koreksi sudah diproses"
        );

        req.status = CorrectionStatus.Rejected;
        req.decidedBy = msg.sender;
        activeCorrectionForTicket[req.ticketId] = 0;

        emit CorrectionRejected(
            _requestId,
            req.ticketId,
            msg.sender,
            block.timestamp
        );
    }

    /**
     * @notice 12. Penyelenggara membatalkan acara sebelum gerbang check-in dibuka.
     */
    function cancelEvent()
        external
        onlyOrganizer
        eventIsActive
        beforeCheckInOpen
    {
        _eventConfig.eventStatus = EventStatus.Cancelled;
        emit EventCancelled(_eventConfig.eventId, block.timestamp);
    }

    /**
     * @notice 13. Pemilik tiket sah mengambil kembali dana sebesar initialPrice saat acara dibatalkan.
     */
    function claimRefund(uint256 _ticketId)
        external
        nonReentrant
        ticketExists(_ticketId)
        onlyTicketOwner(_ticketId)
        eventIsCancelled
    {
        Ticket storage ticket = tickets[_ticketId];
        require(
            ticket.status == TicketStatus.Active ||
                ticket.status == TicketStatus.Listed,
            "Tiket tidak memenuhi syarat refund"
        );

        uint256 refundAmount = _eventConfig.initialPrice;

        // Checks-Effects-Interactions
        ticket.status = TicketStatus.Refunded;
        ticket.resalePrice = 0;
        hasActiveTicket[msg.sender] = false;
        _eventConfig.escrowBalance -= refundAmount;

        (bool ok, ) = payable(msg.sender).call{value: refundAmount}("");
        require(ok, "Transfer refund gagal");

        emit RefundClaimed(_ticketId, msg.sender, refundAmount, block.timestamp);
    }

    /**
     * @notice 14. Penyelenggara mencairkan dana escrow satu kali setelah acara dimulai.
     *         Status acara tetap Active agar check-in dan koreksi tetap berjalan.
     */
    function withdrawProceeds()
        external
        onlyOrganizer
        nonReentrant
        eventIsActive
        afterEventStart
    {
        require(
            !_eventConfig.proceedsWithdrawn,
            "Dana acara sudah pernah dicairkan"
        );

        uint256 amount = _eventConfig.escrowBalance;

        // Checks-Effects-Interactions
        _eventConfig.escrowBalance = 0;
        _eventConfig.proceedsWithdrawn = true;

        if (amount > 0) {
            (bool ok, ) = payable(_eventConfig.organizer).call{value: amount}("");
            require(ok, "Transfer dana acara gagal");
        }

        emit ProceedsWithdrawn(
            _eventConfig.eventId,
            _eventConfig.organizer,
            amount,
            block.timestamp
        );
    }

    /**
     * @notice 15. Memeriksa keaslian dan status terkini tiket (akses publik, read-only).
     */
    function verifyTicket(uint256 _ticketId)
        external
        view
        ticketExists(_ticketId)
        returns (
            address owner,
            TicketStatus status,
            uint256 resalePrice,
            uint256 maxResalePrice,
            EventStatus eventStatus
        )
    {
        Ticket storage ticket = tickets[_ticketId];
        return (
            ticket.owner,
            ticket.status,
            ticket.resalePrice,
            _eventConfig.maxResalePrice,
            _eventConfig.eventStatus
        );
    }

    /**
     * @notice 16. Mengambil riwayat perpindahan kepemilikan dan harga aktual tiket (akses publik, read-only).
     */
    function getTicketHistory(uint256 _ticketId)
        external
        view
        ticketExists(_ticketId)
        returns (OwnershipRecord[] memory)
    {
        return ticketHistory[_ticketId];
    }

    /**
     * @notice Mengembalikan seluruh konfigurasi dan status terkini acara.
     */
    function eventConfig() external view returns (EventConfig memory) {
        return _eventConfig;
    }

    // Tidak disediakan receive() maupun fallback() agar ETH nyasar di luar fungsi resmi otomatis ditolak
    // dan invarian address(this).balance == eventConfig.escrowBalance selalu terjaga.
}
