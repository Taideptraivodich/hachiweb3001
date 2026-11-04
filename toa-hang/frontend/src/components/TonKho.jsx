import React, { useState, useCallback, useMemo } from 'react';
import {
  DatePicker, Button, Input, Select, Spin, Empty,
  Tag, Typography, Tooltip, message, Alert, Modal
} from 'antd';
import {
  SearchOutlined, ReloadOutlined, ArrowLeftOutlined,
  InboxOutlined, CalendarOutlined, FileTextOutlined,
  WarningOutlined, BulbOutlined, PrinterOutlined
} from '@ant-design/icons';
import { apiClient as api } from '../api';
import dayjs from 'dayjs';
import 'dayjs/locale/vi';
import quarterOfYear from 'dayjs/plugin/quarterOfYear';
dayjs.extend(quarterOfYear);
import { formatMoney } from '../utils';
import { useResizableColumns, ResizableColGroup, ResetWidthsButton } from './ResizableColumns';

dayjs.locale('vi');

const { RangePicker } = DatePicker;
const { Text } = Typography;

// ─── Design tokens via CSS variables (dark/light tự động theo body.dark) ─────
const C = {
  bg:      'transparent',
  cardBg:  'var(--surface-2)',
  border:  'var(--border)',
  headerBg:'var(--header-bg)',
  rowOdd:  'var(--row-odd)',
  rowEven: 'var(--row-even)',
  rowHover:'var(--row-hover)',
  groupBg: 'var(--group-bg)',
  nhap:    '#16a34a',
  xuat:    '#dc2626',
  ton:     '#1677ff',
  warn:    '#d97706',
  muted:   'var(--text-muted)',
  text:    'var(--text)',
  sub:     'var(--text-sub)',
};
// Dark overrides cho màu accent (CSS variables không cover được dynamic)
function getC() {
  const isDark = document.body.classList.contains('dark');
  return isDark ? { ...C, nhap:'#4ade80', xuat:'#f87171', ton:'#60a5fa', warn:'#fbbf24' } : C;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
const fmt      = v => formatMoney(Number(v) || 0);
const fmtShort = v => {
  const n = Number(v) || 0;
  if (n === 0) return '0';
  if (n >= 1_000_000_000) return (n / 1e9).toFixed(1).replace('.0', '') + ' tỷ';
  return formatMoney(n);
};

// ─── Ngày mua / bán gần nhất ─────────────────────────────────────────────────
// Dữ liệu MISA mới chỉ bắt đầu từ 2026; hàng không có chứng từ mua/bán 2026 là hàng
// chuyển từ phần mềm cũ sang (chỉ có tồn đầu kỳ).
const MOC_MISA_MOI = '2026-01-01';
const SLOW_BUCKETS = [
  { value: '30',  label: 'Chưa bán 30–90 ngày',  min: 30,  max: 90 },
  { value: '90',  label: 'Chưa bán 90–180 ngày', min: 90,  max: 180 },
  { value: '180', label: 'Chưa bán > 180 ngày',  min: 180, max: Infinity },
  { value: 'none', label: 'Chưa bán lần nào trong 2026', none: true },
];
// Trả về { days, estimated } — số ngày kể từ lần bán cuối tới ngày tham chiếu (cuối kỳ xem).
//  - có ngày bán            → tính từ ngày bán
//  - chưa bán, có ngày mua  → tính từ ngày mua (estimated)
//  - chưa bán, không mua    → tính từ 01/01/2026 (estimated, hiển thị dạng "> N")
function calcChuaBan(r, refDate) {
  const ref = dayjs(refDate);
  const base = r.ngay_ban_gan_nhat || r.ngay_mua_gan_nhat || MOC_MISA_MOI;
  const days = Math.max(0, ref.diff(dayjs(base), 'day'));
  return { days, estimated: !r.ngay_ban_gan_nhat, noDate: !r.ngay_ban_gan_nhat && !r.ngay_mua_gan_nhat };
}
function chuaBanColor(days, C) {
  if (days >= 180) return C.xuat;
  if (days >= 90)  return C.warn;
  return C.sub;
}

function groupBy(arr, fn) {
  return arr.reduce((acc, item) => {
    const k = fn(item);
    if (!acc[k]) acc[k] = [];
    acc[k].push(item);
    return acc;
  }, {});
}

const thS = (C, align = 'right') => ({
  padding: '9px 12px',
  textAlign: align,
  fontWeight: 600, fontSize: 12,
  color: C.sub,
  background: C.headerBg,
  borderBottom: `2px solid ${C.border}`,
  borderRight:  `1px solid ${C.border}`,
  whiteSpace: 'nowrap',
  userSelect: 'none',
  position: 'relative', overflow: 'hidden', textOverflow: 'ellipsis',   // để cột kéo giãn được
});
const tdS = (C, align = 'right', extra = {}) => ({
  padding: '8px 12px',
  textAlign: align,
  borderBottom: `1px solid ${C.border}`,
  borderRight:  `1px solid ${C.border}`,
  fontSize: 13,
  whiteSpace: 'nowrap',
  overflow: 'hidden', textOverflow: 'ellipsis',                           // cột hẹp → cắt gọn "…"
  color: C.text,
  ...extra,
});

// ─── Bảng tổng hợp ───────────────────────────────────────────────────────────
function TongHopTableInner({ data, danhSachKho, loading, onSelect, onFilter, filters, refDate }) {
  const ROW_H  = 40;
  const OVERSCAN = 5;

  // ROOT CAUSE (Lỗi 3 - "panel tổng không đổi theo search"): trước đây totals
  // luôn tính từ `allData` (= dữ liệu đã lọc theo KHO nhưng CHƯA lọc theo từ khoá
  // tìm kiếm), nên khi gõ search, bảng đổi nhưng panel tổng phía trên im re.
  // Sửa: tính totals từ `data` (đã lọc đủ kho + search) để panel tổng luôn khớp
  // với số liệu đang hiển thị trong bảng.
  const totals = useMemo(() => data.reduce((acc, r) => ({
    dau_ky_sl:  acc.dau_ky_sl  + Number(r.dau_ky_sl  || 0),
    nhap_sl:    acc.nhap_sl    + Number(r.nhap_sl    || 0),
    xuat_sl:    acc.xuat_sl    + Number(r.xuat_sl    || 0),
    cuoi_ky_sl: acc.cuoi_ky_sl + Number(r.cuoi_ky_sl || 0),
    nhap_gt:    acc.nhap_gt    + Number(r.nhap_gt    || 0),
    xuat_gt:    acc.xuat_gt    + Number(r.xuat_gt    || 0),
    cuoi_ky_gt: acc.cuoi_ky_gt + Number(r.cuoi_ky_gt || 0),
  }), { dau_ky_sl:0, nhap_sl:0, xuat_sl:0, cuoi_ky_sl:0, nhap_gt:0, xuat_gt:0, cuoi_ky_gt:0 }), [data]);

  const cols = useResizableColumns('tonkho-tonghop',
    [130, 260, 52, 120, 75, 85, 125, 85, 125, 85, 130, 110, 110, 110, 68], { flexIndex: 1 });
  const [scrollTop, setScrollTop] = React.useState(0);
  const [viewH, setViewH]         = React.useState(600);

  const scrollElRef = React.useRef(null);
  const cleanupRef  = React.useRef(null);
  const scrollRef = React.useCallback(el => {
    if (cleanupRef.current) { cleanupRef.current(); cleanupRef.current = null; }
    scrollElRef.current = el;
    if (!el) return;
    setViewH(el.clientHeight || window.innerHeight - 380);
    const onScroll = () => setScrollTop(el.scrollTop);
    el.addEventListener('scroll', onScroll, { passive: true });
    const ro = new ResizeObserver(() => setViewH(el.clientHeight));
    ro.observe(el);
    cleanupRef.current = () => { el.removeEventListener('scroll', onScroll); ro.disconnect(); };
  }, []);
  const tableWrapRef = React.useCallback(el => { scrollRef(el); cols.containerRef(el); }, [scrollRef, cols.containerRef]);

  // ROOT CAUSE (Lỗi 1/3 - "vùng đen", "bảng vẫn render dữ liệu cũ" khi search/filter):
  // trước đây scrollTop chỉ được reset về 0 trong useEffect, useEffect chạy SAU
  // khi React đã render xong 1 lần với scrollTop CŨ + data MỚI → có 1 khung hình
  // virtual-scroll tính sai startIdx/endIdx (lệch dữ liệu) trước khi tự sửa lại.
  // Sửa: phát hiện data đổi NGAY trong lúc render (mẫu "adjust state while
  // rendering" của React) để scrollTop=0 áp dụng từ khung hình đầu tiên, không
  // còn khung hình trung gian hiển thị sai.
  const [prevData, setPrevData] = React.useState(data);
  if (data !== prevData) {
    setPrevData(data);
    setScrollTop(0);
  }

  React.useEffect(() => {
    if (scrollElRef.current) scrollElRef.current.scrollTop = 0;
  }, [data]);

  const [sort, setSort] = React.useState({ key: 'ten_hang', dir: 1 });
  const sortedData = React.useMemo(() => {
    const d = [...data];
    // Cột ngày: so sánh theo số (mốc thời gian) thay vì chuỗi; thiếu ngày = 0 (xếp cuối/đầu theo chiều sort).
    const val = (r) => {
      if (sort.key === 'ngay_mua_gan_nhat' || sort.key === 'ngay_ban_gan_nhat') {
        return r[sort.key] ? dayjs(r[sort.key]).valueOf() : 0;
      }
      if (sort.key === 'chua_ban') {
        // Chưa bán lần nào trong 2026 = chậm nhất → cộng 100000 để luôn xếp trên mọi hàng đã có ngày bán.
        const cb = calcChuaBan(r, refDate);
        return r.ngay_ban_gan_nhat ? cb.days : 100000 + cb.days;
      }
      return r[sort.key];
    };
    d.sort((a, b) => {
      const va = val(a) ?? 0, vb = val(b) ?? 0;
      if (typeof va === 'string') return sort.dir * va.localeCompare(vb, 'vi');
      return sort.dir * (Number(vb) - Number(va));
    });
    return d;
  }, [data, sort, refDate]);

  const toggleSort = k => setSort(s => ({ key: k, dir: s.key === k ? -s.dir : -1 }));
  const sortIcon   = k => {
    if (sort.key !== k) return <span style={{ opacity:0.3, marginLeft:3, fontSize:10 }}>↕</span>;
    return <span style={{ color: C.ton, marginLeft:3, fontSize:10 }}>{sort.dir === -1 ? '↓' : '↑'}</span>;
  };
  const thSort = (k, align = 'right') => ({
    ...thS(C, align), cursor:'pointer', position:'sticky', top:0, zIndex:2,
  });

  const totalH       = sortedData.length * ROW_H;
  const safeScrollTop = scrollTop > totalH ? 0 : scrollTop;
  const startIdx    = Math.max(0, Math.floor(safeScrollTop / ROW_H) - OVERSCAN);
  const endIdx      = Math.min(sortedData.length, Math.ceil((safeScrollTop + viewH) / ROW_H) + OVERSCAN + 2);
  const visibleRows = sortedData.slice(startIdx, endIdx);
  const paddingTop    = startIdx * ROW_H;
  const paddingBottom = (sortedData.length - endIdx) * ROW_H;

  return (
    <div>
      {/* Toolbar */}
      <div style={{ display:'flex', gap:8, marginBottom:14, flexWrap:'wrap', alignItems:'center' }}>
        <Input
          prefix={<SearchOutlined style={{ color: C.muted }} />}
          placeholder="Tìm mã hoặc tên hàng..."
          value={filters.q}
          onChange={e => onFilter({ q: e.target.value })}
          allowClear style={{ width: 260 }}
        />
        <Select
          placeholder="Tất cả kho"
          value={filters.kho || undefined}
          onChange={v => onFilter({ kho: v || '' })}
          allowClear style={{ width: 180 }}
          options={danhSachKho.map(k => ({ value: k, label: k }))}
        />
        <Select
          placeholder="Lọc hàng bán chậm"
          value={filters.slow || undefined}
          onChange={v => onFilter({ slow: v || '' })}
          allowClear style={{ width: 230 }}
          options={SLOW_BUCKETS.map(b => ({ value: b.value, label: b.label }))}
        />
        <Text style={{ color: C.sub, fontSize: 13, marginLeft: 4 }}>
          {data.length} mặt hàng
        </Text>
        <ResetWidthsButton cols={cols} />
      </div>

      {/* Summary cards */}
      <div style={{
        display:'grid', gridTemplateColumns:'repeat(4, 1fr)',
        gap:1, marginBottom:16,
        border:`1px solid ${C.border}`, borderRadius:8, overflow:'hidden',
      }}>
        {[
          { label:'Tồn đầu kỳ',   sl:totals.dau_ky_sl,  gt:null,              color:C.text },
          { label:'Nhập trong kỳ', sl:totals.nhap_sl,    gt:totals.nhap_gt,    color:C.nhap },
          { label:'Xuất trong kỳ', sl:totals.xuat_sl,    gt:totals.xuat_gt,    color:C.xuat },
          { label:'Tồn cuối kỳ',  sl:totals.cuoi_ky_sl, gt:totals.cuoi_ky_gt, color:C.ton  },
        ].map(item => (
          <div key={item.label} style={{ padding:'12px 16px', background:C.cardBg, borderRight:`1px solid ${C.border}` }}>
            <div style={{ fontSize:11, color:C.sub, marginBottom:4, textTransform:'uppercase', letterSpacing:'0.05em' }}>
              {item.label}
            </div>
            <div style={{ fontSize:20, fontWeight:700, color:item.color, fontVariantNumeric:'tabular-nums' }}>
              {item.sl.toLocaleString('vi-VN')}
            </div>
            {item.gt != null && (
              <div style={{ fontSize:12, color:C.sub, marginTop:2 }}>{fmtShort(item.gt)}&nbsp;đ</div>
            )}
          </div>
        ))}
      </div>

      <Spin spinning={loading}>
        {data.length === 0 && !loading
          ? <Empty description="Không có dữ liệu tồn kho trong kỳ" style={{ padding:'40px 0' }} />
          : (
            <div style={{ border:`1px solid ${C.border}`, borderRadius:8, overflow:'hidden' }}>
              <div ref={tableWrapRef} style={{ overflowY:'auto', overflowX:'auto', maxHeight:'calc(100vh - 370px)', overscrollBehavior:'none' }}>
                <table style={cols.tableStyle}>
                  <ResizableColGroup widths={cols.widths} />
                  <thead>
                    <tr>
                      <th onClick={() => toggleSort('ma_hang')}   style={thSort('ma_hang','left')}>Mã hàng {sortIcon('ma_hang')}{cols.handle(0)}</th>
                      <th onClick={() => toggleSort('ten_hang')}  style={thSort('ten_hang','left')}>Tên hàng {sortIcon('ten_hang')}{cols.handle(1)}</th>
                      <th style={{ ...thS(C,'center'), position:'sticky', top:0, zIndex:2 }}>ĐVT{cols.handle(2)}</th>
                      <th onClick={() => toggleSort('don_gia')} style={thSort('don_gia')}>
                        <Tooltip title="Đơn giá giao dịch mới nhất. Mặt hàng có thuế GTGT đã cộng thêm thuế suất thực tế; mặt hàng không thuế giữ nguyên giá mua.">Đơn giá</Tooltip> {sortIcon('don_gia')}
                      {cols.handle(3)}</th>
                      <th onClick={() => toggleSort('dau_ky_sl')} style={thSort('dau_ky_sl')}>Đầu kỳ (SL) {sortIcon('dau_ky_sl')}{cols.handle(4)}</th>
                      <th onClick={() => toggleSort('nhap_sl')}   style={{ ...thSort('nhap_sl'), color:C.nhap }}>Nhập SL {sortIcon('nhap_sl')}{cols.handle(5)}</th>
                      <th onClick={() => toggleSort('nhap_gt')}   style={{ ...thSort('nhap_gt'), color:C.nhap }}>Nhập GT {sortIcon('nhap_gt')}{cols.handle(6)}</th>
                      <th onClick={() => toggleSort('xuat_sl')}   style={{ ...thSort('xuat_sl'), color:C.xuat }}>Xuất SL {sortIcon('xuat_sl')}{cols.handle(7)}</th>
                      <th onClick={() => toggleSort('xuat_gt')}   style={{ ...thSort('xuat_gt'), color:C.xuat }}>Xuất GT {sortIcon('xuat_gt')}{cols.handle(8)}</th>
                      <th onClick={() => toggleSort('cuoi_ky_sl')} style={{ ...thSort('cuoi_ky_sl'), color:C.ton }}>Tồn SL {sortIcon('cuoi_ky_sl')}{cols.handle(9)}</th>
                      <th onClick={() => toggleSort('cuoi_ky_gt')} style={{ ...thSort('cuoi_ky_gt'), color:C.ton }}>Tồn GT {sortIcon('cuoi_ky_gt')}{cols.handle(10)}</th>
                      <th onClick={() => toggleSort('ngay_mua_gan_nhat')} style={thSort('ngay_mua_gan_nhat','center')}>
                        <Tooltip title="Ngày hạch toán chứng từ Mua hàng nhập kho gần nhất (MISA 2026). Không tính hàng bán trả lại, nhập khác, tồn đầu kỳ.">Mua gần nhất</Tooltip> {sortIcon('ngay_mua_gan_nhat')}
                      {cols.handle(11)}</th>
                      <th onClick={() => toggleSort('ngay_ban_gan_nhat')} style={thSort('ngay_ban_gan_nhat','center')}>
                        <Tooltip title="Ngày hạch toán chứng từ Xuất kho bán hàng gần nhất (MISA 2026). Không tính xuất trả NCC.">Bán gần nhất</Tooltip> {sortIcon('ngay_ban_gan_nhat')}
                      {cols.handle(12)}</th>
                      <th onClick={() => toggleSort('chua_ban')} style={thSort('chua_ban','center')}>
                        <Tooltip title="Số ngày từ lần bán gần nhất đến cuối kỳ xem. Hàng chưa bán trong 2026: tính từ ngày mua (hoặc từ 01/01/2026 nếu không có ngày mua) và hiện dạng ước lượng.">Chưa bán (ngày)</Tooltip> {sortIcon('chua_ban')}
                      {cols.handle(13)}</th>
                      <th style={{ ...thS(C,'center'), position:'sticky', top:0, zIndex:2, borderRight:'none', cursor:'default' }}>{cols.handle(14)}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paddingTop > 0 && <tr><td colSpan={15} style={{ height:paddingTop, padding:0, border:'none' }} /></tr>}
                    {visibleRows.map((r, _i) => {
                      const i = startIdx + _i;
                      const isCanhBao = Number(r.cuoi_ky_sl) <= 0;
                      return (
                        <tr key={`${r.ma_hang}__${r.kho || ''}`}
                          style={{ height:ROW_H, background:i%2===0?C.rowOdd:C.rowEven, cursor:'pointer' }}
                          onClick={() => onSelect(r)}
                          onMouseEnter={e => e.currentTarget.style.background = C.rowHover}
                          onMouseLeave={e => e.currentTarget.style.background = i%2===0?C.rowOdd:C.rowEven}
                        >
                          <td style={{ ...tdS(C,'left'), overflow:'hidden', textOverflow:'ellipsis', maxWidth:0 }}>
                            <Text code style={{ fontSize:13, whiteSpace:'nowrap' }} title={r.ma_hang}>{r.ma_hang}</Text>
                          </td>
                          <td style={tdS(C,'left', { overflow:'hidden', textOverflow:'ellipsis' })}>
                            <span title={r.ten_hang} style={{ fontWeight:500 }}>{r.ten_hang}</span>
                          </td>
                          <td style={{ ...tdS(C,'center'), color:C.sub }}>{r.dvt || '—'}</td>
                          <td style={tdS(C)}>
                            {Number(r.don_gia)>0
                              ? <span style={{ fontVariantNumeric:'tabular-nums' }}>{fmt(r.don_gia)}</span>
                              : <span style={{ color:C.muted }}>—</span>}
                          </td>
                          <td style={tdS(C)}>
                            {Number(r.dau_ky_sl)!==0
                              ? <span style={{ fontVariantNumeric:'tabular-nums' }}>{Number(r.dau_ky_sl).toLocaleString('vi-VN')}</span>
                              : <span style={{ color:C.muted }}>—</span>}
                          </td>
                          <td style={tdS(C)}>
                            {Number(r.nhap_sl)>0
                              ? <span style={{ color:C.nhap, fontWeight:500 }}>{Number(r.nhap_sl).toLocaleString('vi-VN')}</span>
                              : <span style={{ color:C.muted }}>—</span>}
                          </td>
                          <td style={tdS(C)}>
                            {Number(r.nhap_gt)>0 ? <span style={{ color:C.nhap }}>{fmt(r.nhap_gt)}</span> : <span style={{ color:C.muted }}>—</span>}
                          </td>
                          <td style={tdS(C)}>
                            {Number(r.xuat_sl)>0
                              ? <span style={{ color:C.xuat, fontWeight:500 }}>{Number(r.xuat_sl).toLocaleString('vi-VN')}</span>
                              : <span style={{ color:C.muted }}>—</span>}
                          </td>
                          <td style={tdS(C)}>
                            {Number(r.xuat_gt)>0 ? <span style={{ color:C.xuat }}>{fmt(r.xuat_gt)}</span> : <span style={{ color:C.muted }}>—</span>}
                          </td>
                          <td style={tdS(C)}>
                            {isCanhBao
                              ? <Tooltip title="Tồn kho bằng 0 hoặc âm">
                                  <span style={{ color:C.warn, fontWeight:700, display:'flex', alignItems:'center', gap:4, justifyContent:'flex-end' }}>
                                    <WarningOutlined style={{ fontSize:12 }} />
                                    {Number(r.cuoi_ky_sl).toLocaleString('vi-VN')}
                                  </span>
                                </Tooltip>
                              : <span style={{ color:C.ton, fontWeight:700 }}>{Number(r.cuoi_ky_sl).toLocaleString('vi-VN')}</span>
                            }
                          </td>
                          <td style={tdS(C)}>
                            {Number(r.cuoi_ky_gt)!==0 ? <span style={{ color:C.ton }}>{fmt(r.cuoi_ky_gt)}</span> : <span style={{ color:C.muted }}>—</span>}
                          </td>
                          <td style={tdS(C,'center')}>
                            {r.ngay_mua_gan_nhat
                              ? <span style={{ fontVariantNumeric:'tabular-nums' }}>{dayjs(r.ngay_mua_gan_nhat).format('DD/MM/YYYY')}</span>
                              : <Tooltip title="Không có chứng từ mua trong 2026 — hàng tồn từ phần mềm kế toán cũ"><span style={{ color:C.muted, fontSize:12 }}>Trước 2026</span></Tooltip>}
                          </td>
                          <td style={tdS(C,'center')}>
                            {r.ngay_ban_gan_nhat
                              ? <span style={{ fontVariantNumeric:'tabular-nums' }}>{dayjs(r.ngay_ban_gan_nhat).format('DD/MM/YYYY')}</span>
                              : r.ngay_mua_gan_nhat
                                ? <Tooltip title="Đã mua trong 2026 nhưng chưa có chứng từ bán"><span style={{ color:C.warn, fontSize:12 }}>Chưa bán</span></Tooltip>
                                : <Tooltip title="Không có chứng từ bán trong 2026 — có thể đã bán ở phần mềm cũ hoặc chưa bán"><span style={{ color:C.muted, fontSize:12 }}>Trước 2026</span></Tooltip>}
                          </td>
                          <td style={tdS(C,'center')}>
                            {(() => {
                              if (Number(r.cuoi_ky_sl) <= 0) return <span style={{ color:C.muted }}>—</span>;
                              const cb = calcChuaBan(r, refDate);
                              return (
                                <span style={{ color: chuaBanColor(cb.days, C), fontWeight: cb.days >= 90 ? 600 : 400, fontVariantNumeric:'tabular-nums' }}>
                                  {cb.noDate ? '> ' : cb.estimated ? '≥ ' : ''}{cb.days.toLocaleString('vi-VN')}
                                </span>
                              );
                            })()}
                          </td>
                          <td style={{ ...tdS(C,'center'), borderRight:'none' }}>
                            <Button size="small" type="link" icon={<FileTextOutlined />} style={{ padding:0, fontSize:12 }}>Chi tiết</Button>
                          </td>
                        </tr>
                      );
                    })}
                    {paddingBottom > 0 && <tr><td colSpan={15} style={{ height:paddingBottom, padding:0, border:'none' }} /></tr>}

                  </tbody>
                  <tfoot>
                    <tr style={{ background:C.headerBg, fontWeight:700 }}>
                      <td colSpan={4} style={{ ...tdS(C,'left'), borderTop:`2px solid ${C.border}`, fontSize:12, color:C.sub }}>
                        Tổng cộng ({data.length} mặt hàng)
                      </td>
                      <td style={{ ...tdS(C), borderTop:`2px solid ${C.border}` }}>{totals.dau_ky_sl.toLocaleString('vi-VN')}</td>
                      <td style={{ ...tdS(C), borderTop:`2px solid ${C.border}`, color:C.nhap }}>{totals.nhap_sl.toLocaleString('vi-VN')}</td>
                      <td style={{ ...tdS(C), borderTop:`2px solid ${C.border}`, color:C.nhap }}>{fmt(totals.nhap_gt)}</td>
                      <td style={{ ...tdS(C), borderTop:`2px solid ${C.border}`, color:C.xuat }}>{totals.xuat_sl.toLocaleString('vi-VN')}</td>
                      <td style={{ ...tdS(C), borderTop:`2px solid ${C.border}`, color:C.xuat }}>{fmt(totals.xuat_gt)}</td>
                      <td style={{ ...tdS(C), borderTop:`2px solid ${C.border}`, color:C.ton }}>{totals.cuoi_ky_sl.toLocaleString('vi-VN')}</td>
                      <td style={{ ...tdS(C), borderTop:`2px solid ${C.border}`, color:C.ton }}>{fmt(totals.cuoi_ky_gt)}</td>
                      <td colSpan={3} style={{ ...tdS(C), borderTop:`2px solid ${C.border}` }}></td>
                      <td style={{ ...tdS(C), borderTop:`2px solid ${C.border}`, borderRight:'none' }}></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )
        }
      </Spin>
    </div>
  );
}

const TongHopTable = React.memo(TongHopTableInner, (prev, next) =>
  prev.data === next.data &&
  prev.loading === next.loading &&
  prev.filters === next.filters &&
  prev.refDate === next.refDate &&
  prev.danhSachKho === next.danhSachKho
);

// ─── Panel chi tiết ───────────────────────────────────────────────────────────
// ─── Modal xem / in chứng từ nhập–xuất kho ───────────────────────────────────
const escHtml = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]));
const fmtNgay = v => (v ? dayjs(String(v).slice(0, 10)).format('DD/MM/YYYY') : '');
const vn = n => Number(n || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 });

// Phiếu xuất bán hàng có chứng từ bán hàng liên kết → hiện GIÁ BÁN theo chứng từ đó (như MISA);
// còn lại hiện số liệu sổ kho (nhập: giá mua, xuất khác: giá vốn).
function buildSections(ct) {
  if (ct.ban_hang?.length) {
    return ct.ban_hang.map(b => ({
      key: b.so_ct, title: `Chứng từ bán hàng ${b.so_ct}`, sub: `Ngày ${fmtNgay(b.ngay_ct)}`,
      lines: b.lines, tong_sl: b.tong_sl, hasVat: true,
      totals: [['Tổng tiền hàng', b.tien_hang], ['Tiền chiết khấu', b.chiet_khau],
               ['Tiền thuế GTGT', b.thue_gtgt], ['Tổng tiền thanh toán', b.thanh_toan]],
    }));
  }
  return [{ key: 'kho', title: null, sub: '', lines: ct.lines, tong_sl: ct.tong_sl, hasVat: false,
            totals: [['Cộng thành tiền', ct.tong_tien]] }];
}

function CtLinesTable({ s }) {
  return (
    <div style={{ marginBottom: 14 }}>
      {s.title && (
        <div style={{ fontWeight: 600, fontSize: 13, margin: '6px 0', color: C.text }}>
          {s.title} <span style={{ color: C.sub, fontWeight: 400 }}>· {s.sub}</span>
        </div>
      )}
      <div style={{ overflowX: 'auto', border: `1px solid ${C.border}`, borderRadius: 8 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720 }}>
          <thead>
            <tr>
              <th style={thS(C,'center')}>#</th><th style={thS(C,'left')}>Mã hàng</th><th style={thS(C,'left')}>Tên hàng</th>
              <th style={thS(C,'left')}>Kho</th><th style={thS(C,'center')}>ĐVT</th>
              <th style={thS(C,'right')}>Số lượng</th><th style={thS(C,'right')}>Đơn giá</th>
              <th style={{ ...thS(C,'right'), borderRight: 'none' }}>Thành tiền</th>
            </tr>
          </thead>
          <tbody>
            {s.lines.map((l, i) => (
              <tr key={i} style={{ background: i%2===0 ? C.rowOdd : C.rowEven }}>
                <td style={tdS(C,'center')}>{i + 1}</td>
                <td style={tdS(C,'left')}><Text code style={{ fontSize:12 }}>{l.ma_hang}</Text></td>
                <td style={{ ...tdS(C,'left'), whiteSpace:'normal' }}>{l.ten_hang}</td>
                <td style={{ ...tdS(C,'left'), color:C.sub }}>{l.kho || '—'}</td>
                <td style={{ ...tdS(C,'center'), color:C.sub }}>{l.dvt || '—'}</td>
                <td style={{ ...tdS(C), fontWeight:600 }}>{vn(l.so_luong)}</td>
                <td style={tdS(C)}>{vn(l.don_gia)}</td>
                <td style={{ ...tdS(C), borderRight:'none' }}>{vn(l.thanh_tien)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr style={{ background:C.headerBg, fontWeight:700 }}>
              <td colSpan={5} style={{ ...tdS(C,'right'), borderTop:`2px solid ${C.border}` }}>Cộng ({s.lines.length} dòng)</td>
              <td style={{ ...tdS(C), borderTop:`2px solid ${C.border}` }}>{vn(s.tong_sl)}</td>
              <td style={{ ...tdS(C), borderTop:`2px solid ${C.border}` }}></td>
              <td style={{ ...tdS(C), borderTop:`2px solid ${C.border}`, borderRight:'none' }}></td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div style={{ display:'flex', justifyContent:'flex-end', marginTop:8 }}>
        <div style={{ minWidth:300, fontSize:13 }}>
          {s.totals.map(([k, v], i) => (
            <div key={k} style={{ display:'flex', justifyContent:'space-between', padding:'2px 0',
              fontWeight: i === s.totals.length - 1 ? 700 : 400 }}>
              <span style={{ color: C.sub }}>{k}</span><span style={{ fontVariantNumeric:'tabular-nums' }}>{vn(v)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function ChungTuModal({ target, onClose }) {
  const [loading, setLoading] = useState(false);
  const [ct, setCt]           = useState(null);
  const [err, setErr]         = useState('');

  React.useEffect(() => {
    if (!target) return;
    setCt(null); setErr('');
    if (!target.ref_id) { setErr('Dòng này chưa có mã chứng từ (dữ liệu offline). Hãy bấm Làm mới khi MISA online.'); return; }
    let alive = true;
    setLoading(true);
    api.get('/tonkho/chung-tu', { params: { ref_id: target.ref_id } })
      .then(r => { if (alive) setCt(r.data); })
      .catch(e => { if (alive) setErr(e.response?.data?.error || e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [target]);

  const handlePrint = () => {
    if (!ct) return;
    const h = ct.header;
    const sections = buildSections(ct);
    const bh = ct.ban_hang?.[0];
    const doiTuong = bh?.khach_hang || h.ten_doi_tuong;
    const secHtml = sections.map(s => `
      ${s.title ? `<h4>${escHtml(s.title)} — ${escHtml(s.sub)}</h4>` : ''}
      <table><thead><tr><th>STT</th><th>Mã hàng</th><th>Tên hàng</th><th>Kho</th><th>ĐVT</th>
        <th>Số lượng</th><th>Đơn giá</th><th>Thành tiền</th></tr></thead><tbody>
        ${s.lines.map((l, i) => `<tr><td class="c">${i + 1}</td><td>${escHtml(l.ma_hang)}</td><td>${escHtml(l.ten_hang)}</td>
          <td>${escHtml(l.kho)}</td><td class="c">${escHtml(l.dvt)}</td><td class="r">${vn(l.so_luong)}</td>
          <td class="r">${vn(l.don_gia)}</td><td class="r">${vn(l.thanh_tien)}</td></tr>`).join('')}
        <tr><td colspan="5" class="r"><b>Cộng</b></td><td class="r"><b>${vn(s.tong_sl)}</b></td><td></td><td></td></tr>
      </tbody></table>
      <table class="tot">${s.totals.map(([k, v]) => `<tr><td>${escHtml(k)}</td><td class="r">${vn(v)}</td></tr>`).join('')}</table>`).join('');
    const w = window.open('', '_blank', 'width=900,height=700');
    if (!w) { message.warning('Trình duyệt đang chặn cửa sổ in — hãy cho phép popup.'); return; }
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escHtml(h.so_ct)}</title>
      <style>body{font-family:Arial,sans-serif;font-size:13px;padding:24px;color:#111}
      h2{text-align:center;margin:0 0 4px} h4{margin:14px 0 4px} .sub{text-align:center;margin-bottom:16px;color:#444}
      table{width:100%;border-collapse:collapse;margin-top:8px} th,td{border:1px solid #888;padding:5px 7px}
      th{background:#eee} .r{text-align:right} .c{text-align:center} .info div{margin:3px 0}
      table.tot{width:320px;margin-left:auto} table.tot td{border:none;padding:2px 7px}
      .sign{display:flex;justify-content:space-around;margin-top:40px;text-align:center}</style></head><body>
      <h2>${escHtml(h.loai).toUpperCase()}</h2>
      <div class="sub">Số: ${escHtml(h.so_ct)} — Ngày ${escHtml(fmtNgay(h.ngay_ct))}</div>
      <div class="info">
        <div><b>${h.huong === 'nhap' ? 'Nhà cung cấp' : 'Khách hàng'}:</b> ${escHtml(doiTuong)} ${h.ma_doi_tuong ? '(' + escHtml(h.ma_doi_tuong) + ')' : ''}</div>
        ${(bh?.dia_chi || h.dia_chi) ? `<div><b>Địa chỉ:</b> ${escHtml(bh?.dia_chi || h.dia_chi)}</div>` : ''}
        <div><b>Diễn giải:</b> ${escHtml(h.dien_giai)}</div>
        <div><b>Ngày hạch toán:</b> ${escHtml(fmtNgay(h.ngay_hach_toan))}</div>
      </div>
      ${secHtml}
      <div class="sign"><div>Người lập phiếu<br/><br/><br/></div><div>Thủ kho<br/><br/><br/></div><div>${h.huong === 'nhap' ? 'Người giao hàng' : 'Người nhận hàng'}<br/><br/><br/></div></div>
      <script>window.onload=function(){window.print()}<\/script></body></html>`);
    w.document.close();
  };

  const h = ct?.header;
  const sections = ct ? buildSections(ct) : [];
  const label = { color: C.sub, fontSize: 12, width: 110, display: 'inline-block' };
  return (
    <Modal
      open={!!target} onCancel={onClose} width={900} destroyOnHidden
      title={h ? h.loai : 'Chứng từ'}
      footer={[
        <Button key="print" icon={<PrinterOutlined />} onClick={handlePrint} disabled={!ct}>In phiếu</Button>,
        <Button key="close" type="primary" onClick={onClose}>Đóng</Button>,
      ]}
    >
      <Spin spinning={loading}>
        {err && <Alert type="warning" showIcon message={err} />}
        {ct && (
          <div style={{ color: C.text }}>
            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'4px 24px', marginBottom:12, fontSize:13 }}>
              <div><span style={label}>Số chứng từ</span><b>{h.so_ct}</b></div>
              <div><span style={label}>Ngày hạch toán</span>{fmtNgay(h.ngay_hach_toan)}</div>
              <div><span style={label}>{h.huong === 'nhap' ? 'Nhà cung cấp' : 'Khách hàng'}</span>{h.ten_doi_tuong || '—'}{h.ma_doi_tuong ? ` (${h.ma_doi_tuong})` : ''}</div>
              <div><span style={label}>Ngày chứng từ</span>{fmtNgay(h.ngay_ct)}</div>
              <div style={{ gridColumn:'1 / -1' }}><span style={label}>Diễn giải</span>{h.dien_giai || '—'}</div>
              {h.dia_chi && <div style={{ gridColumn:'1 / -1' }}><span style={label}>Địa chỉ</span>{h.dia_chi}</div>}
              {ct.ban_hang?.length > 0 && (
                <div style={{ gridColumn:'1 / -1' }}><span style={label}>Tham chiếu</span>
                  {ct.ban_hang.map(b => b.so_ct).join(', ')}</div>
              )}
            </div>
            {h.huong === 'xuat' && !ct.ban_hang?.length && (
              <Alert type="info" showIcon style={{ marginBottom: 10 }}
                message={ct.ban_hang_loi
                  ? 'Không đọc được chứng từ bán hàng liên kết — đang hiện giá vốn theo sổ kho.'
                  : 'Phiếu xuất này không liên kết chứng từ bán hàng — đơn giá và thành tiền là giá vốn theo sổ kho.'} />
            )}
            {sections.map(s => <CtLinesTable key={s.key} s={s} />)}
          </div>
        )}
      </Spin>
    </Modal>
  );
}

export function ChiTietPanel({ hang, initialRange, onBack }) {
  const [ctTarget, setCtTarget] = useState(null);
  const cols = useResizableColumns('tonkho-chitiet',
    [140, 100, 260, 120, 55, 100, 90, 110, 90, 110, 90], { flexIndex: 2 });
  const [range, setRange]     = useState(initialRange);
  const [data, setData]       = useState(null);
  const [loading, setLoad]    = useState(false);

  const load = useCallback(async (r) => {
    setLoad(true);
    try {
      const res = await api.get('/tonkho/chi-tiet', {
        params: {
          ma_hang:  hang.ma_hang,
          kho:      hang.kho,
          tu_ngay:  r[0]?.format('YYYY-MM-DD'),
          den_ngay: r[1]?.format('YYYY-MM-DD'),
        },
      });
      setData(res.data);
    } catch (e) {
      message.error('Lỗi tải chi tiết: ' + e.message);
    } finally {
      setLoad(false);
    }
  }, [hang.ma_hang, hang.kho]);

  React.useEffect(() => { load(range); }, []);

  const handleRangeChange = v => {
    if (!v) return;
    setRange(v);
    load(v);
  };

  const grouped  = data ? groupBy(data.data, r => dayjs(r.ngay_hach_toan).format('YYYY-MM-DD')) : {};
  const ngayList = Object.keys(grouped).sort();
  const tongNhap = data?.data.reduce((s, r) => s + Number(r.nhap_sl || 0), 0) || 0;
  const tongXuat = data?.data.reduce((s, r) => s + Number(r.xuat_sl || 0), 0) || 0;
  const dauKySL  = Number(data?.dau_ky_sl || 0);
  const dauKyDonGia = Number(data?.dau_ky_don_gia || 0);

  return (
    <div>
      {/* Header */}
      <div style={{
        display:'flex', alignItems:'center', gap:12,
        marginBottom:16, paddingBottom:14,
        borderBottom:`1px solid ${C.border}`,
        flexWrap:'wrap',
      }}>
        <Button icon={<ArrowLeftOutlined />} onClick={onBack} size="small">Quay lại</Button>
        <div style={{
          width:36, height:36, borderRadius:8, flexShrink:0,
          background:'#dbeafe', color:'#1d4ed8',
          display:'flex', alignItems:'center', justifyContent:'center', fontSize:12, fontWeight:700,
        }}>
          <InboxOutlined />
        </div>
        <div>
          <div style={{ fontWeight:600, fontSize:15, color:C.text }}>{data?.ten_hang || hang.ten_hang}</div>
          <div style={{ fontSize:12, color:C.sub, marginTop:2 }}>
            <Text code style={{ fontSize:11 }}>{hang.ma_hang}</Text>
            &nbsp;·&nbsp;{hang.kho}
          </div>
        </div>

        {/* Lọc ngày ngay trong chi tiết */}
        <div style={{ display:'flex', alignItems:'center', gap:8, marginLeft:8 }}>
          <RangePicker
            value={range}
            onChange={handleRangeChange}
            format="DD/MM/YYYY"
            size="small"
            presets={[
              { label:'Tháng này',   value:[dayjs().startOf('month'), dayjs()] },
              { label:'Tháng trước', value:[dayjs().subtract(1,'month').startOf('month'), dayjs().subtract(1,'month').endOf('month')] },
              { label:'Quý này',     value:[dayjs().startOf('quarter'), dayjs()] },
              { label:'Năm nay',     value:[dayjs().startOf('year'), dayjs()] },
            ]}
          />
          <Button size="small" icon={<ReloadOutlined />} onClick={() => load(range)} />
        </div>

        {/* Mini summary */}
        {data && (
          <div style={{ marginLeft:'auto', display:'flex', gap:20, fontSize:13 }}>
            <div style={{ textAlign:'right' }}>
              <div style={{ fontSize:11, color:C.sub, textTransform:'uppercase', letterSpacing:'0.04em' }}>Tồn đầu kỳ</div>
              <div style={{ fontWeight:700, color:C.text }}>{dauKySL.toLocaleString('vi-VN')}</div>
              {dauKyDonGia > 0 && <div style={{ fontSize:11, color:C.muted }}>{fmt(dauKyDonGia)}/cái</div>}
            </div>
            <div style={{ textAlign:'right' }}>
              <div style={{ fontSize:11, color:C.nhap, textTransform:'uppercase', letterSpacing:'0.04em' }}>Nhập kỳ</div>
              <div style={{ fontWeight:700, color:C.nhap }}>+{tongNhap.toLocaleString('vi-VN')}</div>
            </div>
            <div style={{ textAlign:'right' }}>
              <div style={{ fontSize:11, color:C.xuat, textTransform:'uppercase', letterSpacing:'0.04em' }}>Xuất kỳ</div>
              <div style={{ fontWeight:700, color:C.xuat }}>-{tongXuat.toLocaleString('vi-VN')}</div>
            </div>
            <div style={{ textAlign:'right' }}>
              <div style={{ fontSize:11, color:C.ton, textTransform:'uppercase', letterSpacing:'0.04em' }}>Tồn cuối kỳ</div>
              <div style={{ fontWeight:700, color:C.ton, fontSize:16 }}>
                {(dauKySL + tongNhap - tongXuat).toLocaleString('vi-VN')}
              </div>
            </div>
          </div>
        )}
      </div>

      <Spin spinning={loading}>
        {!data ? null : (
          <>
            {/* Badge đầu kỳ */}
            <div style={{
              display:'inline-flex', alignItems:'center', gap:8,
              padding:'7px 14px', marginBottom:16,
              background:C.cardBg, border:`1px solid ${C.border}`,
              borderRadius:6, fontSize:14,
            }}>
              <span style={{ color:C.sub }}>Tồn đầu kỳ:</span>
              <span style={{ fontWeight:600, color:C.text }}>{dauKySL.toLocaleString('vi-VN')}</span>
              {dauKyDonGia > 0 && (
                <Tag color="blue" style={{ margin:0, fontSize:14 }}>
                  Đơn giá: {fmt(dauKyDonGia)}
                </Tag>
              )}
              <span style={{ color:C.muted, fontSize:12 }}>· {data.data.length} dòng phát sinh</span>
              <ResetWidthsButton cols={cols} />
            </div>

            {ngayList.length === 0
              ? <Empty description="Không có phát sinh trong kỳ" style={{ padding:'32px 0' }} />
              : ngayList.map(ngay => {
                  const rows    = grouped[ngay];
                  const tNhap   = rows.reduce((s, r) => s + Number(r.nhap_sl || 0), 0);
                  const tXuat   = rows.reduce((s, r) => s + Number(r.xuat_sl || 0), 0);
                  const tonCuoi = rows[rows.length - 1]?.ton_sl ?? 0;

                  return (
                    <div key={ngay} style={{ marginBottom:14 }}>
                      <div style={{
                        display:'flex', alignItems:'center', gap:8,
                        padding:'7px 12px',
                        background:C.groupBg,
                        border:`1px solid ${C.border}`,
                        borderBottom:'none',
                        borderRadius:'8px 8px 0 0',
                      }}>
                        <CalendarOutlined style={{ color:C.sub, fontSize:12 }} />
                        <span style={{ fontWeight:600, fontSize:13, color:C.text }}>
                          {dayjs(ngay).format('dddd, DD/MM/YYYY').replace(/^\w/, c => c.toUpperCase())}
                        </span>
                        <div style={{ marginLeft:'auto', display:'flex', gap:16, fontSize:12 }}>
                          {tNhap > 0 && <span style={{ color:C.text }}>Nhập: <span style={{ color:C.nhap, fontWeight:600 }}>+{tNhap.toLocaleString('vi-VN')}</span></span>}
                          {tXuat > 0 && <span style={{ color:C.text }}>Xuất: <span style={{ color:C.xuat, fontWeight:600 }}>-{tXuat.toLocaleString('vi-VN')}</span></span>}
                          <span style={{ color:C.sub }}>Tồn: <span style={{ color:C.ton, fontWeight:600 }}>{Number(tonCuoi).toLocaleString('vi-VN')}</span></span>
                        </div>
                      </div>

                      <div style={{ border:`1px solid ${C.border}`, borderRadius:'0 0 8px 8px', overflow:'hidden' }}>
                        <div ref={cols.containerRef} style={{
                          overflowX:'auto', maxWidth:'100%',
                          WebkitOverflowScrolling:'touch', overscrollBehaviorX:'contain',
                        }}>
                        <table style={cols.tableStyle}>
                          <ResizableColGroup widths={cols.widths} />
                          <thead>
                            <tr>
                              <th style={{ ...thS(C,'left'), width:140 }}>Số chứng từ{cols.handle(0)}</th>
                              <th style={{ ...thS(C,'left'), width:100 }}>Ngày CT{cols.handle(1)}</th>
                              <th style={{ ...thS(C,'left'), minWidth:200 }}>Diễn giải{cols.handle(2)}</th>
                              <th style={{ ...thS(C,'left'), width:120 }}>Tên kho{cols.handle(3)}</th>
                              <th style={{ ...thS(C,'center'), width:55 }}>ĐVT{cols.handle(4)}</th>
                              <th style={{ ...thS(C,'right'), width:100 }}>Đơn giá{cols.handle(5)}</th>
                              <th style={{ ...thS(C,'right'), width:90, color:C.nhap }}>Nhập SL{cols.handle(6)}</th>
                              <th style={{ ...thS(C,'right'), width:110, color:C.nhap }}>Nhập GT{cols.handle(7)}</th>
                              <th style={{ ...thS(C,'right'), width:90, color:C.xuat }}>Xuất SL{cols.handle(8)}</th>
                              <th style={{ ...thS(C,'right'), width:110, color:C.xuat }}>Xuất GT{cols.handle(9)}</th>
                              <th style={{ ...thS(C,'right'), width:90, color:C.ton, borderRight:'none' }}>Tồn SL{cols.handle(10)}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rows.map((r, i) => (
                              <tr key={i} style={{ background:i%2===0?C.rowOdd:C.rowEven, cursor:'pointer' }}
                                onClick={() => setCtTarget({ ref_id: r.ref_id, so_ct: r.so_ct })}
                                onMouseEnter={e => e.currentTarget.style.background = C.rowHover}
                                onMouseLeave={e => e.currentTarget.style.background = i%2===0?C.rowOdd:C.rowEven}>
                                <td style={tdS(C,'left')}>
                                  <Tooltip title="Bấm để xem chứng từ">
                                    <Text code style={{ fontSize:11, color:'#1677ff', textDecoration:'underline' }}>{r.so_ct}</Text>
                                  </Tooltip>
                                </td>
                                <td style={{ ...tdS(C,'left'), color:C.sub }}>{dayjs(r.ngay_ct||r.ngay_hach_toan).format('DD/MM/YYYY')}</td>
                                <td style={tdS(C,'left')}>
                                  <span title={r.dien_giai}>{r.dien_giai || <span style={{ color:C.muted }}>—</span>}</span>
                                </td>
                                <td style={{ ...tdS(C,'left'), color:C.sub }}>{r.kho || <span style={{ color:C.muted }}>—</span>}</td>
                                <td style={{ ...tdS(C,'center'), color:C.sub }}>{r.dvt || '—'}</td>
                                <td style={tdS(C)}>
                                  {Number(r.don_gia)>0 ? <span style={{ color:C.sub }}>{fmt(r.don_gia)}</span> : <span style={{ color:C.muted }}>—</span>}
                                </td>
                                <td style={tdS(C)}>
                                  {Number(r.nhap_sl)>0 ? <span style={{ color:C.nhap, fontWeight:500 }}>+{Number(r.nhap_sl).toLocaleString('vi-VN')}</span> : <span style={{ color:C.muted }}>—</span>}
                                </td>
                                <td style={tdS(C)}>
                                  {Number(r.nhap_gt)>0 ? <span style={{ color:C.nhap }}>{fmt(r.nhap_gt)}</span> : <span style={{ color:C.muted }}>—</span>}
                                </td>
                                <td style={tdS(C)}>
                                  {Number(r.xuat_sl)>0 ? <span style={{ color:C.xuat, fontWeight:500 }}>-{Number(r.xuat_sl).toLocaleString('vi-VN')}</span> : <span style={{ color:C.muted }}>—</span>}
                                </td>
                                <td style={tdS(C)}>
                                  {Number(r.xuat_gt)>0 ? <span style={{ color:C.xuat }}>{fmt(r.xuat_gt)}</span> : <span style={{ color:C.muted }}>—</span>}
                                </td>
                                <td style={{ ...tdS(C), borderRight:'none' }}>
                                  <span style={{ fontWeight:600, color:Number(r.ton_sl)<=0?C.warn:C.ton }}>
                                    {Number(r.ton_sl).toLocaleString('vi-VN')}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        </div>
                      </div>
                    </div>
                  );
                })
            }
          </>
        )}
      </Spin>
      <ChungTuModal target={ctTarget} onClose={() => setCtTarget(null)} />
    </div>
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────
export default function TonKho() {
  const C = React.useMemo(() => getC(), []);

  const [range, setRange]         = useState([dayjs().startOf('month'), dayjs()]);
  const [rawData, setRawData]     = useState([]);
  const [danhSachKho, setKhoList] = useState([]);
  const [loading, setLoading]     = useState(false);
  const [loaded, setLoaded]       = useState(false);
  const [selectedHang, setHang]   = useState(null);
  const [filters, setFilters]     = useState({ q:'', kho:'', slow:'' });
  const [fromCache, setFromCache] = useState(false);
  const [cacheNote, setCacheNote] = useState('');

  const handleSelect = useCallback(r => setHang(r), []);
  const handleFilter = useCallback(patch => setFilters(f => ({ ...f, ...patch })), []);

  async function loadData() {
    setLoading(true);
    try {
      const r = await api.get('/tonkho/tong-hop', {
        params: {
          tu_ngay:  range[0]?.format('YYYY-MM-DD'),
          den_ngay: range[1]?.format('YYYY-MM-DD'),
        },
      });
      setRawData(r.data.data || []);
      setKhoList(r.data.danhSachKho || []);
      setLoaded(true);
      setFilters({ q:'', kho:'', slow:'' });
      setFromCache(!!r.data.from_cache);
      setCacheNote(r.data.cache_note || '');
    } catch (e) {
      message.error('Lỗi tải tồn kho: ' + e.message);
    } finally {
      setLoading(false);
    }
  }

  const khoFilteredData = useMemo(() => {
    if (!filters.kho) return rawData;
    return rawData.filter(r => r.kho === filters.kho);
  }, [rawData, filters.kho]);

  const filteredData = useMemo(() => {
    let d = khoFilteredData;
    if (filters.q) {
      const q = filters.q.toLowerCase();
      d = d.filter(r => (r.ma_hang||'').toLowerCase().includes(q) || (r.ten_hang||'').toLowerCase().includes(q));
    }
    if (filters.slow) {
      const b = SLOW_BUCKETS.find(x => x.value === filters.slow);
      const refDate = range[1] || dayjs();
      d = d.filter(r => {
        if (Number(r.cuoi_ky_sl) <= 0) return false;   // chỉ xét hàng còn tồn
        if (b.none) return !r.ngay_ban_gan_nhat;
        if (!r.ngay_ban_gan_nhat) return b.max === Infinity;   // chưa bán lần nào ⇒ thuộc nhóm chậm nhất
        const days = calcChuaBan(r, refDate).days;
        return days >= b.min && days < b.max;
      });
    }
    return d;
  }, [khoFilteredData, filters.q, filters.slow, range]);

  return (
    <div style={{ minHeight:'100%', color:C.text }}>
      {selectedHang ? (
        <ChiTietPanel
          hang={selectedHang}
          initialRange={range}
          onBack={() => setHang(null)}
        />
      ) : (
        <>
          <div style={{ display:'flex', gap:8, alignItems:'center', marginBottom:20, flexWrap:'wrap' }}>
            <RangePicker
              value={range}
              onChange={(v, s) => { if (v?.[0] && v?.[1]) { setRange(v); setTimeout(loadData, 0); } else if (v) { setRange(v); } }}
              format="DD/MM/YYYY"
              presets={[
                { label:'Tháng này',   value:[dayjs().startOf('month'), dayjs()] },
                { label:'Tháng trước', value:[dayjs().subtract(1,'month').startOf('month'), dayjs().subtract(1,'month').endOf('month')] },
                { label:'Quý này',     value:[dayjs().startOf('quarter'), dayjs()] },
                { label:'Năm nay',     value:[dayjs().startOf('year'), dayjs()] },
              ]}
            />
            <Button id="btn-xem-tonkho" type="primary" icon={<SearchOutlined />} onClick={loadData} loading={loading}>
              Xem tồn kho
            </Button>
            {loaded && <Button icon={<ReloadOutlined />} onClick={loadData}>Làm mới</Button>}
            {loaded && (
              <Text style={{ color:C.sub, fontSize:12 }}>
                Từ {range[0]?.format('DD/MM/YYYY')} đến {range[1]?.format('DD/MM/YYYY')}
              </Text>
            )}
          </div>

          {loaded && fromCache && (
            <Alert
              type="warning"
              showIcon
              icon={<WarningOutlined />}
              message={cacheNote || 'Đang xem dữ liệu offline từ cache'}
              style={{ marginBottom:16 }}
            />
          )}

          {!loaded && !loading && (
            <div style={{ textAlign:'center', padding:'60px 0', color:C.muted }}>
              <InboxOutlined style={{ fontSize:40, marginBottom:12, opacity:0.3 }} />
              <div style={{ fontSize:14 }}>Chọn kỳ và nhấn <b>Xem tồn kho</b></div>
            </div>
          )}

          {(loaded || loading) && (
            <TongHopTable
              data={filteredData}
              danhSachKho={danhSachKho}
              loading={loading}
              onSelect={handleSelect}
              onFilter={handleFilter}
              filters={filters}
              refDate={(range[1] || dayjs()).format('YYYY-MM-DD')}
            />
          )}
        </>
      )}
    </div>
  );
}
