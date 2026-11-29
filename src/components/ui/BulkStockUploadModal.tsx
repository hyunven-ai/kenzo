'use client';

import { useState, useMemo, useRef } from 'react';
import Modal from './Modal';
import { createBarangsBulk, BulkBarangResult } from '@/lib/db';
import { formatRupiah } from '@/lib/utils';
import type { MsBarang, MsKategori } from '@/lib/types';

export interface BulkStockRowInput {
  rowNum: number;
  barcode: string;
  autoBarcode: boolean;
  nama: string;
  kategori: string;
  satuan: string;
  merk: string;
  supplier: string;
  qty: number;
  harga_modal: number;
  harga_jual: number;
  ukuran: string;
  warna: string;
  keterangan: string;
}

interface BulkStockUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultCategory: string;
  categories: MsKategori[];
  existingBarangs: MsBarang[];
  username?: string;
  onSuccess: () => Promise<void> | void;
}

const CSV_HEADERS = [
  'barcode',
  'nama',
  'kategori',
  'satuan',
  'merk',
  'supplier',
  'qty',
  'harga_modal',
  'harga_jual',
  'ukuran',
  'warna',
  'keterangan',
] as const;

function parseRupiahOrNumber(raw: string | undefined, fallback = 0): number {
  if (!raw) return fallback;
  const cleaned = raw
    .replace(/rp/gi, '')
    .replace(/\s+/g, '')
    .replace(/\./g, '')
    .replace(/,/g, '');
  const num = parseInt(cleaned, 10);
  return isNaN(num) || num < 0 ? fallback : num;
}

function generateRandomBarcode(usedSet: Set<string>): string {
  for (let i = 0; i < 30; i++) {
    const code = 'BRG-' + Math.floor(100000 + Math.random() * 900000);
    if (!usedSet.has(code)) {
      usedSet.add(code);
      return code;
    }
  }
  const fallback = 'BRG-' + Date.now().toString().slice(-6);
  usedSet.add(fallback);
  return fallback;
}

/**
 * Parse a single CSV/TSV line respecting quoted values
 */
function splitDelimitedLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function detectDelimiter(firstLine: string): string {
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  if (tabCount >= semiCount && tabCount >= commaCount && tabCount > 0) return '\t';
  if (semiCount > commaCount) return ';';
  return ',';
}

function normalizeHeaderName(raw: string): string {
  const key = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  const map: Record<string, string> = {
    barcode: 'barcode',
    kode: 'barcode',
    kodebarang: 'barcode',
    kodeproduk: 'barcode',
    sku: 'barcode',
    nama: 'nama',
    namabarang: 'nama',
    namaproduk: 'nama',
    produk: 'nama',
    kategori: 'kategori',
    kategoristock: 'kategori',
    satuan: 'satuan',
    unit: 'satuan',
    merk: 'merk',
    brand: 'merk',
    supplier: 'supplier',
    distributor: 'supplier',
    qty: 'qty',
    stok: 'qty',
    jumlahstok: 'qty',
    jumlah: 'qty',
    hargamodal: 'harga_modal',
    modal: 'harga_modal',
    hargabeli: 'harga_modal',
    hargajual: 'harga_jual',
    jual: 'harga_jual',
    harga: 'harga_jual',
    ukuran: 'ukuran',
    size: 'ukuran',
    warna: 'warna',
    varian: 'warna',
    keterangan: 'keterangan',
    catatan: 'keterangan',
  };
  return map[key] || raw.toLowerCase().trim();
}

export default function BulkStockUploadModal({
  isOpen,
  onClose,
  defaultCategory,
  categories,
  existingBarangs,
  username,
  onSuccess,
}: BulkStockUploadModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pasteText, setPasteText] = useState('');
  const [rows, setRows] = useState<BulkStockRowInput[]>([]);
  const [duplicateMode, setDuplicateMode] = useState<'skip' | 'restock'>('skip');
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [resultSummary, setResultSummary] = useState<BulkBarangResult | null>(null);

  const activeCategory = defaultCategory !== 'semua'
    ? defaultCategory
    : (categories[0]?.nama || 'Harga Campur');

  const existingBarcodeSet = useMemo(
    () => new Set(existingBarangs.map(b => b.barcode.trim())),
    [existingBarangs]
  );

  const parseRawTextToRows = (rawText: string) => {
    setErrorMsg('');
    setResultSummary(null);

    const lines = rawText
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .map(l => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      setErrorMsg('Data kosong. Silakan pilih file CSV atau tempel data dari Excel.');
      return;
    }

    const delimiter = detectDelimiter(lines[0]);
    const firstCols = splitDelimitedLine(lines[0], delimiter);
    const normalizedFirst = firstCols.map(normalizeHeaderName);

    // Deteksi apakah baris pertama adalah header
    const hasHeader = normalizedFirst.includes('nama') || normalizedFirst.includes('harga_jual') || normalizedFirst.includes('harga_modal');
    const colIndexMap: Record<string, number> = {};

    if (hasHeader) {
      normalizedFirst.forEach((colName, idx) => {
        if (colName && colIndexMap[colName] === undefined) {
          colIndexMap[colName] = idx;
        }
      });
    } else {
      // Asumsikan urutan standar CSV_HEADERS
      CSV_HEADERS.forEach((h, idx) => {
        colIndexMap[h] = idx;
      });
    }

    const dataLines = hasHeader ? lines.slice(1) : lines;
    if (dataLines.length === 0) {
      setErrorMsg('File hanya berisi baris header tanpa data barang.');
      return;
    }

    const usedBarcodes = new Set(existingBarcodeSet);
    const parsedRows: BulkStockRowInput[] = dataLines.map((line, i) => {
      const cols = splitDelimitedLine(line, delimiter);
      const getVal = (field: string) => {
        const idx = colIndexMap[field];
        return idx !== undefined ? (cols[idx] || '').trim() : '';
      };

      const rawBarcode = getVal('barcode');
      const autoBarcode = !rawBarcode;
      const barcode = rawBarcode || generateRandomBarcode(usedBarcodes);
      if (rawBarcode) usedBarcodes.add(rawBarcode);

      const kategoriVal = getVal('kategori') || activeCategory;
      const matchedCat = categories.find(
        c => c.nama.toLowerCase() === kategoriVal.toLowerCase()
      );

      return {
        rowNum: i + 1,
        barcode,
        autoBarcode,
        nama: getVal('nama'),
        kategori: matchedCat?.nama || kategoriVal,
        satuan: getVal('satuan') || matchedCat?.satuan_default || 'Pcs',
        merk: getVal('merk'),
        supplier: getVal('supplier'),
        qty: parseRupiahOrNumber(getVal('qty'), 0),
        harga_modal: parseRupiahOrNumber(getVal('harga_modal'), 0),
        harga_jual: parseRupiahOrNumber(getVal('harga_jual'), 0),
        ukuran: getVal('ukuran'),
        warna: getVal('warna'),
        keterangan: getVal('keterangan'),
      };
    });

    setRows(parsedRows);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = ev => {
      const text = String(ev.target?.result || '');
      setPasteText(text);
      parseRawTextToRows(text);
    };
    reader.onerror = () => {
      setErrorMsg('Gagal membaca file CSV.');
    };
    reader.readAsText(file, 'UTF-8');
    e.target.value = '';
  };

  const handleDownloadTemplate = () => {
    const sampleRows = [
      ['', 'Lilin magic', activeCategory, 'Pcs', 'Harga Campur', 'bebas', '11', '3000', '8000', '', '', ''],
      ['BRG-981434', 'Kaos Polos Combed 30s', activeCategory, 'Pcs', 'Kenzo', 'Supplier A', '24', '25000', '45000', 'L', 'Hitam', ''],
      ['', 'Jepit bintang 12', activeCategory, 'Pcs', 'Harga Campur', 'bebas', '15', '7000', '12000', '', '', ''],
    ];

    const csvLines = [
      CSV_HEADERS.join(','),
      ...sampleRows.map(r => r.map(cell => `"${cell.replace(/"/g, '""')}"`).join(',')),
    ];

    // UTF-8 BOM agar Excel langsung memisahkan kolom dengan rapi
    const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `template_upload_stok_${activeCategory.toLowerCase().replace(/\s+/g, '_')}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const evaluatedRows = useMemo(() => {
    return rows.map(row => {
      const isDuplicate = existingBarcodeSet.has(row.barcode);
      const isMissingName = !row.nama.trim();
      const isMarginNegative = row.harga_jual > 0 && row.harga_modal > 0 && row.harga_jual < row.harga_modal;

      let status: 'valid' | 'warning' | 'duplicate' | 'error' = 'valid';
      let note = 'Siap simpan';

      if (isMissingName) {
        status = 'error';
        note = 'Nama barang kosong';
      } else if (isDuplicate) {
        status = 'duplicate';
        note = duplicateMode === 'restock' ? `Restock (+${row.qty})` : 'Duplikat (akan dilewati)';
      } else if (isMarginNegative) {
        status = 'warning';
        note = 'Harga jual < modal';
      }

      return { ...row, status, note };
    });
  }, [rows, existingBarcodeSet, duplicateMode]);

  const validRows = evaluatedRows.filter(r => r.status !== 'error');
  const errorCount = evaluatedRows.filter(r => r.status === 'error').length;
  const duplicateCount = evaluatedRows.filter(r => r.status === 'duplicate').length;

  const handleRemoveRow = (rowNum: number) => {
    setRows(prev => prev.filter(r => r.rowNum !== rowNum));
  };

  const handleSubmitBulk = async () => {
    if (validRows.length === 0) {
      setErrorMsg('Tidak ada baris valid untuk disimpan.');
      return;
    }

    setUploading(true);
    setErrorMsg('');
    try {
      const payload = validRows.map(r => ({
        barcode: r.barcode,
        nama: r.nama.trim(),
        kategori: r.kategori,
        merk: r.merk.trim() || undefined,
        supplier: r.supplier.trim() || undefined,
        satuan: r.satuan || 'Pcs',
        qty: Number(r.qty) || 0,
        harga_modal: Number(r.harga_modal) || 0,
        harga_jual: Number(r.harga_jual) || 0,
        ukuran: r.ukuran.trim() || undefined,
        warna: r.warna.trim() || undefined,
        keterangan: r.keterangan.trim() || undefined,
        create_by: username,
      }));

      const res = await createBarangsBulk(payload, {
        duplicateMode,
        create_by: username,
      });

      setResultSummary(res);
      await onSuccess();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengupload data massal.');
    } finally {
      setUploading(false);
    }
  };

  const handleCloseModal = () => {
    setRows([]);
    setPasteText('');
    setErrorMsg('');
    setResultSummary(null);
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleCloseModal}
      size="lg"
      title={`📤 Upload Massal Data Stok (${activeCategory})`}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={handleCloseModal} disabled={uploading}>
            {resultSummary ? 'Tutup' : 'Batal'}
          </button>
          {!resultSummary && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleSubmitBulk}
              disabled={uploading || validRows.length === 0}
            >
              {uploading ? '⏳ Menyimpan...' : `🚀 Simpan ${validRows.length} Barang`}
            </button>
          )}
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* Panduan & Tombol Template / Upload CSV */}
        <div style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 10,
          alignItems: 'center',
          justifyContent: 'space-between',
          background: 'rgba(59, 130, 246, 0.08)',
          border: '1px solid rgba(59, 130, 246, 0.25)',
          borderRadius: 8,
          padding: 12,
        }}>
          <div style={{ fontSize: 12, lineHeight: 1.5 }}>
            <strong>1. Download Template CSV</strong> atau langsung <strong>Paste dari Excel</strong>.<br />
            <span style={{ color: 'var(--text-secondary)' }}>
              Kolom <code>barcode</code> boleh dikosongkan (otomatis dibuatkan <code>BRG-XXXXXX</code>), dan <code>kategori</code> kosong otomatis masuk ke <strong>{activeCategory}</strong>.
            </span>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleDownloadTemplate}>
              📥 Download Template CSV
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => fileInputRef.current?.click()}
            >
              📂 Pilih File CSV
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.txt"
              onChange={handleFileUpload}
              style={{ display: 'none' }}
            />
          </div>
        </div>

        {/* Area Copy-Paste dari Excel */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <label style={{ fontSize: 12, fontWeight: 600 }}>
              Atau Tempel (Paste) Langsung dari Excel / Google Sheets:
            </label>
            {pasteText && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ fontSize: 11, padding: '2px 8px' }}
                onClick={() => {
                  setPasteText('');
                  setRows([]);
                  setResultSummary(null);
                }}
              >
                Bersihkan
              </button>
            )}
          </div>
          <textarea
            className="form-control"
            rows={3}
            value={pasteText}
            onChange={e => {
              const val = e.target.value;
              setPasteText(val);
              if (val.trim()) parseRawTextToRows(val);
            }}
            placeholder={'Contoh paste dari Excel (tab/koma/titik koma):\nbarcode,nama,kategori,satuan,merk,supplier,qty,harga_modal,harga_jual\n,Lilin magic,Harga Campur,Pcs,Harga Campur,bebas,11,3000,8000'}
            style={{ fontSize: 11.5, fontFamily: 'monospace' }}
          />
        </div>

        {/* Penanganan Barcode Duplikat */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 600 }}>Jika Barcode Sudah Ada di Database:</span>
          <div style={{ display: 'flex', gap: 12, fontSize: 12 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
              <input
                type="radio"
                name="dupMode"
                checked={duplicateMode === 'skip'}
                onChange={() => setDuplicateMode('skip')}
              />
              Lewati (Skip)
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
              <input
                type="radio"
                name="dupMode"
                checked={duplicateMode === 'restock'}
                onChange={() => setDuplicateMode('restock')}
              />
              Tambah Stok (Restock)
            </label>
          </div>
        </div>

        {errorMsg && (
          <div style={{
            background: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid rgba(239, 68, 68, 0.35)',
            color: '#f87171',
            padding: '8px 12px',
            borderRadius: 6,
            fontSize: 12,
          }}>
            ⚠️ {errorMsg}
          </div>
        )}

        {resultSummary && (
          <div style={{
            background: 'rgba(16, 185, 129, 0.12)',
            border: '1px solid rgba(16, 185, 129, 0.35)',
            color: '#34d399',
            padding: '10px 14px',
            borderRadius: 8,
            fontSize: 12.5,
          }}>
            ✅ <strong>Upload Massal Selesai!</strong>{' '}
            {resultSummary.inserted.length} barang baru ditambahkan
            {resultSummary.updated.length > 0 ? `, ${resultSummary.updated.length} stok diperbarui` : ''}
            {resultSummary.skipped.length > 0 ? `, ${resultSummary.skipped.length} duplikat dilewati` : ''}.
          </div>
        )}

        {/* Tabel Preview */}
        {evaluatedRows.length > 0 && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, fontSize: 12 }}>
              <strong>Preview Data ({evaluatedRows.length} baris)</strong>
              <span style={{ color: 'var(--text-secondary)' }}>
                Valid: <strong style={{ color: '#4ade80' }}>{validRows.length}</strong>
                {duplicateCount > 0 && <> • Duplikat: <strong style={{ color: '#fbbf24' }}>{duplicateCount}</strong></>}
                {errorCount > 0 && <> • Error: <strong style={{ color: '#f87171' }}>{errorCount}</strong></>}
              </span>
            </div>
            <div style={{ maxHeight: 260, overflow: 'auto', border: '1px solid var(--border-color, #2e2e38)', borderRadius: 8 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
                <thead style={{ position: 'sticky', top: 0, background: 'var(--bg-elevated, #1e1e26)', zIndex: 1 }}>
                  <tr>
                    <th style={{ padding: '6px 8px', textAlign: 'left', borderBottom: '1px solid var(--border-color, #2e2e38)' }}>#</th>
                    <th style={{ padding: '6px 8px', textAlign: 'left', borderBottom: '1px solid var(--border-color, #2e2e38)' }}>Status</th>
                    <th style={{ padding: '6px 8px', textAlign: 'left', borderBottom: '1px solid var(--border-color, #2e2e38)' }}>Barcode</th>
                    <th style={{ padding: '6px 8px', textAlign: 'left', borderBottom: '1px solid var(--border-color, #2e2e38)' }}>Nama Barang</th>
                    <th style={{ padding: '6px 8px', textAlign: 'left', borderBottom: '1px solid var(--border-color, #2e2e38)' }}>Kategori</th>
                    <th style={{ padding: '6px 8px', textAlign: 'right', borderBottom: '1px solid var(--border-color, #2e2e38)' }}>Qty</th>
                    <th style={{ padding: '6px 8px', textAlign: 'right', borderBottom: '1px solid var(--border-color, #2e2e38)' }}>Modal</th>
                    <th style={{ padding: '6px 8px', textAlign: 'right', borderBottom: '1px solid var(--border-color, #2e2e38)' }}>Jual</th>
                    <th style={{ padding: '6px 8px', textAlign: 'center', borderBottom: '1px solid var(--border-color, #2e2e38)' }}>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {evaluatedRows.map(r => (
                    <tr key={r.rowNum} style={{ borderBottom: '1px solid var(--border-color, #2e2e38)' }}>
                      <td style={{ padding: '5px 8px', color: 'var(--text-secondary)' }}>{r.rowNum}</td>
                      <td style={{ padding: '5px 8px', whiteSpace: 'nowrap' }}>
                        <span style={{
                          color: r.status === 'error' ? '#f87171' : r.status === 'duplicate' || r.status === 'warning' ? '#fbbf24' : '#4ade80',
                          fontWeight: 600,
                        }}>
                          {r.status === 'error' ? '❌' : r.status === 'duplicate' || r.status === 'warning' ? '⚠️' : '✅'} {r.note}
                        </span>
                      </td>
                      <td style={{ padding: '5px 8px', fontFamily: 'monospace' }}>
                        {r.barcode}{r.autoBarcode ? ' ⚡' : ''}
                      </td>
                      <td style={{ padding: '5px 8px', fontWeight: 600 }}>{r.nama || '-'}</td>
                      <td style={{ padding: '5px 8px' }}>{r.kategori}</td>
                      <td style={{ padding: '5px 8px', textAlign: 'right' }}>{r.qty}</td>
                      <td style={{ padding: '5px 8px', textAlign: 'right' }}>{formatRupiah(r.harga_modal)}</td>
                      <td style={{ padding: '5px 8px', textAlign: 'right', fontWeight: 600 }}>{formatRupiah(r.harga_jual)}</td>
                      <td style={{ padding: '5px 8px', textAlign: 'center' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ padding: '1px 6px', fontSize: 11 }}
                          onClick={() => handleRemoveRow(r.rowNum)}
                          title="Hapus baris ini"
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
