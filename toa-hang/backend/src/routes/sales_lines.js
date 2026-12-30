// toa-hang/backend/src/routes/sales_lines.js
const express = require('express');
const router = express.Router();
const { getDb, dbQuery, dbGet, vnNorm } = require('../sqlite');

// Gộp phiếu lập trên app và lịch sử import từ Excel.
// Dòng Excel trùng mã đơn + mã hàng với phiếu trên app thì bỏ qua để không đếm đôi.
const LINES = `
  WITH lines AS (
    SELECT COALESCE(NULLIF(o.ma_don,''), o.ma_toa) AS ma_don, o.ngay_tao AS ngay,
      d.ma_hang, d.hang_san_xuat AS hang_sx,
      COALESCE(NULLIF(d.ten_hang_hien_thi,''), d.ten_hang) AS mo_ta, d.dvt, d.so_luong,
      d.don_gia_ban AS don_gia, d.so_luong * d.don_gia_ban AS thanh_tien,
      o.ten_kh, o.ma_kh, d.gia_von, d.nha_cung_cap AS nha_cc, d.ghi_chu
    FROM order_details d JOIN orders o ON o.id = d.order_id
    WHERE o.trang_thai != 'Đã hủy'
    UNION ALL
    SELECT h.ngay_xuat,
      CASE WHEN h.ngay_xuat GLOB '[0-9][0-9][0-9][0-9][0-9][0-9]HC*'
        THEN '20' || substr(h.ngay_xuat,5,2) || '-' || substr(h.ngay_xuat,3,2) || '-' || substr(h.ngay_xuat,1,2)
        ELSE '' END,
      h.ma_hang, h.hang_sx, h.mo_ta, h.dvt, h.so_luong, h.don_gia, h.thanh_tien,
      h.ten_kh, h.ma_kh, h.gia_von, h.nha_cc, h.ghi_chu
    FROM sales_history h
    WHERE NOT EXISTS (
      SELECT 1 FROM order_details d JOIN orders o ON o.id = d.order_id
      WHERE d.ma_hang = h.ma_hang AND o.ma_don = h.ngay_xuat AND o.trang_thai != 'Đã hủy'
    )
  )`;

router.get('/', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(200, parseInt(req.query.limit) || 50);

    // Mỗi từ phải xuất hiện ở mã hàng, mô tả, khách hoặc nhà cung cấp
    const params = {};
    const conds = vnNorm(req.query.q || '').split(/\s+/).filter(Boolean).map((word, i) => {
      params[`$w${i}`] = `%${word}%`;
      return `vn_norm(COALESCE(ma_hang,'') || ' ' || COALESCE(mo_ta,'') || ' ' || COALESCE(ten_kh,'')
        || ' ' || COALESCE(ma_kh,'') || ' ' || COALESCE(nha_cc,'')) LIKE $w${i}`;
    });
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';

    const db = await getDb();
    const { total } = dbGet(db, `${LINES} SELECT COUNT(*) AS total FROM lines ${where}`, params);
    const data = dbQuery(db,
      `${LINES} SELECT * FROM lines ${where} ORDER BY ngay DESC, ma_don DESC LIMIT $limit OFFSET $offset`,
      { ...params, $limit: limit, $offset: (page - 1) * limit });
    db.close();
    res.json({ data, total });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
