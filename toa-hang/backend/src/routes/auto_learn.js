/**
 * auto_learn.js — bộ nhớ học của bot (bí danh + toa mẫu).
 * Đặt tại: toa-hang/backend/src/routes/auto_learn.js
 * Được gắn trong auto_api.js (đã qua xác thực X-API-Key):  router.use(require('./auto_learn'));
 *
 *   GET    /api/auto/aliases[?loai=khach|hang|nsx]   danh sách bí danh
 *   POST   /api/auto/aliases                          {loai, cum, gia_tri, nguon}  thêm / tăng số lần
 *   DELETE /api/auto/aliases/:id                      xoá 1 bí danh
 *   DELETE /api/auto/aliases?nguon=<mã toa>           hoàn tác phần học từ 1 toa
 *   GET    /api/auto/examples?limit=200               toa mẫu đã xác nhận
 *   POST   /api/auto/examples                         {ma_toa, ma_kh, raw, parsed}
 *   DELETE /api/auto/examples/:ma_toa                 xoá toa mẫu
 *
 * loai: 'khach' (tên viết trên toa -> mã KH) | 'hang' (tên hàng+xe+hãng -> mã hàng) | 'nsx' (cách viết hãng -> hãng chuẩn)
 */
const express = require('express');
const { getDb, saveDb, dbQuery, dbGet } = require('../sqlite');

const router = express.Router();
router.use(express.json({ limit: '1mb' }));

const normKey = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const ALIAS_LOAI = ['khach', 'hang', 'nsx'];

function ensureTables(db) {
  db.run(`CREATE TABLE IF NOT EXISTS auto_aliases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    loai TEXT NOT NULL, cum TEXT NOT NULL, gia_tri TEXT NOT NULL,
    nguon TEXT DEFAULT '', so_lan INTEGER DEFAULT 1,
    updated_at TEXT DEFAULT (datetime('now','localtime')),
    UNIQUE(loai, cum))`);
  db.run(`CREATE TABLE IF NOT EXISTS auto_examples (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ma_toa TEXT UNIQUE, ma_kh TEXT DEFAULT '', raw TEXT NOT NULL, parsed TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now','localtime')))`);
}

router.get('/aliases', async (req, res) => {
  try {
    const db = await getDb(); ensureTables(db);
    const rows = dbQuery(db, `SELECT id, loai, cum, gia_tri, so_lan, nguon, updated_at
      FROM auto_aliases ORDER BY updated_at DESC, id DESC LIMIT 1000`);
    db.close();
    const loai = String(req.query.loai || '');
    const data = loai ? rows.filter(r => r.loai === loai) : rows;
    res.json({ total: data.length, data });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/aliases', async (req, res) => {
  try {
    const b = req.body || {};
    const loai = String(b.loai || '');
    const cum = normKey(b.cum);
    const giaTri = String(b.gia_tri || '').trim();
    const nguon = String(b.nguon || '');
    if (!ALIAS_LOAI.includes(loai) || !cum || !giaTri) {
      return res.status(400).json({ error: 'Cần loai (khach|hang|nsx), cum, gia_tri' });
    }
    const db = await getDb(); ensureTables(db);
    const cur = dbGet(db, `SELECT * FROM auto_aliases WHERE loai = $l AND cum = $c`, { $l: loai, $c: cum });
    if (cur && cur.gia_tri === giaTri) {
      db.run(`UPDATE auto_aliases SET so_lan = so_lan + 1, nguon = $n, updated_at = datetime('now','localtime') WHERE id = $id`, { $n: nguon, $id: cur.id });
    } else if (cur) {
      db.run(`UPDATE auto_aliases SET gia_tri = $g, so_lan = 1, nguon = $n, updated_at = datetime('now','localtime') WHERE id = $id`, { $g: giaTri, $n: nguon, $id: cur.id });
    } else {
      db.run(`INSERT INTO auto_aliases (loai, cum, gia_tri, nguon) VALUES ($l, $c, $g, $n)`, { $l: loai, $c: cum, $g: giaTri, $n: nguon });
    }
    const row = dbGet(db, `SELECT * FROM auto_aliases WHERE loai = $l AND cum = $c`, { $l: loai, $c: cum });
    saveDb(db);
    res.json(row);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/aliases/:id', async (req, res) => {
  try {
    const db = await getDb(); ensureTables(db);
    db.run(`DELETE FROM auto_aliases WHERE id = $id`, { $id: Number(req.params.id) || 0 });
    const deleted = db.getRowsModified();
    saveDb(db);
    res.json({ deleted });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Hoàn tác phần bot học từ 1 toa: bí danh học lần đầu thì xoá, đã học nhiều lần thì giảm 1
router.delete('/aliases', async (req, res) => {
  try {
    const nguon = String(req.query.nguon || '');
    if (!nguon) return res.status(400).json({ error: 'Thiếu ?nguon=' });
    const db = await getDb(); ensureTables(db);
    db.run(`DELETE FROM auto_aliases WHERE nguon = $n AND so_lan <= 1`, { $n: nguon });
    const deleted = db.getRowsModified();
    db.run(`UPDATE auto_aliases SET so_lan = so_lan - 1 WHERE nguon = $n AND so_lan > 1`, { $n: nguon });
    const reduced = db.getRowsModified();
    saveDb(db);
    res.json({ deleted, reduced });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/examples', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 200, 500);
    const db = await getDb(); ensureTables(db);
    const rows = dbQuery(db, `SELECT ma_toa, ma_kh, raw, parsed FROM auto_examples ORDER BY id DESC LIMIT $limit`, { $limit: limit });
    db.close();
    const data = [];
    for (const r of rows) {
      try { data.push({ ma_toa: r.ma_toa, ma_kh: r.ma_kh, raw: r.raw, parsed: JSON.parse(r.parsed) }); } catch { /* bỏ dòng hỏng */ }
    }
    res.json({ total: data.length, data });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/examples', async (req, res) => {
  try {
    const { ma_toa, ma_kh, raw, parsed } = req.body || {};
    if (!ma_toa || !raw || !parsed) return res.status(400).json({ error: 'Cần ma_toa, raw, parsed' });
    const db = await getDb(); ensureTables(db);
    db.run(`INSERT OR REPLACE INTO auto_examples (ma_toa, ma_kh, raw, parsed) VALUES ($t, $k, $r, $p)`,
      { $t: String(ma_toa), $k: String(ma_kh || ''), $r: String(raw), $p: JSON.stringify(parsed) });
    db.run(`DELETE FROM auto_examples WHERE id NOT IN (SELECT id FROM auto_examples ORDER BY id DESC LIMIT 300)`);
    saveDb(db);
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/examples/:ma_toa', async (req, res) => {
  try {
    const db = await getDb(); ensureTables(db);
    db.run(`DELETE FROM auto_examples WHERE ma_toa = $t`, { $t: req.params.ma_toa });
    const deleted = db.getRowsModified();
    saveDb(db);
    res.json({ deleted });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
