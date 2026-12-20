# MoneyMate cho iPhone

App SwiftUI native, yêu cầu iOS 26 trở lên. Thanh tab, toolbar, sheet và nút chính dùng Liquid Glass hệ thống. App dùng HTTP API của cùng backend Supabase với web để dùng chung RLS và các RPC ghi sổ. Swift giữ số tiền dưới dạng số nguyên, mã hóa số tiền trong payload bằng chuỗi và chỉ chuyển sang số thực để vẽ biểu đồ.

## Chạy trên staging

1. Mở `ios/MoneyMate.xcodeproj` bằng Xcode 26 trở lên.
2. Sao chép `Config/Local.example.xcconfig` thành `Config/Local.xcconfig`. Điền URL và **publishable key** của staging. Giữ ký pháp `https:/$()/` cho URL trong xcconfig.
3. Xác nhận staging đã áp dụng migration tương thích với web, bật Supabase Auth và có các Edge Function `media`, `admin`, `bank-webhook`. Cấu hình Cloudinary authenticated delivery ở phía server. Cấu hình Site URL/mẫu email Supabase trỏ đến web staging. Để thử liên kết email mở trực tiếp iOS bằng PKCE, thêm `com.moneymate.ios://auth/callback` vào danh sách redirect URLs của staging và đặt `MONEYMATE_NATIVE_EMAIL_LINKS = YES` trong cấu hình cục bộ. Xác nhận email phải được bật cho PKCE đăng ký.
4. Chọn scheme `MoneyMate` và một iPhone Simulator iOS 26+. Để thử trên iPhone thật, chọn Development Team và bundle ID đã đăng ký trong Xcode. Kiểm thử camera, Shortcuts và bảo vệ dữ liệu trên thiết bị thật.

Thiết lập dự án để trống cấu hình Supabase theo mặc định. Bản dựng không có cấu hình sẽ hiển thị lý do dừng ở màn đăng nhập. Máy khách chỉ dùng publishable key. Apple signing, TestFlight và endpoint production được quản lý riêng.

## Tạo IPA bằng GitHub Actions

Workflow [Release iOS IPA](../.github/workflows/release-ios.yml) chạy khi đẩy tag dạng `ios-vX.Y.Z`. Workflow dùng Xcode 26.3 để ký và xuất bản dựng Ad Hoc, rồi đính kèm `MoneyMate-ios-vX.Y.Z.ipa` vào GitHub Release nháp. Phiên bản hiển thị lấy từ tag và số bản dựng lấy từ số lần chạy workflow.

1. Dùng tài khoản thuộc **Apple Developer Program** để đăng ký App ID `com.moneymate.ios` và UDID của các iPhone sẽ cài app. Tạo chứng chỉ **Apple Distribution** và provisioning profile **Ad Hoc** cho App ID này, chọn đúng chứng chỉ và các thiết bị đã đăng ký. Xuất chứng chỉ cùng private key từ Keychain Access thành tệp `.p12` có mật khẩu.
2. Trong GitHub, vào **Settings → Secrets and variables → Actions**. Tạo ba repository secrets sau.

   | Secret | Giá trị |
   |---|---|
   | `IOS_DISTRIBUTION_P12_BASE64` | Kết quả `base64 -i distribution.p12 \| tr -d '\\n'` trên macOS. |
   | `IOS_DISTRIBUTION_P12_PASSWORD` | Mật khẩu của tệp `.p12`. |
   | `IOS_ADHOC_PROFILE_BASE64` | Kết quả `base64 -i MoneyMate.mobileprovision \| tr -d '\\n'` trên macOS. |

3. Trong tab **Variables**, tạo `IOS_SUPABASE_URL` với URL HTTPS của Supabase và `IOS_SUPABASE_PUBLISHABLE_KEY` với khóa công khai dạng `sb_publishable_…`. Workflow đưa hai giá trị công khai này vào bundle iOS.
4. Sau khi commit workflow và các tệp Xcode vào nhánh phát hành, tạo tag ở commit đó và đẩy tag lên GitHub.

   ```sh
   git tag -a ios-v0.1.0 -m 'MoneyMate iOS 0.1.0'
   git push origin ios-v0.1.0
   ```

5. Khi **Actions → Release iOS IPA** chạy thành công, dùng tài khoản có quyền ghi để tải IPA từ **Releases → bản nháp → Assets**. Dùng Apple Configurator để cài lên iPhone đã đăng ký chạy iOS 26 trở lên.

Giữ bản Ad Hoc ở trạng thái nháp vì provisioning profile trong IPA chứa danh sách UDID. Nếu workflow lỗi, sửa biến/secrets rồi chọn **Re-run jobs**. Dùng tag mới cho commit mới.

## Tạo IPA chưa ký bằng GitHub Actions

Workflow [Release unsigned iOS IPA](../.github/workflows/release-ios-unsigned.yml) dùng hai biến Supabase ở phần trên và chạy khi đẩy tag như `ios-unsigned-v0.1.0`. Tải trực tiếp `MoneyMate.ipa` từ mục **Assets** của bản phát hành mới nhất trên GitHub Releases. Để cài trên iPhone iOS 26 trở lên, ký phát triển IPA trên máy cá nhân bằng AltStore Classic và AltServer. Nếu cài trực tiếp từ mã nguồn, Xcode hỗ trợ chạy app với Apple ID miễn phí qua Personal Team.

## Kiểm tra

```sh
xcodebuild -project ios/MoneyMate.xcodeproj -scheme MoneyMate \
  -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build

xcodebuild -project ios/MoneyMate.xcodeproj -scheme MoneyMate \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  -parallel-testing-enabled NO test
```

Các bài test native dùng dữ liệu mẫu trong test target, gồm định dạng và phạm vi VND, ngày ghi sổ Việt Nam, chống mất chênh lệch khi chia lẻ, cách xác định thu chi và hàng đợi tách theo tài khoản. Các bài test này chạy độc lập với Supabase staging.

## Đối chiếu tính năng

| Khu vực | Hiện có trong mã native | Cần làm tiếp hoặc xác minh |
|---|---|---|
| Tài khoản và Liquid Glass | Email/mật khẩu, khôi phục phiên, Keychain, đăng ký, yêu cầu đặt lại mật khẩu, hồ sơ, avatar, chủ đề và Reset All | Có mã xử lý liên kết email PKCE khi staging đã bật redirect. Cần nghiệm thu đăng ký/đặt lại mật khẩu và còn xóa tài khoản trong app trước App Review. |
| Thu chi và kế hoạch | Tổng quan, lịch sử, ghi thu/chi, sửa/xóa qua RPC, ảnh minh chứng sau khi lưu, danh mục, báo cáo theo khoảng ngày và danh mục, xuất CSV, ngân sách, khoản chi dự kiến và chuyển thành thực chi | Đối chiếu số liệu web↔iOS trên cùng bộ dữ liệu, bổ sung tìm kiếm toàn bộ lịch sử và đối chiếu các biểu đồ web. |
| Ngân hàng | Mã Webhook, hướng dẫn Shortcuts, hộp thư, duyệt nhanh, sửa rồi duyệt, xử lý nhiều mục | Thử Shortcuts và dữ liệu ngân hàng trên thiết bị thật. |
| Chia tiền và công nợ | Lời mời, thành viên, tổng công nợ, chia đều/phần trăm/cố định từng món, duyệt/tranh chấp/hủy, đề nghị thanh toán và xác nhận | Kiểm thử staging nhiều tài khoản, số dư, phiên bản cũ, hủy/đảo các trạng thái đặc thù và link chia sẻ mở app. |
| Vay và trả nợ | Danh sách, dư nợ, liên kết trả nợ, chia sẻ khoản vay, xác nhận khoản trả, PIN và mật khẩu | Còn passkey native, ảnh minh chứng trong luồng vay, kiểm thử RLS và thu hồi grant trên staging. |
| Hóa đơn và check-in | Camera/thư viện, OCR trên thiết bị với Apple Vision, xem văn bản OCR và gợi ý ngày, tổng và dòng món, sửa tay, hóa đơn nhiều món, check-in riêng tư/nhóm, Cloudinary signed upload/view | Có điền nhanh từ ảnh vào thu chi/chia tiền. Cần đo OCR tiếng Việt và xác minh quyền, thử lại và dọn ảnh sau lỗi mất kết nối. |
| Thông báo và quản trị | Hộp thư, đánh dấu đã đọc, mở màn liên quan theo thông báo, badge, đăng ký Realtime theo người nhận, các danh sách quản trị, tài khoản, danh mục, thông báo và metadata nhật ký API | Cần kiểm thử Realtime trên staging. Còn bộ lọc/chi tiết nhật ký và ca thu hồi quyền. |
| Offline | Hàng đợi thu/chi và tạo khoản dự kiến được ghi nguyên tử theo tài khoản, khóa File Protection, retry giữ nguyên idempotency key, tải lại khi kết nối hoặc foreground | Còn hàng đợi ảnh, xung đột đa thiết bị và xác minh gửi lại sau mất phản hồi với Supabase staging. |

## Ca staging cần chạy để xác nhận tương đương web

1. Đăng nhập cùng tài khoản trên web và iOS. Ghi thu/chi từ hai phía. Mở lại app và đối chiếu danh mục, ngày ghi sổ, ngân sách và báo cáo.
2. Mất mạng sau thời điểm gửi RPC ghi chi, đóng app rồi mở lại và đồng bộ. Tra theo idempotency key để kiểm tra chỉ có một giao dịch.
3. Dùng 3 thành viên, 1 người ngoài nhóm và 1 tài khoản admin. Duyệt hóa đơn từng người trên cả hai client, thử người ngoài đọc lại bản ghi và URL ảnh sau khi thu hồi thành viên, rồi thanh toán công nợ một phần.
4. Thử khôi phục phiên, đặt lại mật khẩu, khóa sổ vay khi về nền, tách dữ liệu sau khi đổi tài khoản, camera bị từ chối và hóa đơn tiếng Việt có ảnh chất lượng thấp.
5. Dùng Shortcuts gửi hai lần cùng biến động. Chỉ một mục xuất hiện để duyệt, chỉ ghi sổ khi người dùng duyệt. Chạy thêm các ca ảnh hết hạn, webhook đổi mã, admin mất quyền và reset tài chính trên dữ liệu staging.

Checklist đầy đủ nằm trong `docs/IOS_NATIVE_CHECKLIST.md` của workspace.
