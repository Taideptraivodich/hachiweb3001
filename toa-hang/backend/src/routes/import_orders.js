// toa-hang/backend/src/routes/import_orders.js
const express = require('express');
const multer = require('multer');
const XLSX = require('xlsx');
const { getDb, saveDb, dbGet, dbRun } = require('../sqlite');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

const text = (v) => String(v ?? '').trim();
const money = (v) => (typeof v === 'number' ? v : Number(text(v).replace(/[.,\s]/g, '')) || 0);
const qty = (v) => (typeof v === 'number' ? v : Number(text(v).replace(',', '.')) || 0);

// Đọc theo VỊ TRÍ cột của file xuất từ phần mềm cũ (dòng tiêu đề bị lệch nên bỏ qua):
// A mã đơn, B mã KH, C khách, D mã hàng, E mô tả, F hãng SX, G nhà CC, H ĐVT,
// I giá vốn, J đơn giá, K SL, L thành tiền, M tổng giá vốn, N ngày
function parseRows(rows) {
  const orders = new Map();
  const errors = [];
  rows.slice(1).forEach((r, i) => {
    if (r.every((v) => text(v) === '')) return;
    const line = i + 2;
    const maDon = text(r[0]).toUpperCase();
    const m = maDon.match(/^(\d{2})(\d{2})(\d{2})HC(\d+)$/);
    if (!m) return errors.push(`Dòng ${line}: mã đơn "${maDon}" không đúng dạng DDMMYYHCNN`);

    const donGia = money(r[9]);
    const soLuong = qty(r[10]);
    if (soLuong <= 0) return errors.push(`Dòng ${line}: số lượng không hợp lệ`);
    // Kiểm tra cột có đúng vị trí không, tránh import nhầm giá
    if (Math.abs(donGia * soLuong - money(r[11])) > 1) {
      return errors.push(`Dòng ${line}: thành tiền không bằng đơn giá x SL, kiểm tra lại thứ tự cột`);
    }

    if (!orders.has(maDon)) {
      const [, dd, mm, yy, seq] = m;
      orders.set(maDon, {
        maDon, maToa: `${seq.padStart(2, '0')}.${dd}${mm}${yy}`, ngay: `20${yy}-${mm}-${dd}`,
        maKh: text(r[1]), tenKh: text(r[2]), lines: [],
      });
    }
    const order = orders.get(maDon);
    if (order.maKh !== text(r[1])) return errors.push(`Dòng ${line}: đơn ${maDon} có 2 mã khách khác nhau`);
    order.lines.push({
      maHang: text(r[3]), moTa: text(r[4]), hsx: text(r[5]), ncc: text(r[6]), dvt: text(r[7]),
      giaVon: money(r[8]), donGia, soLuong,
    });
  });
  return { orders: [...orders.values()], errors };
}

router.post('/', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Chưa chọn file' });
    const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
    const { orders, errors } = parseRows(rows);
    // Có 1 lỗi là không import gì cả
    if (errors.length) return res.status(400).json({ error: errors.slice(0, 5).join(' · '), errors });
    if (!orders.length) return res.status(400).json({ error: 'File không có dữ liệu' });

    const db = await getDb();
    let added = 0, skipped = 0, lines = 0;
    for (const o of orders) {
      if (dbGet(db, `SELECT id FROM orders WHERE ma_don = $m`, { $m: o.maDon })) { skipped++; continue; }
      const toaUsed = dbGet(db, `SELECT id FROM orders WHERE ma_toa = $m`, { $m: o.maToa });
      const maToa = toaUsed ? o.maDon : o.maToa;
      const kh = dbGet(db, `SELECT dien_thoai, dia_chi FROM customer_cache WHERE ma_kh = $m`, { $m: o.maKh });
      const time = `${o.ngay} 00:00:00`;

      dbRun(db, `INSERT INTO orders (ma_toa,ma_don,ngay_tao,ma_kh,ten_kh,sdt,dia_chi,ghi_chu,trang_thai,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [maToa, o.maDon, o.ngay, o.maKh, o.tenKh, kh?.dien_thoai || '', kh?.dia_chi || '',
          '', 'Đã hoàn thành', time, time]);
      const { id } = dbGet(db, `SELECT id FROM orders WHERE ma_toa = $m`, { $m: maToa });

      o.lines.forEach((l, i) => {
        dbRun(db, `INSERT INTO order_details (order_id,ma_hang,ten_hang,ten_hang_hien_thi,hang_san_xuat,nha_cung_cap,dvt,gia_von,so_luong,don_gia_ban,sort_order)
          VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
          [id, l.maHang, l.moTa, l.moTa, l.hsx, l.ncc, l.dvt, l.giaVon, l.soLuong, l.donGia, i]);
        lines++;
      });
      added++;
    }
    saveDb(db);
    res.json({ success: true, added, skipped, lines });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.parseRows = parseRows;
module.exports = router;
