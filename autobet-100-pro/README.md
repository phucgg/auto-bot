# AutoBet-100-Pro

Chrome Extension (Manifest V3, Vanilla JS ES6, không cần build step) hỗ trợ quét bảng kèo Bet Builder, đối chiếu dữ liệu thống kê thực tế từ Sofascore, lọc kèo tần suất 90%–100%, ghép xiên 1 trận mục tiêu `1.70–2.00`, báo Telegram Bot và Auto-Pick trực tiếp trên giao diện nhà cái.

## Cấu trúc thư mục

- `manifest.json` — Cấu hình Manifest V3 (`storage`, `activeTab`, `scripting`, `alarms`, `host_permissions: <all_urls>`).
- `market-map.js` — Bảng ánh xạ `data-testid` giữa tên kèo tiếng Việt và mã DOM nhà cái.
- `content.js` — Kiểm tra phiếu cũ chống cộng dồn odds, quét bảng Bet Builder (xử lý lazy-load, accordion, tab con), thực thi Auto-Pick và hiển thị thanh trạng thái góc màn hình.
- `data-fetcher.js` — Lấy dữ liệu lịch sử 10 trận gần nhất, sân nhà/sân khách VĐQG, H2H, phạt góc, ngày nghỉ và danh sách vắng mặt từ Sofascore.
- `analyzer.js` — Tính tần suất thực tế `X/Y`, lọc bẫy sân nhà/sân khách & H2H, cấm trùng phạm vi/mâu thuẫn và chọn 1 tổ hợp tốt nhất trong khung `1.70–2.00`.
- `background.js` — Service Worker điều phối quét, tự quét định kỳ (`chrome.alarms`), gửi Telegram Bot (chống spam 60 phút) và Auto-Pick.
- `popup.html`, `popup.js`, `popup.css` — Giao diện Dark Mode để cấu hình Telegram, quét ngay, Auto-Pick và xem log.

## Cài đặt (Load Unpacked)

1. Mở `chrome://extensions/` trên Chrome.
2. Bật **Developer mode** (Chế độ dành cho nhà phát triển).
3. Bấm **Load unpacked** (Tải tiện ích đã giải nén) và chọn thư mục `autobet-100-pro/`.
4. Mở trang Bet Builder của trận đấu, mở popup **AutoBet-100-Pro**, cấu hình Telegram Bot Token & Chat ID (tùy chọn), rồi bấm **Quét Ngay**.

> Lưu ý: Nếu Sofascore trả HTTP 403 do bảo vệ anti-bot, hãy mở `https://www.sofascore.com` trên Chrome một lần để làm mới cookie trình duyệt rồi quét lại.
