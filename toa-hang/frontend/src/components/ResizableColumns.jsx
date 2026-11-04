import React, { useState, useRef, useCallback } from 'react';
import { Button, Tooltip } from 'antd';
import { UndoOutlined } from '@ant-design/icons';

// ─────────────────────────────────────────────────────────────────────────────
// Kéo giãn độ rộng cột cho bảng dùng table-layout: fixed.
//
// Cách dùng:
//   const cols = useResizableColumns('khoa-luu', [130, 260, 80, ...], { flexIndex: 1 });
//   <div ref={cols.containerRef} style={{ overflowX: 'auto' }}>
//     <table style={cols.tableStyle}>
//       <ResizableColGroup widths={cols.widths} />
//       <thead><tr><th style={{ position:'relative', overflow:'hidden' }}>Tên {cols.handle(0)}</th>…
//
// - Kéo mép phải tiêu đề cột để đổi độ rộng; bấm đúp để tự vừa nội dung (với các dòng đang hiển thị).
// - Độ rộng được nhớ theo từng trình duyệt (localStorage). Mặc định lần đầu: phần chiều rộng
//   còn dư của khung chứa được dồn vào cột `flexIndex` (giống bố cục cũ, cột dài tự giãn).
// - `reset()` đưa về mặc định.
// ─────────────────────────────────────────────────────────────────────────────

const LS_PREFIX = 'colw:v1:';
const MIN_W = 48;
const MAX_W = 900;

// CSS cho tay nắm (chèn một lần)
if (typeof document !== 'undefined' && !document.getElementById('col-resizer-css')) {
  const st = document.createElement('style');
  st.id = 'col-resizer-css';
  st.textContent = `
    .col-resizer{position:absolute;top:0;right:0;width:9px;height:100%;cursor:col-resize;z-index:5;touch-action:none;user-select:none}
    .col-resizer::after{content:"";position:absolute;top:22%;bottom:22%;right:3px;width:2px;border-radius:1px;background:transparent;transition:background .12s}
    th:hover > .col-resizer::after{background:rgba(128,128,128,.45)}
    .col-resizer:hover::after,.col-resizer.active::after{background:#1677ff !important}
  `;
  document.head.appendChild(st);
}

function loadSaved(key, n) {
  try {
    const v = JSON.parse(localStorage.getItem(LS_PREFIX + key));
    if (Array.isArray(v) && v.length === n && v.every(x => Number.isFinite(x) && x >= 30 && x <= 2000)) return v;
  } catch { /* localStorage không dùng được → dùng mặc định */ }
  return null;
}

export function useResizableColumns(storageKey, defaults, { flexIndex = -1, min = MIN_W, max = MAX_W } = {}) {
  const initialSaved = useRef(undefined);
  if (initialSaved.current === undefined) initialSaved.current = loadSaved(storageKey, defaults.length);

  const [widths, setWidths] = useState(() => initialSaved.current || defaults);
  const widthsRef = useRef(widths);
  widthsRef.current = widths;
  const filled = useRef(!!initialSaved.current); // đã có độ rộng lưu sẵn → không tự giãn lại
  const [custom, setCustom] = useState(!!initialSaved.current);

  const persist = useCallback((w) => {
    try { localStorage.setItem(LS_PREFIX + storageKey, JSON.stringify(w)); } catch { /* bỏ qua */ }
  }, [storageKey]);

  const nodeRef = useRef(null);
  const wrapNodes = useRef(new Set());
  // Dồn phần chiều rộng dư của khung chứa vào cột `flexIndex` (giữ nguyên các cột còn lại).
  const fillWidths = useCallback((cw) => {
    const sum = defaults.reduce((a, b) => a + b, 0);
    if (flexIndex < 0 || !cw || cw <= sum) return defaults;
    return defaults.map((w, i) => (i === flexIndex ? w + Math.floor(cw - sum) - 1 : w));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flexIndex]);

  // Gắn vào khung cuộn bao ngoài <table>: lần đầu tự giãn cho vừa khung.
  const containerRef = useCallback((node) => {
    if (!node) return;
    nodeRef.current = node;
    wrapNodes.current.forEach(n => { if (!n.isConnected) wrapNodes.current.delete(n); });
    wrapNodes.current.add(node);
    if (filled.current) return;
    const cw = node.clientWidth;
    if (!cw) return;
    filled.current = true;
    const next = fillWidths(cw);
    if (next !== defaults) setWidths(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fillWidths]);

  const setOne = useCallback((i, w) => {
    setWidths(prev => (prev[i] === w ? prev : prev.map((x, k) => (k === i ? w : x))));
  }, []);

  // Khi đang kéo KHÔNG setState (bảng có thể có hàng nghìn dòng → vẽ lại mỗi pixel sẽ giật).
  // Chỉ chỉnh trực tiếp <col> và chiều rộng bảng; thả tay mới cập nhật state một lần.
  const startResize = useCallback((i) => (e) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = widthsRef.current[i];
    const baseTotal = widthsRef.current.reduce((a, b) => a + b, 0);
    const el = e.currentTarget;
    el.setPointerCapture?.(e.pointerId);
    el.classList.add('active');
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    // Mọi bảng dùng chung bộ độ rộng này (vd: mỗi ngày một bảng ở màn Chi tiết)
    const tables = new Set();
    const own = el.closest('table');
    if (own) tables.add(own);
    wrapNodes.current.forEach(n => { if (n.isConnected) n.querySelectorAll('table').forEach(t => tables.add(t)); });
    const targets = [];
    tables.forEach(t => {
      const col = t.querySelector('colgroup')?.children[i];
      if (col) targets.push({ t, col });
    });

    let latest = startW;
    const move = (ev) => {
      latest = Math.min(max, Math.max(min, Math.round(startW + ev.clientX - startX)));
      const total = baseTotal - startW + latest;
      targets.forEach(({ t, col }) => {
        col.style.width = latest + 'px';
        t.style.width = total + 'px';
        t.style.minWidth = total + 'px';
      });
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.classList.remove('active');
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      const next = widthsRef.current.map((x, k) => (k === i ? latest : x));
      setWidths(next);
      persist(next);
      setCustom(true);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }, [max, min, persist]);

  // Bấm đúp: vừa khít nội dung dài nhất trong các dòng đang render.
  const autoFit = useCallback((i) => (e) => {
    e.preventDefault();
    e.stopPropagation();
    const table = e.currentTarget.closest('table');
    if (!table) return;
    let best = min;
    table.querySelectorAll('tr').forEach(tr => {
      const cell = tr.children[i];
      if (!cell || cell.colSpan > 1) return;
      best = Math.max(best, cell.scrollWidth + 4);
    });
    const w = Math.min(max, Math.round(best));
    setOne(i, w);
    persist(widthsRef.current.map((x, k) => (k === i ? w : x)));
    setCustom(true);
  }, [max, min, persist, setOne]);

  const handle = useCallback((i) => (
    <span
      className="col-resizer"
      role="separator"
      aria-orientation="vertical"
      title="Kéo để chỉnh độ rộng cột · bấm đúp để vừa nội dung"
      onPointerDown={startResize(i)}
      onDoubleClick={autoFit(i)}
      onClick={(e) => e.stopPropagation()}
    />
  ), [startResize, autoFit]);

  const reset = useCallback(() => {
    try { localStorage.removeItem(LS_PREFIX + storageKey); } catch { /* bỏ qua */ }
    filled.current = true;
    setWidths(fillWidths(nodeRef.current?.clientWidth || 0));
    setCustom(false);
  }, [storageKey, fillWidths]);

  const total = widths.reduce((a, b) => a + b, 0);
  const tableStyle = {
    width: total, minWidth: total, tableLayout: 'fixed', borderCollapse: 'collapse',
  };

  return { widths, total, tableStyle, containerRef, handle, reset, custom };
}

export function ResizableColGroup({ widths }) {
  return (
    <colgroup>
      {widths.map((w, i) => <col key={i} style={{ width: w }} />)}
    </colgroup>
  );
}

// Nút nhỏ "Đặt lại cột" — chỉ hiện khi người dùng đã chỉnh độ rộng.
export function ResetWidthsButton({ cols }) {
  if (!cols.custom) return null;
  return (
    <Tooltip title="Đưa độ rộng các cột về mặc định">
      <Button size="small" type="text" icon={<UndoOutlined />} onClick={cols.reset}
        style={{ fontSize: 12, color: 'var(--text-sub)' }}>
        Đặt lại cột
      </Button>
    </Tooltip>
  );
}
