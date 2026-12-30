const express = require("express");
const router = express.Router();
const { getDb, dbQuery, dbGet, vnNorm } = require("../sqlite");
const { syncProducts, syncCustomers } = require("../sync");

// Mỗi từ phải xuất hiện, không cần đúng thứ tự
function buildSearch(raw, cols) {
  const params = {};
  const where = vnNorm(raw)
    .split(/\s+/)
    .filter(Boolean)
    .map((word, i) => {
      params[`$w${i}`] = `%${word}%`;
      return `(${cols.map((c) => `vn_norm(${c}) LIKE $w${i}`).join(" OR ")})`;
    })
    .join(" AND ");
  return { where, params };
}

router.get("/", async (req, res) => {
  try {
    const db = await getDb();
    const raw = (req.query.q || "").trim();
    if (!raw) {
      db.close();
      return res.json([]);
    }
    const { where, params } = buildSearch(raw, ["ma_hang", "ten_hang"]);
    const rows = dbQuery(
      db,
      `SELECT ma_hang, ten_hang, kho, dvt, ton_kho, gia_von
       FROM product_cache WHERE ${where} ORDER BY ten_hang LIMIT 50`,
      params,
    );
    db.close();
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/all", async (req, res) => {
  try {
    const db = await getDb();
    const rows = dbQuery(
      db,
      `SELECT ma_hang, ten_hang, kho, dvt, ton_kho, gia_von FROM product_cache ORDER BY ten_hang`,
    );
    db.close();
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/sync", async (req, res) => {
  res.json(await syncProducts());
});

router.get("/customers", async (req, res) => {
  try {
    const db = await getDb();
    const raw = (req.query.q || "").trim();
    if (!raw) {
      db.close();
      return res.json([]);
    }
    const { where, params } = buildSearch(raw, ["ten_kh", "ma_kh"]);
    const rows = dbQuery(
      db,
      `SELECT ma_kh, ten_kh, dien_thoai, dia_chi
       FROM customer_cache WHERE ${where} ORDER BY ten_kh LIMIT 20`,
      params,
    );
    db.close();
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/customers/sync", async (req, res) => {
  res.json(await syncCustomers());
});

module.exports = router;
