// toa-hang/frontend/src/components/ImportOrdersButton.jsx
import { useRef, useState } from 'react';
import { Button, Modal, message } from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import { apiClient } from '../api';

export default function ImportOrdersButton({ onDone }) {
  const inputRef = useRef(null);
  const [loading, setLoading] = useState(false);

  async function handleFile(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    setLoading(true);
    try {
      const { data } = await apiClient.post('/import-orders', form);
      message.success(`Đã import ${data.added} phiếu (${data.lines} dòng), bỏ qua ${data.skipped} phiếu đã có`);
      onDone?.();
    } catch (err) {
      const list = err.response?.data?.errors;
      Modal.error({
        title: 'Không import được',
        content: list
          ? list.slice(0, 15).map((t) => <div key={t}>{t}</div>)
          : err.response?.data?.error || err.message,
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Button icon={<UploadOutlined />} loading={loading} onClick={() => inputRef.current?.click()}>
        Import phiếu cũ
      </Button>
      <input ref={inputRef} type="file" accept=".xlsx,.xls" hidden onChange={handleFile} />
    </>
  );
}
