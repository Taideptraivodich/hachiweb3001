// Dữ liệu mẫu chấm công. CHỈ dùng trên máy local.
// Đặt tại: toa-hang/backend/scripts/seed-chamcong.js
//   node scripts/seed-chamcong.js        -> thêm dữ liệu
//   node scripts/seed-chamcong.js --xoa  -> xoá dữ liệu mẫu
const bcrypt = require('bcryptjs');
const { getDb, saveDb, dbGet, dbRun } = require('../src/sqlite');

const NHAN_VIEN = [
  ['NVTEST01', 'Nguyễn Văn An', 'Bán hàng'],
  ['NVTEST02', 'Trần Thị Bình', 'Kế toán'],
  ['NVTEST03', 'Lê Minh Cường', 'Kho'],
];

// [giờ vào, giờ ra]: đúng giờ, đi trễ, ra sớm, quên chấm ra
const CA = [
  ['07:52', '17:05'],
  ['08:17', '17:10'],
  ['07:58', '16:35'],
  ['08:00', null],
  ['07:45', '17:30'],
];

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

async function main() {
  const db = await getDb();

  // Xoá dữ liệu mẫu cũ để chạy lại nhiều lần không bị trùng
  dbRun(db, `DELETE FROM attendance_logs WHERE employee_id IN
    (SELECT id FROM employees WHERE ma_nv LIKE 'NVTEST%')`);
  dbRun(db, `DELETE FROM employees WHERE ma_nv LIKE 'NVTEST%'`);

  if (process.argv.includes('--xoa')) {
    saveDb(db);
    console.log('Đã xoá dữ liệu mẫu.');
    return;
  }

  const hash = bcrypt.hashSync('123456', 10);

  NHAN_VIEN.forEach(([maNv, hoTen, chucVu], i) => {
    dbRun(db,
      `INSERT INTO employees (ma_nv, ho_ten, password_hash, chuc_vu) VALUES (?, ?, ?, ?)`,
      [maNv, hoTen, hash, chucVu]);
    const { id } = dbGet(db, `SELECT id FROM employees WHERE ma_nv = ?`, [maNv]);

    // 14 ngày gần nhất, không tính hôm nay và Chủ nhật
    for (let lui = 1; lui <= 14; lui++) {
      const d = new Date();
      d.setDate(d.getDate() - lui);
      if (d.getDay() === 0) continue;

      const ngay = ymd(d);
      const [vao, ra] = CA[(lui + i) % CA.length];
      dbRun(db,
        `INSERT INTO attendance_logs (employee_id, ngay, gio_vao, gio_ra, token_vao, token_ra)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, ngay, `${ngay} ${vao}:00`, ra ? `${ngay} ${ra}:00` : null, 'seed', ra ? 'seed' : null]);
    }
  });

  saveDb(db);
  console.log('Đã thêm 3 nhân viên mẫu và chấm công 14 ngày gần nhất.');
}

main().catch((err) => {
  console.error('Lỗi:', err.message);
  process.exit(1);
});
