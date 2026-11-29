/**
 * auto_api.js — API riêng cho tự động hoá (n8n / bot).
 * Đặt tại: toa-hang/backend/src/routes/auto_api.js
 *
 * Xác thực: header  X-API-Key: <AUTO_API_KEY trong .env>
 * (Không dùng JWT của người dùng, nên không đụng tới đăng nhập hiện có.)
 *
 * Endpoint:
 *   GET  /api/auto/customers                  danh sách khách (toàn bộ)
 *   GET  /api/auto/items                      danh sách hàng (gộp theo mã) + NSX hay dùng
 *   GET  /api/auto/codes                      mã hợp lệ ngoài kho MISA (lịch sử bán + mã ngoài NCC)
 *   GET  /api/auto/history/by-customer/:ma_kh lịch sử bán theo khách
 *   GET  /api/auto/orders/:ma_toa/image       ảnh PNG phiếu xuất (cần puppeteer)
 *   *    /api/auto/orders/...                 dùng lại router orders hiện có (tạo/xem/xoá đơn)
 */
const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { getDb, dbQuery, dbGet } = require("../sqlite");

const router = express.Router();

// ─── Xác thực bằng API key ────────────────────────────────────────────────────
function requireAutoKey(req, res, next) {
  const expected = process.env.AUTO_API_KEY || "";
  if (!expected) {
    return res
      .status(503)
      .json({ error: "AUTO_API_KEY chưa được cấu hình trong .env" });
  }
  const got = String(req.headers["x-api-key"] || "");
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
  if (!ok) {
    console.warn("⚠️ /api/auto: sai API key từ", req.ip);
    return res.status(401).json({ error: "Sai hoặc thiếu X-API-Key" });
  }
  next();
}
router.use(requireAutoKey);
router.use(require("./auto_learn"));

// ─── Khách hàng ───────────────────────────────────────────────────────────────
router.get("/customers", async (req, res) => {
  try {
    const db = await getDb();
    const rows = dbQuery(
      db,
      `SELECT ma_kh, ten_kh, dien_thoai, dia_chi FROM customer_cache ORDER BY ten_kh`,
    );
    db.close();
    res.json({ total: rows.length, data: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Hàng hoá: gộp theo mã, kèm NSX hay dùng nhất trong lịch sử bán ──────────
router.get("/items", async (req, res) => {
  try {
    const db = await getDb();
    const items = dbQuery(
      db,
      `
      SELECT ma_hang, MAX(ten_hang) AS ten_hang, MAX(dvt) AS dvt, SUM(ton_kho) AS ton_kho
      FROM product_cache
      GROUP BY ma_hang
      ORDER BY ten_hang`,
    );
    const nsxRows = dbQuery(
      db,
      `
      SELECT ma_hang, hang_sx, COUNT(*) AS c
      FROM sales_history
      WHERE hang_sx IS NOT NULL AND hang_sx <> ''
      GROUP BY ma_hang, hang_sx
      ORDER BY c DESC`,
    );
    db.close();

    const nsxByCode = {};
    for (const r of nsxRows) {
      if (!nsxByCode[r.ma_hang]) nsxByCode[r.ma_hang] = r.hang_sx; // dòng đầu = hãng dùng nhiều nhất
    }
    const data = items.map((i) => ({ ...i, nsx: nsxByCode[i.ma_hang] || "" }));
    res.json({ total: data.length, data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Lịch sử bán theo khách (giúp chọn đúng mã khi toa chỉ ghi tên gọi tắt) ───
router.get("/history/by-customer/:ma_kh", async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 200, 1000);
    const db = await getDb();
    const rows = dbQuery(
      db,
      `
      SELECT ma_hang, hang_sx, mo_ta, dvt, so_luong, don_gia, ngay_xuat
      FROM sales_history
      WHERE ma_kh = $m
      ORDER BY ngay_xuat DESC, stt DESC
      LIMIT $limit`,
      { $m: req.params.ma_kh, $limit: limit },
    );
    const recent = dbQuery(
      db,
      `
      SELECT d.ma_hang, d.hang_san_xuat AS hang_sx, d.ten_hang_hien_thi AS mo_ta, d.dvt,
             d.so_luong, d.don_gia_ban AS don_gia, o.ngay_tao AS ngay_xuat
      FROM order_details d JOIN orders o ON o.id = d.order_id
      WHERE o.ma_kh = $m AND o.trang_thai != 'Đã hủy'
      ORDER BY o.ngay_tao DESC
      LIMIT $limit`,
      { $m: req.params.ma_kh, $limit: limit },
    );
    db.close();
    res.json({
      ma_kh: req.params.ma_kh,
      lich_su_import: rows,
      toa_gan_day: recent,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Mã hàng hợp lệ ngoài kho MISA: lịch sử bán (QLĐH) + mã ngoài NCC ─────────
// Màn hình "Tra mã / Mã ngoài" của Hachi chấp nhận mã nằm ở nhiều nguồn, không chỉ product_cache.
// Toa có thể ghi mã như C2269 (iBrake) mà không có trong kho MISA nhưng đã bán nhiều lần.
// Endpoint này trả các mã đó để bot coi là mã hợp lệ. Mã loại 555 bị loại ra vì Hachi
// quy định 555 phải quy đổi sang mã Aisin/mã kho (bot không tự quy đổi).
router.get("/codes", async (req, res) => {
  try {
    const db = await getDb();
    const hist = dbQuery(
      db,
      `
      SELECT ma_hang, MAX(mo_ta) AS ten_hang, MAX(hang_sx) AS nsx, MAX(dvt) AS dvt, COUNT(*) AS so_dong
      FROM sales_history
      WHERE ma_hang IS NOT NULL AND TRIM(ma_hang) <> ''
      GROUP BY ma_hang`,
    );
    const ext = dbQuery(
      db,
      `
      SELECT ma_ngoai AS ma_hang, MAX(xe_ap_dung) AS ten_hang, MAX(nha_cc) AS nsx, loai_ma
      FROM ma_ngoai
      WHERE COALESCE(trang_thai, 'da_xac_nhan') != 'vo_hieu'
        AND ma_ngoai IS NOT NULL AND TRIM(ma_ngoai) <> ''
        AND UPPER(COALESCE(loai_ma, '')) != '555'
      GROUP BY ma_ngoai, loai_ma`,
    );
    db.close();

    const norm = (s) =>
      String(s || "")
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "");
    const seen = new Set();
    const data = [];
    for (const r of hist) {
      const k = norm(r.ma_hang);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      data.push({
        ma_hang: String(r.ma_hang).trim(),
        ten_hang: r.ten_hang || "",
        nsx: r.nsx || "",
        dvt: r.dvt || "",
        source: "lich_su",
        so_dong: r.so_dong,
      });
    }
    for (const r of ext) {
      const k = norm(r.ma_hang);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      data.push({
        ma_hang: String(r.ma_hang).trim(),
        ten_hang: r.ten_hang || "",
        nsx: r.nsx || "",
        dvt: "",
        source: "ma_ngoai:" + (r.loai_ma || ""),
        so_dong: 0,
      });
    }
    res.json({ total: data.length, data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Ảnh phiếu xuất (dựng lại đúng template PhieuXuatPrint.jsx) ───────────────
const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const fmt = (n) => Number(n || 0).toLocaleString("vi-VN");

function ngayVN(iso) {
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]} tháng ${m[2]} năm ${m[1]}` : "";
}

function logoDataUri() {
  const p = path.join(__dirname, "../../../frontend/src/assets/hachi-logo.png");
  try {
    return "data:image/png;base64," + fs.readFileSync(p).toString("base64");
  } catch {
    return "";
  }
}

function buildPhieuHtml(order, details) {
  const total = details.reduce(
    (s, d) => s + (Number(d.so_luong) || 0) * (Number(d.don_gia_ban) || 0),
    0,
  );
  const totalQty = details.reduce(
    (s, d) => s + (parseFloat(d.so_luong) || 0),
    0,
  );
  const rows = details
    .map(
      (d, i) => `
    <tr>
      <td class="c">${i + 1}</td>
      <td class="mono">${esc(d.ma_hang)}</td>
      <td>${esc(d.hang_san_xuat)}</td>
      <td>${esc(d.ten_hang_hien_thi || d.ten_hang)}</td>
      <td class="c">${esc(d.dvt)}</td>
      <td class="r">${d.don_gia_ban ? fmt(d.don_gia_ban) : ""}</td>
      <td class="c">${esc(d.so_luong)}</td>
      <td class="r">${fmt((Number(d.so_luong) || 0) * (Number(d.don_gia_ban) || 0))}</td>
    </tr>`,
    )
    .join("");
  const logo = logoDataUri();

  return `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box}
    body{margin:0;background:#fff;font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111}
    #phieu{width:1123px;min-height:794px;padding:45px 60px;background:#fff}
    .company{font-size:20px;font-weight:700;color:#2c3e50;text-transform:uppercase;text-align:center;margin-bottom:10px}
    .hrow{display:flex;align-items:flex-start;gap:16px;margin-bottom:14px}
    .hrow img{width:88px;height:88px;object-fit:contain}
    .meta{font-size:14px;color:#222;line-height:1.7;padding-top:4px}
    .lbl{font-weight:700;color:#0070c0}
    .title{text-align:center;margin:4px 0 14px}
    .title .t1{font-size:24px;font-weight:700;text-transform:uppercase;color:#2c3e50}
    .title .t2{font-size:15px;margin-top:8px}
    .title .t3{font-size:15px;margin-top:2px}
    .cust{margin-bottom:14px;line-height:1.7}
    table{width:100%;border-collapse:collapse;margin-bottom:10px;font-size:14.5px}
    th{background:#dbe9f4;font-weight:700;border:1px solid #aaa;padding:6px 8px;text-align:center;white-space:nowrap}
    td{border:1px solid #aaa;padding:6px 8px;vertical-align:middle}
    td.c{text-align:center} td.r{text-align:right} td.mono{font-family:monospace;font-size:14px}
    .tot{background:#f5f5f5;font-weight:700;text-align:right}
    .note{font-size:14px;margin:6px 0 30px}
    .sign{display:flex;justify-content:space-between;text-align:center}
    .sign div{flex:1}.sign b{display:block;margin-bottom:2px}.sign span{font-size:14px;color:#333}
    .sp{height:50px}
  </style></head><body><div id="phieu">
    <div class="company">Công ty TNHH Phụ Tùng Hachi Việt Nam</div>
    <div class="hrow">
      ${logo ? `<img src="${logo}">` : ""}
      <div class="meta">
        <div><span class="lbl">Địa chỉ:</span> Số 139C Đường Nguyễn Bá Học, KP2, Phường Tam Hiệp, Thành phố Đồng Nai, Việt Nam</div>
        <div><span class="lbl">SĐT:</span> 0901629777</div>
        <div><span class="lbl">MST:</span> 3603812751</div>
      </div>
    </div>
    <div class="title">
      <div class="t1">Phiếu xuất kho bán hàng</div>
      <div class="t2">Ngày ${esc(ngayVN(order.ngay_tao))}</div>
      <div class="t3">Mã đơn: ${esc(order.ma_don || order.ma_toa)}</div>
    </div>
    <div class="cust">
      <div><span class="lbl">Tên khách hàng: </span><b>${esc(order.ten_kh || "—")}</b></div>
      <div><span class="lbl">Mã khách hàng: </span>${esc(order.ma_kh || "—")}</div>
      <div><span class="lbl">SĐT: </span>${esc(order.sdt)}</div>
      <div><span class="lbl">Địa chỉ: </span>${esc(order.dia_chi)}</div>
      <div><span class="lbl">Giao hàng tại: </span>${esc(order.noi_gui_hang)}</div>
      ${order.ghi_chu ? `<div><span class="lbl">Ghi chú: </span>${esc(order.ghi_chu)}</div>` : ""}
    </div>
    <table>
      <thead><tr>
        <th style="width:36px">STT</th><th style="width:110px">Mã</th><th style="width:70px">NSX</th><th>Mô tả</th>
        <th style="width:48px">ĐVT</th><th style="width:90px">Đơn giá</th><th style="width:70px">Số lượng</th><th style="width:100px">Thành tiền</th>
      </tr></thead>
      <tbody>${rows}
        <tr><td colspan="6" class="tot">Tổng cộng</td><td class="tot" style="text-align:center">${totalQty}</td><td class="tot">${fmt(total)}</td></tr>
      </tbody>
    </table>
    <div class="note">Khách nhận hàng kiểm tra kỹ: số lượng, chủng loại theo đơn hàng</div>
    <div class="sign">
      ${["Người lập phiếu", "Người giao hàng", "Người nhận hàng"].map((l) => `<div><b>${l}</b><span>(Ký tên)</span><div class="sp"></div></div>`).join("")}
    </div>
  </div></body></html>`;
}

router.get("/orders/:ma_toa/image", async (req, res) => {
  let puppeteer;
  try {
    puppeteer = require("puppeteer");
  } catch {
    return res
      .status(501)
      .json({
        error:
          'Chưa cài puppeteer: chạy "npm install puppeteer" trong thư mục backend',
      });
  }

  let browser;
  try {
    const db = await getDb();
    const order = dbGet(db, `SELECT * FROM orders WHERE ma_toa = $m`, {
      $m: req.params.ma_toa,
    });
    if (!order) {
      db.close();
      return res.status(404).json({ error: "Không tìm thấy toa" });
    }
    const details = dbQuery(
      db,
      `SELECT * FROM order_details WHERE order_id = $id ORDER BY sort_order, id`,
      { $id: order.id },
    );
    db.close();

    browser = await puppeteer.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 1123, height: 800, deviceScaleFactor: 2 });
    await page.setContent(buildPhieuHtml(order, details), {
      waitUntil: "load",
    });
    const el = await page.$("#phieu");
    const png = await el.screenshot({ type: "png" });
    res.set("Content-Type", "image/png");
    res.set(
      "Content-Disposition",
      `inline; filename="phieu-${order.ma_don || order.ma_toa}.png"`,
    );
    res.send(png);
  } catch (err) {
    console.error("❌ Dựng ảnh phiếu lỗi:", err.message);
    res.status(500).json({ error: err.message });
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
});

// ─── Dùng lại router orders hiện có (tạo / xem / sửa / xoá đơn) ───────────────
router.use("/orders", require("./orders"));

module.exports = router;
