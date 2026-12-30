// toa-hang/frontend/src/components/SalesHistory.jsx
import { useEffect, useState } from 'react';
import { Input, Table, message } from 'antd';
import { getSalesLines } from '../api';

const money = (v) => (Number(v) || 0).toLocaleString('vi-VN');

const columns = [
  { title: 'STT', width: 60, render: (_, __, i) => i + 1 },
  { title: 'Mã hàng', dataIndex: 'ma_hang', width: 130 },
  { title: 'Hãng SX', dataIndex: 'hang_sx', width: 90 },
  { title: 'Mô tả', dataIndex: 'mo_ta', width: 300 },
  { title: 'ĐVT', dataIndex: 'dvt', width: 60 },
  { title: 'SL', dataIndex: 'so_luong', width: 60, align: 'right' },
  { title: 'Đơn giá', dataIndex: 'don_gia', width: 110, align: 'right', render: money },
  { title: 'Thành tiền', dataIndex: 'thanh_tien', width: 120, align: 'right', render: money },
  { title: 'Tên KH', dataIndex: 'ten_kh', width: 200 },
  { title: 'Mã KH', dataIndex: 'ma_kh', width: 90 },
  { title: 'Mã đơn', dataIndex: 'ma_don', width: 110 },
  { title: 'Giá vốn', dataIndex: 'gia_von', width: 110, align: 'right', render: money },
  { title: 'Nhà CC', dataIndex: 'nha_cc', width: 120 },
  { title: 'Ghi chú', dataIndex: 'ghi_chu', width: 150 },
];

const PAGE_SIZE = 50;

export default function SalesHistory() {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await getSalesLines({ q, page, limit: PAGE_SIZE });
        if (cancelled) return;
        setRows(res.data);
        setTotal(res.total);
      } catch (e) {
        if (!cancelled) message.error('Lỗi tải lịch sử bán: ' + (e.response?.data?.error || e.message));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [q, page]);

  return (
    <div>
      <Input
        allowClear
        placeholder="Tìm mã hàng, mô tả, khách hàng, nhà cung cấp..."
        value={q}
        onChange={(e) => { setQ(e.target.value); setPage(1); }}
        style={{ maxWidth: 420, marginBottom: 12 }}
      />
      <Table
        bordered
        size="small"
        columns={columns.map((c, i) => (i === 0
          ? { ...c, render: (_, __, idx) => (page - 1) * PAGE_SIZE + idx + 1 }
          : c))}
        dataSource={rows}
        rowKey={(_, i) => i}
        loading={loading}
        scroll={{ x: 1700 }}
        pagination={{
          current: page, total, pageSize: PAGE_SIZE, showSizeChanger: false,
          onChange: setPage, showTotal: (t) => `${t} dòng`,
        }}
      />
    </div>
  );
}
