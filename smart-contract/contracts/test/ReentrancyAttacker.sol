// SPDX-License-Identifier: MIT
pragma solidity ^0.8.34;

import "../TicketChain.sol";

/**
 * @title ReentrancyAttacker
 * @notice Kontrak bantu khusus pengujian otomatis untuk memastikan modifier nonReentrant
 *         menahan serangan reentrancy pada claimRefund, buyResaleTicket, dan withdrawProceeds.
 */
contract ReentrancyAttacker {
    enum Mode {
        None,
        Refund,
        Resale,
        Withdraw
    }

    TicketChain public target;
    Mode public mode;
    uint256 public targetTicketId;
    bool public reentryAttempted;
    bool public reentrySucceeded;

    function deployTarget(
        uint256 _eventId,
        uint256 _maxTickets,
        uint256 _initialPrice,
        uint256 _maxResalePrice,
        uint256 _checkInOpenTime,
        uint256 _eventStartTime,
        uint256 _maxCorrections
    ) external returns (address) {
        target = new TicketChain(
            _eventId,
            _maxTickets,
            _initialPrice,
            _maxResalePrice,
            _checkInOpenTime,
            _eventStartTime,
            _maxCorrections
        );
        return address(target);
    }

    function setTarget(address _target) external {
        target = TicketChain(_target);
    }

    function buyInitial() external payable {
        target.buyInitialTicket{value: msg.value}();
    }

    function listTicket(uint256 _ticketId, uint256 _price) external {
        target.listForResale(_ticketId, _price);
    }

    function attackRefund(uint256 _ticketId) external {
        mode = Mode.Refund;
        targetTicketId = _ticketId;
        reentryAttempted = false;
        reentrySucceeded = false;
        target.claimRefund(_ticketId);
    }

    function prepareResaleAttack(uint256 _ticketId) external {
        mode = Mode.Resale;
        targetTicketId = _ticketId;
        reentryAttempted = false;
        reentrySucceeded = false;
    }

    function attackWithdraw() external {
        mode = Mode.Withdraw;
        reentryAttempted = false;
        reentrySucceeded = false;
        target.withdrawProceeds();
    }

    receive() external payable {
        if (reentryAttempted || mode == Mode.None) {
            return;
        }
        reentryAttempted = true;

        if (mode == Mode.Refund) {
            (bool ok, ) = address(target).call(
                abi.encodeWithSelector(target.claimRefund.selector, targetTicketId)
            );
            reentrySucceeded = ok;
        } else if (mode == Mode.Resale) {
            (bool ok, ) = address(target).call{value: msg.value}(
                abi.encodeWithSelector(target.buyResaleTicket.selector, targetTicketId)
            );
            reentrySucceeded = ok;
        } else if (mode == Mode.Withdraw) {
            (bool ok, ) = address(target).call(
                abi.encodeWithSelector(target.withdrawProceeds.selector)
            );
            reentrySucceeded = ok;
        }
    }
}
