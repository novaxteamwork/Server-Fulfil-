import test from 'node:test';
import assert from 'node:assert/strict';
import { maDon, roi, fmtRoi, monthOf, driveId, normalizeField, parseDateInput, dateInTz, lookupCost } from '../../server/logic.js';
import { findTracking, findBuyerId, findEarning, findOrderId } from '../../server/pdf.js';

test('Mã đơn = F&"_"&SUBSTITUTE(G,"_","")&"_"&TEXT(C,"DDMMYY")', () => {
  assert.equal(maDon('FD23', 'user_abc_123', '2026-12-01'), 'FD23_userabc123_011226');
  assert.equal(maDon('FD01', 'vintage__val', '2026-01-09'), 'FD01_vintageval_090126');
  assert.equal(maDon('FD01', '', '2026-12-01'), '');
  assert.equal(maDon('', 'abc', '2026-12-01'), '');
  assert.equal(maDon('FD01', 'abc', null), '');
});
test('ROI = (L-M)/M, trống khi Cost trống/0', () => {
  assert.equal(fmtRoi(roi(28.8, 11.99)), '140.20%');
  assert.equal(roi(10, 0), null); assert.equal(roi(10, null), null); assert.equal(roi(null, 5), null);
});
test('Month từ Date', () => { assert.equal(monthOf('2026-12-01'), 12); assert.equal(monthOf(''), null); });
test('REGEXEXTRACT [-\\w]{25,}', () => {
  assert.equal(driveId('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view?usp=sharing'), '1AbCdEfGhIjKlMnOpQrStUvWxYz012345');
  assert.equal(driveId('https://drive.google.com/open?id=1Zz_-yyyyyyyyyyyyyyyyyyyyyyyy'), '1Zz_-yyyyyyyyyyyyyyyyyyyyyyyy');
  assert.equal(driveId('https://example.com/a.png'), null);
});
test('Chuẩn hoá: tracking giữ số 0 đầu, SL nguyên dương, ngày DD/MM/YYYY', () => {
  assert.equal(normalizeField('tracking', '0042 1234 5678'), '004212345678');
  assert.equal(typeof normalizeField('tracking', '9400111899223344556677'), 'string');
  assert.equal(normalizeField('qty', '3'), 3);
  assert.throws(() => normalizeField('qty', '0')); assert.throws(() => normalizeField('qty', '1.5'));
  assert.equal(normalizeField('date', '01/12/2026'), '2026-12-01');
  assert.throws(() => normalizeField('date', '31/02/2026'));
  assert.equal(normalizeField('earning', '$28.80'), 28.8);
  assert.throws(() => normalizeField('roi', '1'));
  assert.equal(parseDateInput('2026-12-01'), '2026-12-01');
});
test('Ngày theo múi giờ Asia/Ho_Chi_Minh', () => {
  assert.equal(dateInTz(new Date('2026-11-30T18:30:00Z'), 'Asia/Ho_Chi_Minh'), '2026-12-01');
  assert.equal(dateInTz(new Date('2026-11-30T16:30:00Z'), 'Asia/Ho_Chi_Minh'), '2026-11-30');
});
test('Tra Cost: ưu tiên size cụ thể, cộng phụ phí, không bịa giá', () => {
  const rules = [{ ff: 'Pressify', type: 'Sweatshirt', size: '', base: 14, addons: { design_ms: 2 } }, { ff: 'Pressify', type: 'Sweatshirt', size: '2XL', base: 16, addons: {} }];
  assert.equal(lookupCost({ ff: 'Pressify', type: 'Sweatshirt', size: 'L', design_ms: 'x' }, rules), 16);
  assert.equal(lookupCost({ ff: 'Pressify', type: 'Sweatshirt', size: '2XL' }, rules), 16);
  assert.equal(lookupCost({ ff: 'DTG,OP', type: 'Sweatshirt', size: 'L' }, rules), null);
});
test('Trích xuất email/PDF', () => {
  assert.equal(findTracking('USPS TRACKING # EP\n9400 1118 9922 3344 5566 77'), '9400111899223344556677');
  assert.equal(findTracking('1Z999AA10123456784'), '1Z999AA10123456784');
  assert.equal(findBuyerId('Buyer: @user_abc_123'), 'user_abc_123');
  assert.equal(findBuyerId('Ship to: Jane Doe'), ''); // không suy ra từ tên người nhận
  assert.equal(findEarning('Your earnings: $28.80'), 28.8);
  assert.equal(findEarning('Sold for $36.00'), null); // không nhầm giá bán gộp
  assert.equal(findOrderId('Order ID: 64f1a2b3c4d5e6f708192a3b'), '64f1a2b3c4d5e6f708192a3b');
});

test('Email Poshmark thật (đã ẩn danh): buyer, tracking, earning, order, ngày email gốc', async () => {
  const { findTrackingInEmail, findForwardedDate } = await import('../../server/pdf.js');
  const body = `Begin forwarded message: From: Poshmark <orders@poshmark.com> Subject: Here is your shipping label for "Demo Tee" Date: Aug 19, 2026 at 6:15 AM To: seller@icloud.example View Order Hi Demo! Here is your pre-paid, pre-addressed shipping label. @jane_doe_99 can't wait to receive it. Size: L Price: $21.00 $21.00 Your Earnings (minus fee and taxes) $16.80 Packaging Reminder: Avoid a $5 USPS fee ... Buyer Jane Doe @jane_doe_99 Order Date August 18, 2026 Order ID 6a84f217383e6077a411d513 Tracking Number 9400000000000000000011 Item Price`;
  assert.equal(findBuyerId(body), 'jane_doe_99');
  assert.equal(findTrackingInEmail(body), '9400000000000000000011');
  assert.equal(findEarning(body), 16.8);
  assert.equal(findOrderId(body), '6a84f217383e6077a411d513');
  assert.equal(findForwardedDate(body), '2026-08-19');
  assert.equal(findForwardedDate('Hello Date: Aug 19, 2026'), ''); // không phải email chuyển tiếp
});

test('Tách email nhiều đơn thành từng khối', async () => {
  const { parseEmailOrders } = await import('../../server/pdf.js');
  const body = 'Hi! Your labels. Order Number aaaa00000000000000000001 Buyer Ann A @ann_a1 Order Date December 22, 2026 Tracking Number 9400000000000000000022 Tee Size: L $70.00 Your Earnings (minus fee and taxes) $56.00 Tax $4 ' +
    'Order Number aaaa00000000000000000002 Buyer Bo B @bo.b Order Date December 22, 2026 Tracking Number 9400000000000000000033 Tee Size: M $30.00 Your Earnings (minus fee and taxes) $24.00';
  assert.deepEqual(parseEmailOrders(body), [
    { orderId: 'aaaa00000000000000000001', buyerId: 'ann_a1', tracking: '9400000000000000000022', earning: 56, orderDate: '2026-12-22', items: [{ title: 'Tee', size: 'L' }] },
    { orderId: 'aaaa00000000000000000002', buyerId: 'bo.b', tracking: '9400000000000000000033', earning: 24, orderDate: '2026-12-22', items: [{ title: 'Tee', size: 'M' }] },
  ]);
});
