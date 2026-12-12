'use client';

import { useState, useEffect, useMemo, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import BarcodeGenerator from '@/components/ui/BarcodeGenerator';
import PrintBarcodeLabel, { LabelPrintItem } from '@/components/ui/PrintBarcodeLabel';
import Modal from '@/components/ui/Modal';
import { getBarangs, getKategoris } from '@/lib/db';
import { formatRupiah } from '@/lib/utils';
import {
  BarcodeLabelSettings,
  BARCODE_LABEL_PRESETS,
  DEFAULT_BARCODE_LABEL_SETTINGS,
  getBarcodeLabelSettings,
  saveBarcodeLabelSettings,
} from '@/lib/barcodeSettings';
import {
  getLabelPrinterSettings,
  saveLabelPrinterSettings,
  LabelPrinterSettings,
  DEFAULT_LABEL_PRINTER_SETTINGS,
} from '@/lib/labelPrinterSettings';
import {
  connectLabelBluetoothPrinter,
  disconnectLabelBluetoothPrinter,
  getActiveLabelBluetoothPrinter,
  executeLabelPrintJob,
  executeTestLabelPrint,
  LabelBluetoothInfo,
} from '@/lib/labelPrinterManager';
import { isWebBluetoothSupported } from '@/lib/bluetoothPrinter';
import type { MsBarang, MsKategori } from '@/lib/types';

export default function BarcodePage() {
  const router = useRouter();

  const handleBack = () => {
    router.push('/dashboard');
  };

  const [items, setItems] = useState<MsBarang[]>([]);
  const [categories, setCategories] = useState<MsKategori[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedKategori, setSelectedKategori] = useState('semua');
  const [filterStok, setFilterStok] = useState<'semua' | 'ada' | 'habis'>('semua');

  // Selected items map: { id: boolean }
  const [selectedIds, setSelectedIds] = useState<Record<number, boolean>>({});
  // Custom print qty per item: { id: number }
  const [printQuantities, setPrintQuantities] = useState<Record<number, number>>({});

  // Label Settings state
  const [settings, setSettings] = useState<BarcodeLabelSettings>(DEFAULT_BARCODE_LABEL_SETTINGS);
  const [customWidthStr, setCustomWidthStr] = useState<string>('40');
  const [customHeightStr, setCustomHeightStr] = useState<string>('30');
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [singlePrintItem, setSinglePrintItem] = useState<MsBarang | null>(null);

  // Label Printer Settings & Connection State
  const [printerModalOpen, setPrinterModalOpen] = useState(false);
  const [labelPrinterSettings, setLabelPrinterSettings] = useState<LabelPrinterSettings>(DEFAULT_LABEL_PRINTER_SETTINGS);
  const [labelBtPrinter, setLabelBtPrinter] = useState<LabelBluetoothInfo | null>(null);
  const [connectingLabelBt, setConnectingLabelBt] = useState(false);
  const [bluetoothLabelError, setBluetoothLabelError] = useState<string | null>(null);
  const [isPrintingDirect, setIsPrintingDirect] = useState(false);
  const [printProgressPct, setPrintProgressPct] = useState<number | null>(null);
  const [printToastMsg, setPrintToastMsg] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Active print queue for physical printing
  const [printQueue, setPrintQueue] = useState<LabelPrintItem[]>([]);
  const [, startTransition] = useTransition();

  const loadData = async () => {
    setLoading(true);
    try {
      const [barangsData, katsData] = await Promise.all([
        getBarangs(),
        getKategoris(),
      ]);
      setItems(barangsData);
      setCategories(katsData);

      // Initialize print quantities matching stock count or default 1
      const initialQtys: Record<number, number> = {};
      barangsData.forEach(b => {
        initialQtys[b.id] = Math.max(1, b.qty || 1);
      });
      setPrintQuantities(initialQtys);
    } catch (err) {
      console.error('Gagal memuat produk barcode:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const s = getBarcodeLabelSettings();
    setSettings(s);
    setCustomWidthStr(String(s.widthMm));
    setCustomHeightStr(String(s.heightMm));
    loadData();

    // Sinkronkan tema Dark/Light Mode (karena /barcode tidak dibungkus AdminLayout)
    const savedTheme = localStorage.getItem('theme');
    const isDark = savedTheme === 'dark' || (!savedTheme && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', isDark);

    // Inisialisasi status printer label & daftarkan listener
    const refreshPrinterInfo = () => {
      setLabelPrinterSettings(getLabelPrinterSettings());
      setLabelBtPrinter(getActiveLabelBluetoothPrinter());
    };
    refreshPrinterInfo();

    window.addEventListener('label-printer-settings-updated', refreshPrinterInfo);
    window.addEventListener('label-printer-status-changed', refreshPrinterInfo);
    return () => {
      window.removeEventListener('label-printer-settings-updated', refreshPrinterInfo);
      window.removeEventListener('label-printer-status-changed', refreshPrinterInfo);
    };
  }, []);

  // Filtered product items
  const filteredItems = useMemo(() => {
    return items.filter(item => {
      const q = search.toLowerCase();
      const matchSearch =
        !search.trim() ||
        (item.nama && item.nama.toLowerCase().includes(q)) ||
        (item.barcode && item.barcode.toLowerCase().includes(q)) ||
        (item.kategori && item.kategori.toLowerCase().includes(q)) ||
        (item.merk && item.merk.toLowerCase().includes(q));

      const matchKat = selectedKategori === 'semua' || item.kategori === selectedKategori;
      const matchStok =
        filterStok === 'semua' ||
        (filterStok === 'ada' && (item.qty || 0) > 0) ||
        (filterStok === 'habis' && (item.qty || 0) <= 0);

      return matchSearch && matchKat && matchStok;
    });
  }, [items, search, selectedKategori, filterStok]);

  // Total summary calculation
  const totalProducts = items.length;
  const totalStock = items.reduce((acc, cur) => acc + (cur.qty || 0), 0);

  // Selected items count
  const selectedCount = Object.values(selectedIds).filter(Boolean).length;
  const totalLabelsSelected = useMemo(() => {
    let count = 0;
    items.forEach(item => {
      if (selectedIds[item.id]) {
        count += printQuantities[item.id] || 1;
      }
    });
    return count;
  }, [items, selectedIds, printQuantities]);

  const toggleSelectAll = (checked: boolean) => {
    const updated: Record<number, boolean> = {};
    if (checked) {
      filteredItems.forEach(i => {
        updated[i.id] = true;
      });
    }
    setSelectedIds(updated);
  };

  const toggleSelect = (id: number) => {
    setSelectedIds(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const setQty = (id: number, val: number) => {
    setPrintQuantities(prev => ({ ...prev, [id]: Math.max(1, Math.min(999, val)) }));
  };

  const updateSettings = (partial: Partial<BarcodeLabelSettings>) => {
    setSettings(prev => ({ ...prev, ...partial }));
    saveBarcodeLabelSettings(partial);
  };

  const handleApplyPreset = (presetId: string) => {
    if (presetId === 'custom') {
      updateSettings({ presetId: 'custom' });
      const widthInput = document.getElementById('input-custom-width') as HTMLInputElement | null;
      if (widthInput) widthInput.focus();
      return;
    }
    const preset = BARCODE_LABEL_PRESETS.find(p => p.id === presetId);
    if (!preset) return;
    setCustomWidthStr(String(preset.widthMm));
    setCustomHeightStr(String(preset.heightMm));
    updateSettings({
      presetId,
      widthMm: preset.widthMm,
      heightMm: preset.heightMm,
      columns: preset.columns || 1,
      columnGapMm: preset.columnGapMm || 2,
      sideMarginMm: preset.sideMarginMm ?? 0,
      offsetYMm: preset.offsetYMm ?? 0,
      offsetXMm: preset.offsetXMm ?? 0,
      paperMode: 'roll_sticker', // Preset stiker otomatis menggunakan Roll Stiker agar pas di gap
    });
  };

  const handleUpdateSetting = <K extends keyof BarcodeLabelSettings>(key: K, val: BarcodeLabelSettings[K]) => {
    updateSettings({ [key]: val });
  };

  const handleWidthChange = (valStr: string) => {
    setCustomWidthStr(valStr);
    const num = parseInt(valStr, 10);
    if (!isNaN(num) && num > 0) {
      updateSettings({
        widthMm: num,
        presetId: 'custom',
      });
    }
  };

  const handleWidthBlur = () => {
    let num = parseInt(customWidthStr, 10);
    if (isNaN(num) || num < 15) num = 40;
    if (num > 120) num = 120;
    setCustomWidthStr(String(num));
    updateSettings({
      widthMm: num,
      presetId: 'custom',
    });
  };

  const handleHeightChange = (valStr: string) => {
    setCustomHeightStr(valStr);
    const num = parseInt(valStr, 10);
    if (!isNaN(num) && num > 0) {
      updateSettings({
        heightMm: num,
        presetId: 'custom',
      });
    }
  };

  const handleHeightBlur = () => {
    let num = parseInt(customHeightStr, 10);
    if (isNaN(num) || num < 10) num = 30;
    if (num > 150) num = 150;
    setCustomHeightStr(String(num));
    updateSettings({
      heightMm: num,
      presetId: 'custom',
    });
  };

  // Trigger Print for Single Item
  const handlePrintSingle = (item: MsBarang) => {
    setSinglePrintItem(item);
    const qty = printQuantities[item.id] || 1;
    const queue: LabelPrintItem[] = [{
      id: item.id,
      barcode: item.barcode || `KZ-${item.id}`,
      nama: item.nama,
      harga_jual: item.harga_jual || 0,
      kategori: item.kategori,
      warna: item.warna,
      ukuran: item.ukuran,
      qtyPrint: qty,
    }];
    setPrintQueue(queue);
    setPreviewModalOpen(true);
  };

  // Trigger Print for Batch Selected Items
  const handlePrintSelected = () => {
    const queue: LabelPrintItem[] = [];
    items.forEach(item => {
      if (selectedIds[item.id]) {
        queue.push({
          id: item.id,
          barcode: item.barcode || `KZ-${item.id}`,
          nama: item.nama,
          harga_jual: item.harga_jual || 0,
          kategori: item.kategori,
          warna: item.warna,
          ukuran: item.ukuran,
          qtyPrint: printQuantities[item.id] || 1,
        });
      }
    });

    if (queue.length === 0) {
      alert('Pilih minimal 1 produk terlebih dahulu.');
      return;
    }

    setSinglePrintItem(null);
    setPrintQueue(queue);
    setPreviewModalOpen(true);
  };

  const showToast = (text: string, type: 'success' | 'error' | 'info' = 'info') => {
    setPrintToastMsg({ text, type });
    setTimeout(() => setPrintToastMsg(null), 4000);
  };

  const handleConnectBluetooth = async () => {
    setConnectingLabelBt(true);
    setBluetoothLabelError(null);
    try {
      const info = await connectLabelBluetoothPrinter();
      showToast(`Printer "${info.name}" berhasil terhubung!`, 'success');
    } catch (err: any) {
      if (err.name !== 'NotFoundError') {
        setBluetoothLabelError(err.message || 'Gagal memindai perangkat Bluetooth.');
      }
    } finally {
      setConnectingLabelBt(false);
    }
  };

  const handleDisconnectBluetooth = async () => {
    try {
      await disconnectLabelBluetoothPrinter();
      showToast('Koneksi printer label diputuskan.', 'info');
    } catch (err: any) {
      console.error('Gagal disconnect printer label:', err);
    }
  };

  const handleDirectPrintBluetooth = async (targetQueue?: LabelPrintItem[]) => {
    const queueToPrint = targetQueue || (printQueue.length > 0 ? printQueue : (previewSample ? [
      {
        id: previewSample.id || 0,
        barcode: previewSample.barcode || 'KZ-SAMPLE',
        nama: previewSample.nama || 'Contoh Produk',
        harga_jual: previewSample.harga_jual || 0,
        kategori: previewSample.kategori,
        warna: previewSample.warna,
        ukuran: previewSample.ukuran,
        qtyPrint: 1,
      }
    ] : []));

    if (queueToPrint.length === 0) {
      showToast('Pilih minimal 1 produk untuk dicetak.', 'error');
      return;
    }

    setIsPrintingDirect(true);
    setPrintProgressPct(0);
    try {
      const res = await executeLabelPrintJob(
        queueToPrint,
        settings,
        labelPrinterSettings,
        (pct) => setPrintProgressPct(pct)
      );

      if (res.success) {
        showToast(res.message, 'success');
        setPreviewModalOpen(false);
      } else {
        showToast(res.message + (res.error ? `: ${res.error}` : ''), 'error');
      }
    } catch (err: any) {
      showToast(`Gagal mencetak: ${err.message}`, 'error');
    } finally {
      setIsPrintingDirect(false);
      setPrintProgressPct(null);
    }
  };

  const handleTestPrintLabel = async () => {
    setIsPrintingDirect(true);
    try {
      const res = await executeTestLabelPrint(settings, labelPrinterSettings);
      if (res.success) {
        showToast(res.message, 'success');
      } else {
        showToast(res.message + (res.error ? `: ${res.error}` : ''), 'error');
      }
    } catch (err: any) {
      showToast(`Gagal tes cetak: ${err.message}`, 'error');
    } finally {
      setIsPrintingDirect(false);
    }
  };

  const handleSavePrinterSettings = (newSettings: Partial<LabelPrinterSettings>) => {
    const updated = saveLabelPrinterSettings(newSettings);
    setLabelPrinterSettings(updated);
    showToast('Pengaturan printer label tersimpan!', 'success');
  };

  const executeThermalPrint = () => {
    setPreviewModalOpen(false);
    setTimeout(() => {
      window.print();
    }, 250);
  };

  // Preview target sample item
  const previewSample = singlePrintItem || printQueue[0] || filteredItems[0] || {
    barcode: 'BJ-KAOS-001',
    nama: 'Kaos Polos Cotton Combed 30s Hitam',
    harga_jual: 65000,
    ukuran: 'XL',
    warna: 'Hitam',
  };

  return (
    <div style={{ padding: '20px 24px' }}>
      {/* Tombol Kembali ke Dashboard (Single Navigation Button) */}
      <div className="no-print" style={{ marginBottom: 16 }}>
        <button
          type="button"
          onClick={handleBack}
          className="btn btn-secondary"
          id="btn-back-to-dashboard"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 16px',
            fontSize: 13,
            fontWeight: 600,
            borderRadius: 8,
            cursor: 'pointer',
            boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
          }}
          title="Kembali ke Dashboard"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <line x1="19" y1="12" x2="5" y2="12" />
            <polyline points="12 19 5 12 12 5" />
          </svg>
          <span>Kembali ke Dashboard</span>
        </button>
      </div>

      {/* Header Page */}
      <div className="page-header" style={{ marginBottom: 20 }}>
        <div>
          <h1 className="page-title">🏷️ Database & Cetak Label Barcode</h1>
          <p className="page-subtitle">
            Cetak stiker barcode thermal roll (40x30mm & ukuran kustom) untuk produk toko kelontong & baju
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {/* Tombol Printer Khusus Label */}
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setPrinterModalOpen(true)}
            id="btn-label-printer-header"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              border: labelBtPrinter?.connected ? '1.5px solid #22c55e' : '1px solid var(--border-color)',
              background: labelBtPrinter?.connected ? 'rgba(34, 197, 94, 0.1)' : undefined,
              color: labelBtPrinter?.connected ? '#22c55e' : undefined,
              fontWeight: 600,
            }}
            title="Kelola koneksi Bluetooth printer khusus label barcode"
          >
            <span>{labelBtPrinter?.connected ? '🟢' : '🔌'}</span>
            <span>{labelBtPrinter?.connected ? labelBtPrinter.name : 'Printer Label'}</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setSinglePrintItem(null);
              setPreviewModalOpen(true);
            }}
            id="btn-label-settings"
            style={{ display: 'flex', alignItems: 'center', gap: 6 }}
          >
            <span>⚙️</span>
            <span>Format Label ({settings.widthMm}×{settings.heightMm}mm)</span>
          </button>
          <button
            type="button"
            className="btn btn-success"
            onClick={handlePrintSelected}
            disabled={selectedCount === 0}
            id="btn-print-batch-top"
            style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}
          >
            <span>🖨️</span>
            <span>Cetak Terpilih ({selectedCount} Produk / {totalLabelsSelected} Label)</span>
          </button>
        </div>
      </div>

      {/* Summary Metric Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14, marginBottom: 20 }}>
        <div className="card card-body" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div style={{ fontSize: 32, background: 'rgba(59, 130, 246, 0.1)', padding: 10, borderRadius: 10 }}>📦</div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Total Produk Barcode</div>
            <div style={{ fontSize: 22, fontWeight: 800 }}>{totalProducts} Produk</div>
          </div>
        </div>

        <div className="card card-body" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div style={{ fontSize: 32, background: 'rgba(34, 197, 94, 0.1)', padding: 10, borderRadius: 10 }}>🏷️</div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Stok Fisik Tersedia</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: '#22c55e' }}>{totalStock} Unit</div>
          </div>
        </div>

        <div
          className="card card-body"
          onClick={() => setPrinterModalOpen(true)}
          style={{ display: 'flex', alignItems: 'center', gap: 14, cursor: 'pointer', transition: 'border-color 0.2s' }}
          title="Klik untuk membuka pengaturan printer label"
        >
          <div style={{ fontSize: 32, background: 'rgba(245, 158, 11, 0.1)', padding: 10, borderRadius: 10 }}>🖨️</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Printer Label & Ukuran</div>
            <div style={{ fontSize: 18, fontWeight: 800 }}>{settings.widthMm} × {settings.heightMm} mm</div>
            <div style={{ display: 'flex', gap: 5, marginTop: 4, flexWrap: 'wrap' }}>
              <span className={`badge ${labelBtPrinter?.connected ? 'badge-success' : 'badge-gray'}`} style={{ fontSize: 9.5 }}>
                {labelBtPrinter?.connected ? `🟢 ${labelBtPrinter.name}` : '⚪ Belum Terhubung'}
              </span>
              <span className="badge badge-info" style={{ fontSize: 9.5 }}>
                {labelPrinterSettings.protocol.toUpperCase()}
              </span>
              <span className="badge badge-success" style={{ fontSize: 9.5 }}>
                {(labelPrinterSettings.printEngine || 'hybrid_tspl') === 'hybrid_tspl'
                  ? 'Hybrid HD + CODE128'
                  : labelPrinterSettings.printEngine === 'graphic_hd'
                    ? 'Presisi HD (PC)'
                    : 'TSPL Text'}
              </span>
            </div>
          </div>
        </div>

        <div className="card card-body" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div style={{ fontSize: 32, background: 'rgba(239, 68, 68, 0.1)', padding: 10, borderRadius: 10 }}>📑</div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Label Tercentang</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: selectedCount > 0 ? '#4ade80' : 'var(--text-muted)' }}>
              {totalLabelsSelected} Stiker
            </div>
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="card mb-16">
        <div className="card-body" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 10, flex: 1, minWidth: 260, flexWrap: 'wrap' }}>
            <div style={{ position: 'relative', flex: 1, minWidth: 220 }}>
              <input
                type="text"
                className="form-control"
                placeholder="🔍 Cari barcode, nama produk, kode SKU..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                id="search-barcode-input"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#888' }}
                >
                  ✕
                </button>
              )}
            </div>

            <select
              className="form-control"
              style={{ width: 'auto', minWidth: 160 }}
              value={selectedKategori}
              onChange={e => setSelectedKategori(e.target.value)}
              id="filter-kategori-select"
            >
              <option value="semua">Semua Kategori</option>
              {categories.map(k => (
                <option key={k.id} value={k.nama}>{k.nama}</option>
              ))}
            </select>

            <select
              className="form-control"
              style={{ width: 'auto', minWidth: 140 }}
              value={filterStok}
              onChange={e => setFilterStok(e.target.value as any)}
              id="filter-stok-select"
            >
              <option value="semua">Semua Stok</option>
              <option value="ada">Stok Ada (&gt;0)</option>
              <option value="habis">Stok Habis (0)</option>
            </select>
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => {
                const updated: Record<number, boolean> = {};
                filteredItems.filter(i => (i.qty || 0) > 0).forEach(i => { updated[i.id] = true; });
                setSelectedIds(updated);
              }}
              title="Centang semua produk yang memiliki stok > 0"
            >
              ✓ Pilih Stok &gt; 0
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => setSelectedIds({})}
              disabled={selectedCount === 0}
              title="Batalkan semua pilihan"
            >
              ✕ Lepas Pilihan
            </button>
          </div>
        </div>
      </div>

      {/* Barcode Products Table */}
      <div className="card">
        <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="card-title">📦 Daftar Kode Barcode & Stok Produk ({filteredItems.length})</span>
          {selectedCount > 0 && (
            <span style={{ fontSize: 13, color: '#4ade80', fontWeight: 600 }}>
              {selectedCount} barang dipilih ({totalLabelsSelected} lembar label)
            </span>
          )}
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: 44, textAlign: 'center' }}>
                  <input
                    type="checkbox"
                    checked={filteredItems.length > 0 && filteredItems.every(i => selectedIds[i.id])}
                    onChange={e => toggleSelectAll(e.target.checked)}
                    style={{ cursor: 'pointer', width: 16, height: 16 }}
                    title="Pilih Semua"
                  />
                </th>
                <th style={{ width: 190, textAlign: 'center' }}>Preview Visual Barcode</th>
                <th style={{ width: 160 }}>Kode Barcode</th>
                <th>Nama Produk & Varian</th>
                <th style={{ width: 130 }}>Kategori</th>
                <th style={{ width: 120 }}>Harga Jual</th>
                <th style={{ width: 90, textAlign: 'center' }}>Stok</th>
                <th style={{ width: 120, textAlign: 'center' }}>Qty Cetak</th>
                <th style={{ width: 130, textAlign: 'center' }}>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', padding: 40, color: '#888' }}>
                    <div className="spinner" style={{ margin: '0 auto 10px' }} />
                    Memuat katalog barcode produk...
                  </td>
                </tr>
              ) : filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', padding: 40, color: '#888' }}>
                    Tidak ada produk yang sesuai dengan pencarian.
                  </td>
                </tr>
              ) : (
                filteredItems.map(item => {
                  const isSelected = Boolean(selectedIds[item.id]);
                  const qtyPrint = printQuantities[item.id] || 1;
                  const variantInfo = [item.ukuran, item.warna].filter(Boolean).join(' • ');

                  return (
                    <tr
                      key={item.id}
                      style={{ background: isSelected ? 'rgba(34, 197, 94, 0.05)' : undefined }}
                    >
                      <td style={{ textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelect(item.id)}
                          style={{ cursor: 'pointer', width: 16, height: 16 }}
                        />
                      </td>

                      {/* Visual Barcode SVG Preview */}
                      <td style={{ textAlign: 'center', padding: '6px 8px', background: 'var(--bg-main, #141416)' }}>
                        <div style={{ background: '#ffffff', padding: '4px 6px', borderRadius: 4, display: 'inline-block' }}>
                          <BarcodeGenerator
                            value={item.barcode || `KZ-${item.id}`}
                            format={settings.barcodeFormat}
                            height={28}
                            width={1.25}
                            displayValue={false}
                          />
                        </div>
                      </td>

                      {/* Barcode String */}
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <code style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.04em' }}>
                            {item.barcode || `KZ-${item.id}`}
                          </code>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            style={{ padding: '2px 6px', fontSize: 10, height: 22 }}
                            onClick={() => {
                              navigator.clipboard.writeText(item.barcode || `KZ-${item.id}`);
                              alert('Barcode disalin!');
                            }}
                            title="Salin kode barcode"
                          >
                            📋
                          </button>
                        </div>
                      </td>

                      {/* Nama Produk */}
                      <td>
                        <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-primary)' }}>
                          {item.nama}
                        </div>
                        {variantInfo && (
                          <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                            {variantInfo}
                          </div>
                        )}
                      </td>

                      {/* Kategori */}
                      <td>
                        <span className="badge badge-info" style={{ fontSize: 11 }}>
                          {item.kategori || 'Umum'}
                        </span>
                      </td>

                      {/* Harga Jual */}
                      <td style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                        {formatRupiah(item.harga_jual || 0)}
                      </td>

                      {/* Stok */}
                      <td style={{ textAlign: 'center' }}>
                        <span
                          className={`badge ${(item.qty || 0) > 0 ? 'badge-success' : 'badge-error'}`}
                          style={{ fontWeight: 700 }}
                        >
                          {item.qty || 0}
                        </span>
                      </td>

                      {/* Input Qty Cetak */}
                      <td style={{ textAlign: 'center' }}>
                        <input
                          type="number"
                          className="form-control"
                          min={1}
                          max={999}
                          value={qtyPrint}
                          onChange={e => setQty(item.id, parseInt(e.target.value) || 1)}
                          style={{ width: 70, textAlign: 'center', margin: '0 auto', padding: '4px 6px', height: 32 }}
                          title="Jumlah stiker yang akan dicetak"
                        />
                      </td>

                      {/* Aksi Print Satuan */}
                      <td style={{ textAlign: 'center' }}>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => handlePrintSingle(item)}
                          style={{ fontSize: 12, padding: '5px 10px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                          title="Cetak label produk ini"
                        >
                          <span>🖨️</span>
                          <span>Cetak</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Floating Bottom Action Bar if Items are selected */}
      {selectedCount > 0 && (
        <div style={{
          position: 'fixed',
          bottom: 24,
          left: '50%',
          transform: 'translateX(-50%)',
          background: 'var(--bg-elevated, #24242c)',
          border: '1px solid var(--border-medium, #3f3f46)',
          borderRadius: 12,
          padding: '12px 24px',
          display: 'flex',
          alignItems: 'center',
          gap: 16,
          boxShadow: '0 12px 36px rgba(0,0,0,0.5)',
          zIndex: 100,
          maxWidth: '92vw',
        }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-primary)' }}>
              {selectedCount} produk terpilih
            </div>
            <div style={{ fontSize: 12, color: '#4ade80' }}>
              Total {totalLabelsSelected} lembar stiker barcode siap cetak
            </div>
          </div>
          <button
            type="button"
            className="btn btn-success"
            onClick={handlePrintSelected}
            style={{ fontWeight: 700, padding: '10px 20px', display: 'flex', alignItems: 'center', gap: 8 }}
          >
            <span>🖨️</span>
            <span>Cetak {totalLabelsSelected} Stiker Label</span>
          </button>
        </div>
      )}

      {/* Modal Terpadu: Live Preview & Format Label Barcode Thermal */}
      <Modal
        isOpen={previewModalOpen}
        onClose={() => setPreviewModalOpen(false)}
        title="🖨️ Preview & Pengaturan Cetak Label Barcode Thermal"
        size="xl"
        footer={
          <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setPreviewModalOpen(false)}
            >
              Tutup
            </button>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  saveBarcodeLabelSettings(settings);
                  showToast('Format label tersimpan otomatis!', 'success');
                }}
              >
                💾 Simpan Format
              </button>

              {/* Tombol Cetak Bluetooth Langsung (TSPL / BLE) */}
              {labelBtPrinter?.connected ? (
                <button
                  type="button"
                  className="btn btn-success"
                  onClick={() => handleDirectPrintBluetooth()}
                  disabled={isPrintingDirect}
                  style={{ fontWeight: 700, padding: '9px 18px', display: 'flex', alignItems: 'center', gap: 8, background: '#16a34a' }}
                  id="btn-confirm-print-bluetooth"
                >
                  <span>{isPrintingDirect ? '⏳' : '🔵'}</span>
                  <span>
                    {isPrintingDirect
                      ? `Mengirim Data (${printProgressPct ?? 0}%)...`
                      : `Cetak Bluetooth (${printQueue.length > 0 ? printQueue.reduce((acc, cur) => acc + (cur.qtyPrint || 1), 0) : 1} Stiker)`}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setPrinterModalOpen(true)}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, borderColor: '#3b82f6', color: '#60a5fa' }}
                >
                  <span>🔌</span>
                  <span>Hubungkan Bluetooth</span>
                </button>
              )}

              {/* Tombol Cetak Browser Fallback */}
              <button
                type="button"
                className={labelBtPrinter?.connected ? "btn btn-outline" : "btn btn-success"}
                onClick={() => {
                  if (printQueue.length === 0) {
                    const sampleQueue: LabelPrintItem[] = [{
                      id: previewSample.id || 0,
                      barcode: previewSample.barcode || 'KZ-SAMPLE',
                      nama: previewSample.nama || 'Contoh Produk',
                      harga_jual: previewSample.harga_jual || 0,
                      kategori: previewSample.kategori,
                      warna: previewSample.warna,
                      ukuran: previewSample.ukuran,
                      qtyPrint: 1,
                    }];
                    setPrintQueue(sampleQueue);
                  }
                  executeThermalPrint();
                }}
                style={{ fontWeight: 600, padding: '9px 14px', display: 'flex', alignItems: 'center', gap: 6 }}
                id="btn-confirm-print-browser"
              >
                <span>🌐</span>
                <span>Dialog Browser (PDF)</span>
              </button>
            </div>
          </div>
        }
      >
        {/* Status Printer Banner inside Modal */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: labelBtPrinter?.connected ? 'rgba(34, 197, 94, 0.1)' : 'var(--bg-elevated, #24242c)',
          border: labelBtPrinter?.connected ? '1px solid rgba(34, 197, 94, 0.35)' : '1px solid var(--border-light, #3f3f46)',
          borderRadius: 8,
          padding: '10px 14px',
          marginBottom: 16,
          flexWrap: 'wrap',
          gap: 10,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 20 }}>{labelBtPrinter?.connected ? '🖨️' : '🔌'}</span>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: labelBtPrinter?.connected ? '#22c55e' : 'var(--text-primary)' }}>
                {labelBtPrinter?.connected ? `Printer Label: ${labelBtPrinter.name}` : 'Printer Label Bluetooth Belum Terhubung'}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                {labelBtPrinter?.connected
                  ? `Format: ${labelPrinterSettings.protocol.toUpperCase()} • Mode: ${(labelPrinterSettings.printEngine || 'hybrid_tspl') === 'hybrid_tspl' ? 'Hybrid HD + CODE128' : labelPrinterSettings.printEngine === 'graphic_hd' ? 'Presisi HD (PC)' : 'TSPL Text'} • Density: ${labelPrinterSettings.density} • Sensor: ${labelPrinterSettings.sensorType.toUpperCase()}`
                  : 'Hubungkan printer Bluetooth (Xprinter, Panda, Niimbot, dll) untuk print barcode instan dari HP/Tablet.'}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setPrinterModalOpen(true)}
            style={{ fontSize: 12, padding: '5px 12px' }}
          >
            ⚙️ Kelola Printer
          </button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 20, alignItems: 'start' }}>
          {/* Kolom Kiri: Live Visual Sticker Preview */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, background: 'var(--bg-elevated)', padding: 16, borderRadius: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', flexWrap: 'wrap', gap: 6 }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-secondary)' }}>👁️ LIVE PREVIEW STIKER</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <span style={{ fontSize: 11, background: 'rgba(34, 197, 94, 0.15)', color: '#4ade80', padding: '2px 8px', borderRadius: 6, fontWeight: 700 }}>
                  {settings.columns === 2 ? `${settings.widthMm * 2 + (settings.columnGapMm || 2)} × ${settings.heightMm} mm (2 Line)` : `${settings.widthMm} × ${settings.heightMm} mm`}
                </span>
                <span style={{ fontSize: 11, background: settings.paperMode === 'continuous_receipt' ? 'rgba(59, 130, 246, 0.15)' : 'rgba(234, 179, 8, 0.15)', color: settings.paperMode === 'continuous_receipt' ? '#60a5fa' : '#facc15', padding: '2px 8px', borderRadius: 6, fontWeight: 700 }}>
                  {settings.paperMode === 'continuous_receipt' ? '🧾 Kertas Kasir' : '🏷️ Roll Stiker'}
                </span>
              </div>
            </div>

            {/* Authentic Thermal Label Sticker Preview */}
            {settings.columns === 2 ? (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%', gap: 8 }}>
                <div style={{ fontSize: 11, color: '#facc15', fontWeight: 700 }}>
                  🏷️ Preview 2 Line Berdampingan (Total Lebar ~{settings.widthMm * 2 + (settings.columnGapMm || 2)} mm)
                </div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'center', width: '100%' }}>
                  {[1, 2].map(colNum => (
                    <div
                      key={colNum}
                      style={{
                        background: '#ffffff',
                        color: '#000000',
                        flex: 1,
                        maxWidth: '150px',
                        minHeight: '100px',
                        border: '2px dashed #9ca3af',
                        borderRadius: 6,
                        boxShadow: '0 4px 14px rgba(0,0,0,0.25)',
                        paddingTop: `${Math.max(8, 14 + (settings.offsetYMm || 0) * 3)}px`,
                        paddingBottom: '6px',
                        paddingLeft: `${Math.max(4, 8 + (settings.offsetXMm || 0) * 3)}px`,
                        paddingRight: `${Math.max(4, 8 - (settings.offsetXMm || 0) * 3)}px`,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'flex-start',
                        textAlign: 'center',
                        boxSizing: 'border-box',
                        overflow: 'hidden',
                        transition: 'padding 0.15s ease',
                      }}
                    >
                      <div style={{ fontSize: 9, color: '#6b7280', fontWeight: 700, marginBottom: 2 }}>
                        Kolom #{colNum}
                      </div>
                      {settings.showShopName && settings.shopName && (
                        <div style={{ fontSize: 8, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', width: '100%' }}>
                          {settings.shopName}
                        </div>
                      )}
                      {settings.showItemName && (
                        <div style={{ fontSize: 7.5, fontWeight: 600, lineHeight: 1.1, marginBottom: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', width: '100%' }}>
                          {previewSample.nama}
                        </div>
                      )}
                      <div style={{ width: '100%', margin: '2px 0', padding: '0 4px', display: 'flex', justifyContent: 'center', boxSizing: 'border-box' }}>
                        <BarcodeGenerator
                          value={previewSample.barcode || 'BRG-SAMPLE'}
                          format={settings.barcodeFormat}
                          width={0.9}
                          height={28}
                          displayValue={false}
                        />
                      </div>
                      {/* Kode Barcode & Harga Jual Sejajar Rapi */}
                      <div style={{ display: 'flex', justifyContent: settings.showBarcodeText && (settings.showPrice && previewSample.harga_jual > 0) ? 'space-between' : 'center', alignItems: 'baseline', width: '100%', marginTop: 2, padding: '0 2px' }}>
                        {settings.showBarcodeText && (
                          <div style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace", fontSize: 8.5, fontWeight: 800, letterSpacing: '0.01em', color: '#000000' }}>
                            {previewSample.barcode || 'BRG-SAMPLE'}
                          </div>
                        )}
                        {settings.showPrice && previewSample.harga_jual > 0 && (
                          <div style={{ fontSize: 8.5, fontWeight: 800, color: '#000000' }}>
                            {'Rp' + previewSample.harga_jual.toLocaleString('id-ID')}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div style={{
                background: '#ffffff',
                color: '#000000',
                width: `${Math.min(270, Math.max(180, settings.widthMm * 5.2))}px`,
                minHeight: `${Math.max(120, settings.heightMm * 5.2)}px`,
                border: '2px dashed #9ca3af',
                borderRadius: 8,
                boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
                padding: '10px 12px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                textAlign: 'center',
                boxSizing: 'border-box',
                transition: 'all 0.2s ease',
              }}>
                {settings.showShopName && settings.shopName && (
                  <div style={{ fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 2 }}>
                    {settings.shopName}
                  </div>
                )}
                {settings.showItemName && (
                  <div style={{ fontSize: 11, fontWeight: 600, lineHeight: 1.2, marginBottom: 4, maxHeight: 32, overflow: 'hidden' }}>
                    {previewSample.nama} {previewSample.ukuran ? `(${previewSample.ukuran})` : ''}
                  </div>
                )}
                <div style={{ width: '100%', margin: '4px 0', display: 'flex', justifyContent: 'center' }}>
                  <BarcodeGenerator
                    value={previewSample.barcode || 'KZ-SAMPLE'}
                    format={settings.barcodeFormat}
                    width={1.3}
                    height={32}
                    displayValue={false}
                  />
                </div>
                {settings.showBarcodeText && (
                  <div style={{ fontFamily: 'monospace', fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', marginBottom: 2 }}>
                    {previewSample.barcode || 'KZ-SAMPLE'}
                  </div>
                )}
                {settings.showPrice && previewSample.harga_jual > 0 && (
                  <div style={{ fontSize: 13, fontWeight: 800, color: '#000000', marginTop: 2 }}>
                    {formatRupiah(previewSample.harga_jual)}
                  </div>
                )}
              </div>
            )}

            {/* Print queue info / guidance */}
            <div className="alert alert-info" style={{ width: '100%', fontSize: 12, padding: '12px 14px', lineHeight: 1.5, display: 'block' }}>
              {printQueue.length > 0 ? (
                <div>
                  ⚡ <strong>Antrean Cetak:</strong> {printQueue.length} produk terpilih, total{' '}
                  <strong>{printQueue.reduce((acc, cur) => acc + (cur.qtyPrint || 1), 0)} lembar stiker</strong> thermal.
                </div>
              ) : (
                <div>
                  💡 <strong>Mode Atur Format:</strong> Menampilkan contoh stiker. Anda bisa menyimpan pengaturan ini atau melakukan tes cetak 1 lembar.
                </div>
              )}
              <div style={{ marginTop: 8, fontSize: 11, color: '#1e3a8a', background: 'rgba(255,255,255,0.85)', padding: '8px 10px', borderRadius: 6, lineHeight: 1.45 }}>
                📌 <strong>CARA AGAR STIKER PAS &amp; TIDAK LONCAT/BOROS KERTAS:</strong><br />
                {settings.columns === 2 ? (
                  <>
                    <span>1. <strong>Wajib Mode:</strong> Pilih <strong>Roll Stiker (Per Lembar)</strong> di samping (JANGAN pilih Continuous).</span><br />
                    <span>2. <strong>Buat Ukuran di Driver Windows XP-420B:</strong> Buka <em>Printing Preferences → Page Setup → New</em> → Beri nama <code>Label 33x15 2-Line</code> (Width: <strong>68 mm</strong>, Height: <strong>15 mm</strong>, Gap: <strong>2 mm</strong>).</span><br />
                    <span>3. <strong>Kalibrasi Gap Printer:</strong> Matikan saklar printer, tekan &amp; tahan tombol FEED, hidupkan saklar, lepas setelah bip 2x.</span><br />
                    <span>4. <strong>Layar Cetak Chrome:</strong> Paper size: <code>Label 33x15 2-Line</code> (atau 68×15 mm), Layout: <strong>Portrait</strong>, Margin: <strong>None</strong>.</span>
                  </>
                ) : settings.paperMode === 'continuous_receipt' ? (
                  <span>✅ Mode <strong>Kertas Kasir Continuous</strong> aktif: Barcode dicetak beruntun rapat tanpa loncat halaman kosong.</span>
                ) : (
                  <span>✅ Mode <strong>Roll Stiker</strong> aktif: Mencetak 1 lembar per stiker untuk printer stiker kupas berjarak/gap.</span>
                )}
              </div>
            </div>
          </div>

          {/* Kolom Kanan: Pengaturan Ukuran & Elemen */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {/* Mode Kertas Printer */}
            <div>
              <label className="form-label" style={{ fontWeight: 700, marginBottom: 8, display: 'block', fontSize: 13 }}>
                🖨️ Jenis Kertas / Printer Anda:
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => handleUpdateSetting('paperMode', 'continuous_receipt')}
                  style={{
                    padding: '8px 12px',
                    borderRadius: 8,
                    border: `1.5px solid ${settings.paperMode === 'continuous_receipt' ? '#22c55e' : 'var(--border-medium)'}`,
                    background: settings.paperMode === 'continuous_receipt' ? 'rgba(34, 197, 94, 0.12)' : 'var(--bg-card)',
                    color: settings.paperMode === 'continuous_receipt' ? '#4ade80' : 'var(--text-primary)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 12 }}>🧾 Kertas Struk Kasir (Continuous)</div>
                  <div style={{ fontSize: 10, color: 'var(--text-secondary)', marginTop: 2 }}>
                    Khusus roll struk polos tanpa stiker/potongan (POS-58 / POS-80)
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleUpdateSetting('paperMode', 'roll_sticker')}
                  style={{
                    padding: '8px 12px',
                    borderRadius: 8,
                    border: `1.5px solid ${settings.paperMode === 'roll_sticker' ? '#22c55e' : 'var(--border-medium)'}`,
                    background: settings.paperMode === 'roll_sticker' ? 'rgba(34, 197, 94, 0.12)' : 'var(--bg-card)',
                    color: settings.paperMode === 'roll_sticker' ? '#4ade80' : 'var(--text-primary)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 12 }}>🏷️ Roll Stiker (Per Lembar) — Rekomendasi</div>
                  <div style={{ fontSize: 10, color: 'var(--text-secondary)', marginTop: 2 }}>
                    Wajib untuk stiker kupas berjarak/gap (ALGOO 33×15, 40×30, dll)
                  </div>
                </button>
              </div>

              {settings.paperMode === 'continuous_receipt' && (settings.columns === 2 || settings.heightMm <= 20) && (
                <div style={{ marginTop: 8, padding: '8px 12px', background: 'rgba(239, 68, 68, 0.15)', border: '1px solid #ef4444', borderRadius: 8, fontSize: 11, color: '#f87171', lineHeight: 1.45 }}>
                  ⚠️ <strong>PERHATIAN UNTUK STIKER ALGOO 33×15:</strong> Mode <em>Kertas Struk Kasir (Continuous)</em> menyebabkan stiker loncat &amp; boros kertas serta terpotong di garis celah karena printer tidak membaca sensor gap stiker!
                  <br />
                  👉 <strong>Silakan klik tombol hijau "Roll Stiker (Per Lembar)" di sebelah kanan</strong> agar posisi stiker presisi dan hemat kertas.
                </div>
              )}
            </div>

            {/* Arah Cetak (Orientasi) */}
            <div>
              <label className="form-label" style={{ fontWeight: 700, marginBottom: 8, display: 'block', fontSize: 13 }}>
                🔄 Arah Cetak (Orientasi):
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => handleUpdateSetting('orientation', 'portrait')}
                  style={{
                    padding: '8px 12px',
                    borderRadius: 8,
                    border: `1.5px solid ${settings.orientation !== 'landscape' ? '#22c55e' : 'var(--border-medium)'}`,
                    background: settings.orientation !== 'landscape' ? 'rgba(34, 197, 94, 0.12)' : 'var(--bg-card)',
                    color: settings.orientation !== 'landscape' ? '#4ade80' : 'var(--text-primary)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 12 }}>📱 Tegak (Portrait) — Rekomendasi</div>
                  <div style={{ fontSize: 10, color: 'var(--text-secondary)', marginTop: 2 }}>
                    Standar printer thermal (Cegah browser memutar hasil cetak)
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleUpdateSetting('orientation', 'landscape')}
                  style={{
                    padding: '8px 12px',
                    borderRadius: 8,
                    border: `1.5px solid ${settings.orientation === 'landscape' ? '#22c55e' : 'var(--border-medium)'}`,
                    background: settings.orientation === 'landscape' ? 'rgba(34, 197, 94, 0.12)' : 'var(--bg-card)',
                    color: settings.orientation === 'landscape' ? '#4ade80' : 'var(--text-primary)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 12 }}>🖥️ Mendatar (Landscape)</div>
                  <div style={{ fontSize: 10, color: 'var(--text-secondary)', marginTop: 2 }}>
                    Hanya jika printer memerlukan orientasi mendatar
                  </div>
                </button>
              </div>
            </div>

            {/* Model Baris Kertas: 1 Line vs 2 Line */}
            <div>
              <label className="form-label" style={{ fontWeight: 700, marginBottom: 8, display: 'block', fontSize: 13 }}>
                📑 Model Baris Kertas (Line / Kolom):
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => handleUpdateSetting('columns', 1)}
                  style={{
                    padding: '8px 12px',
                    borderRadius: 8,
                    border: `1.5px solid ${settings.columns !== 2 ? '#22c55e' : 'var(--border-medium)'}`,
                    background: settings.columns !== 2 ? 'rgba(34, 197, 94, 0.12)' : 'var(--bg-card)',
                    color: settings.columns !== 2 ? '#4ade80' : 'var(--text-primary)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 12 }}>1️⃣ 1 Line (1 Stiker per Baris)</div>
                  <div style={{ fontSize: 10, color: 'var(--text-secondary)', marginTop: 2 }}>
                    Standar umum 1 kolom (40×30, 50×30, dll)
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleUpdateSetting('columns', 2);
                    if (settings.presetId === '33x15') {
                      handleApplyPreset('33x15_2line');
                    }
                  }}
                  style={{
                    padding: '8px 12px',
                    borderRadius: 8,
                    border: `1.5px solid ${settings.columns === 2 ? '#22c55e' : 'var(--border-medium)'}`,
                    background: settings.columns === 2 ? 'rgba(34, 197, 94, 0.12)' : 'var(--bg-card)',
                    color: settings.columns === 2 ? '#4ade80' : 'var(--text-primary)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 12 }}>2️⃣ 2 Line (2 Kolom Berdampingan)</div>
                  <div style={{ fontSize: 10, color: 'var(--text-secondary)', marginTop: 2 }}>
                    Khusus ALGOO 33×15mm 2 line (total roll ~68mm)
                  </div>
                </button>
              </div>
            </div>

            {/* Preset Buttons */}
            <div>
              <label className="form-label" style={{ fontWeight: 700, marginBottom: 8, display: 'block', fontSize: 13 }}>
                📏 Pilih Ukuran Kertas Stiker Thermal Roll:
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
                {BARCODE_LABEL_PRESETS.map(preset => {
                  const isActive = settings.presetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleApplyPreset(preset.id)}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 8,
                        border: `1.5px solid ${isActive ? '#22c55e' : 'var(--border-medium)'}`,
                        background: isActive ? 'rgba(34, 197, 94, 0.12)' : 'var(--bg-card)',
                        color: isActive ? '#4ade80' : 'var(--text-primary)',
                        cursor: 'pointer',
                        textAlign: 'left',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <div style={{ fontWeight: 700, fontSize: 12 }}>{preset.name}</div>
                      <div style={{ fontSize: 10, color: 'var(--text-secondary)', marginTop: 2 }}>{preset.description}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom Dimension Inputs */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label" style={{ fontSize: 12 }}>Lebar Label (mm)</label>
                <input
                  type="number"
                  id="input-custom-width"
                  className="form-control"
                  style={{ height: 36, fontSize: 13 }}
                  value={customWidthStr}
                  onChange={e => handleWidthChange(e.target.value)}
                  onBlur={handleWidthBlur}
                  placeholder="Lebar (mm)"
                  min={15}
                  max={120}
                />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label" style={{ fontSize: 12 }}>Tinggi Label (mm)</label>
                <input
                  type="number"
                  id="input-custom-height"
                  className="form-control"
                  style={{ height: 36, fontSize: 13 }}
                  value={customHeightStr}
                  onChange={e => handleHeightChange(e.target.value)}
                  onBlur={handleHeightBlur}
                  placeholder="Tinggi (mm)"
                  min={10}
                  max={150}
                />
              </div>
            </div>

            {/* Nama Toko */}
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4, color: 'var(--text-primary)' }}>
                🏪 Nama Toko pada Stiker:
              </label>
              <input
                type="text"
                className="form-control"
                style={{ height: 38, fontSize: 13 }}
                value={settings.shopName}
                onChange={e => handleUpdateSetting('shopName', e.target.value)}
                placeholder="Contoh: Kenzo Store"
              />
            </div>

            {/* Kalibrasi Posisi Cetak (Offset Vertikal & Horizontal) */}
            <div style={{ background: 'var(--bg-elevated)', padding: 12, borderRadius: 8, border: '1px solid var(--border-medium)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <label style={{ fontWeight: 700, fontSize: 12, margin: 0, color: 'var(--text-primary)' }}>
                  🎯 Kalibrasi Posisi Cetak (Micro Offset mm):
                </label>
                {((settings.offsetYMm || 0) !== 0 || (settings.offsetXMm || 0) !== 0) && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ fontSize: 10, padding: '1px 6px', height: 20 }}
                    onClick={() => {
                      handleUpdateSetting('offsetYMm', 0);
                      handleUpdateSetting('offsetXMm', 0);
                    }}
                  >
                    Reset (0 mm)
                  </button>
                )}
              </div>
              <div style={{ fontSize: 10, color: 'var(--text-secondary)', marginBottom: 8, lineHeight: 1.3 }}>
                Gunakan jika hasil print teks sedikit terlalu naik / turun melewati batas fisik stiker:
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 12 }}>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 2 }}>
                    <span>Geser Vertikal (Y):</span>
                    <strong style={{ color: (settings.offsetYMm || 0) > 0 ? '#4ade80' : (settings.offsetYMm || 0) < 0 ? '#f87171' : 'var(--text-primary)' }}>
                      {(settings.offsetYMm || 0) > 0 ? `+${settings.offsetYMm}` : (settings.offsetYMm || 0)} mm
                    </strong>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, width: '100%' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ padding: '2px 8px', fontSize: 12, height: 28, flexShrink: 0 }}
                      onClick={() => handleUpdateSetting('offsetYMm', Math.max(-5, Number(((settings.offsetYMm || 0) - 0.5).toFixed(1))))}
                      title="Geser ke Atas (-)"
                    >
                      ▲ -
                    </button>
                    <input
                      type="range"
                      min={-5}
                      max={5}
                      step={0.5}
                      value={settings.offsetYMm || 0}
                      onChange={e => handleUpdateSetting('offsetYMm', parseFloat(e.target.value))}
                      style={{ flex: 1, minWidth: 0 }}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ padding: '2px 8px', fontSize: 12, height: 28, flexShrink: 0 }}
                      onClick={() => handleUpdateSetting('offsetYMm', Math.min(5, Number(((settings.offsetYMm || 0) + 0.5).toFixed(1))))}
                      title="Geser ke Bawah (+)"
                    >
                      + ▼
                    </button>
                  </div>
                  <div style={{ fontSize: 9, color: 'var(--text-secondary)', marginTop: 2 }}>
                    (-) Naik ke atas | (+) Turun ke bawah
                  </div>
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 2 }}>
                    <span>Geser Horizontal (X):</span>
                    <strong style={{ color: (settings.offsetXMm || 0) !== 0 ? '#4ade80' : 'var(--text-primary)' }}>
                      {(settings.offsetXMm || 0) > 0 ? `+${settings.offsetXMm}` : (settings.offsetXMm || 0)} mm
                    </strong>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, width: '100%' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ padding: '2px 8px', fontSize: 12, height: 28, flexShrink: 0 }}
                      onClick={() => handleUpdateSetting('offsetXMm', Math.max(-5, Number(((settings.offsetXMm || 0) - 0.5).toFixed(1))))}
                      title="Geser ke Kiri (-)"
                    >
                      ◄ -
                    </button>
                    <input
                      type="range"
                      min={-5}
                      max={5}
                      step={0.5}
                      value={settings.offsetXMm || 0}
                      onChange={e => handleUpdateSetting('offsetXMm', parseFloat(e.target.value))}
                      style={{ flex: 1, minWidth: 0 }}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ padding: '2px 8px', fontSize: 12, height: 28, flexShrink: 0 }}
                      onClick={() => handleUpdateSetting('offsetXMm', Math.min(5, Number(((settings.offsetXMm || 0) + 0.5).toFixed(1))))}
                      title="Geser ke Kanan (+)"
                    >
                      + ►
                    </button>
                  </div>
                  <div style={{ fontSize: 9, color: 'var(--text-secondary)', marginTop: 2 }}>
                    (-) Geser kiri | (+) Geser kanan
                  </div>
                </div>

                {settings.columns === 2 && (
                  <div style={{ gridColumn: '1 / -1', borderTop: '1px solid var(--border-light, #3f3f46)', paddingTop: 10, marginTop: 4 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 12 }}>
                      <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 2 }}>
                          <span>Margin Tepi Kiri Kertas Roll:</span>
                          <strong style={{ color: '#38bdf8' }}>
                            {settings.sideMarginMm ?? 0} mm
                          </strong>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, width: '100%' }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            style={{ padding: '2px 8px', fontSize: 12, height: 28, flexShrink: 0 }}
                            onClick={() => handleUpdateSetting('sideMarginMm', Math.max(0, Number(((settings.sideMarginMm ?? 0) - 0.5).toFixed(1))))}
                          >
                            -
                          </button>
                          <input
                            type="range"
                            min={0}
                            max={6}
                            step={0.5}
                            value={settings.sideMarginMm ?? 0}
                            onChange={e => handleUpdateSetting('sideMarginMm', parseFloat(e.target.value) || 0)}
                            style={{ flex: 1, minWidth: 0 }}
                          />
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            style={{ padding: '2px 8px', fontSize: 12, height: 28, flexShrink: 0 }}
                            onClick={() => handleUpdateSetting('sideMarginMm', Math.min(6, Number(((settings.sideMarginMm ?? 0) + 0.5).toFixed(1))))}
                          >
                            +
                          </button>
                        </div>
                        <div style={{ fontSize: 9, color: 'var(--text-secondary)', marginTop: 2 }}>
                          Default 0 mm sudah otomatis pas &amp; presisi di stiker 1 tanpa perlu diatur.
                        </div>
                      </div>

                      <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 2 }}>
                          <span>Celah Antar Kolom (Gap 1 &amp; 2):</span>
                          <strong style={{ color: '#4ade80' }}>
                            {settings.columnGapMm ?? 2} mm
                          </strong>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, width: '100%' }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            style={{ padding: '2px 8px', fontSize: 12, height: 28, flexShrink: 0 }}
                            onClick={() => handleUpdateSetting('columnGapMm', Math.max(1, Number(((settings.columnGapMm ?? 2) - 0.5).toFixed(1))))}
                          >
                            -
                          </button>
                          <input
                            type="range"
                            min={1}
                            max={4}
                            step={0.5}
                            value={settings.columnGapMm ?? 2}
                            onChange={e => handleUpdateSetting('columnGapMm', parseFloat(e.target.value) || 2)}
                            style={{ flex: 1, minWidth: 0 }}
                          />
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            style={{ padding: '2px 8px', fontSize: 12, height: 28, flexShrink: 0 }}
                            onClick={() => handleUpdateSetting('columnGapMm', Math.min(4, Number(((settings.columnGapMm ?? 2) + 0.5).toFixed(1))))}
                          >
                            +
                          </button>
                        </div>
                        <div style={{ fontSize: 9, color: 'var(--text-secondary)', marginTop: 2 }}>
                          Default 2.0 mm sudah otomatis pas di stiker 2 tanpa perlu diubah.
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Pengaturan Ukuran Elemen Label (Khusus Mode Hybrid) */}
            <div style={{
              background: 'rgba(16, 185, 129, 0.06)',
              border: '1px solid rgba(16, 185, 129, 0.25)',
              borderRadius: 10,
              padding: 12,
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
                <label className="form-label" style={{ fontWeight: 700, fontSize: 12.5, margin: 0, color: '#34d399' }}>
                  📐 Ukuran Teks &amp; Barcode (Mode Hybrid)
                </label>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ fontSize: 10.5, padding: '2px 8px' }}
                  onClick={() => {
                    updateSettings({
                      hybridShopFontPx: 12,
                      hybridItemFontPx: 11.5,
                      hybridBarcodeHeightDots: 48,
                      hybridCodeFontPx: 12,
                      hybridPriceFontPx: 12.5,
                    });
                  }}
                >
                  ↺ Reset Ukuran Default
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 185px), 1fr))', gap: 10 }}>
                {[
                  { key: 'hybridShopFontPx' as const, label: 'Nama Toko', def: 12, min: 8, max: 18, step: 0.5, unit: 'px' },
                  { key: 'hybridItemFontPx' as const, label: 'Nama Barang', def: 11.5, min: 8, max: 18, step: 0.5, unit: 'px' },
                  { key: 'hybridBarcodeHeightDots' as const, label: 'Tinggi Barcode', def: 48, min: 28, max: 68, step: 2, unit: 'dot' },
                  { key: 'hybridCodeFontPx' as const, label: 'Kode Barang', def: 12, min: 8, max: 18, step: 0.5, unit: 'px' },
                  { key: 'hybridPriceFontPx' as const, label: 'Harga Jual', def: 12.5, min: 8, max: 18, step: 0.5, unit: 'px' },
                ].map(item => {
                  const val = (settings[item.key] as number | undefined) ?? item.def;
                  return (
                    <div key={item.key}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 2 }}>
                        <span>{item.label}:</span>
                        <strong style={{ color: '#34d399' }}>{val} {item.unit}</strong>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4, width: '100%' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ padding: '2px 8px', fontSize: 12, height: 28, flexShrink: 0 }}
                          onClick={() => handleUpdateSetting(item.key, Math.max(item.min, Number((val - item.step).toFixed(1))))}
                        >
                          -
                        </button>
                        <input
                          type="range"
                          min={item.min}
                          max={item.max}
                          step={item.step}
                          value={val}
                          onChange={e => handleUpdateSetting(item.key, parseFloat(e.target.value) || item.def)}
                          style={{ flex: 1, minWidth: 0 }}
                        />
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ padding: '2px 8px', fontSize: 12, height: 28, flexShrink: 0 }}
                          onClick={() => handleUpdateSetting(item.key, Math.min(item.max, Number((val + item.step).toFixed(1))))}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Opsi Tampilan Elemen */}
            <div>
              <label className="form-label" style={{ fontWeight: 700, marginBottom: 8, display: 'block', fontSize: 13 }}>
                📋 Elemen yang Ditampilkan pada Stiker:
              </label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, background: 'var(--bg-elevated)', padding: 10, borderRadius: 8 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={settings.showShopName}
                    onChange={e => handleUpdateSetting('showShopName', e.target.checked)}
                  />
                  <span>Tampilkan Nama Toko ({settings.shopName || 'Nama Toko'})</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={settings.showItemName}
                    onChange={e => handleUpdateSetting('showItemName', e.target.checked)}
                  />
                  <span>Tampilkan Nama Produk & Varian (Warna/Ukuran)</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={settings.showBarcodeText}
                    onChange={e => handleUpdateSetting('showBarcodeText', e.target.checked)}
                  />
                  <span>Tampilkan Teks Kode Barcode di bawah garis barcode</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={settings.showPrice}
                    onChange={e => handleUpdateSetting('showPrice', e.target.checked)}
                  />
                  <span>Tampilkan Harga Jual ({formatRupiah(previewSample.harga_jual || 0)})</span>
                </label>
              </div>
            </div>
          </div>
        </div>
      </Modal>

      {/* Modal: Pengaturan & Koneksi Printer Khusus Label */}
      <Modal
        isOpen={printerModalOpen}
        onClose={() => setPrinterModalOpen(false)}
        title="🖨️ Pengaturan & Koneksi Printer Khusus Label"
        size="lg"
        footer={
          <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setPrinterModalOpen(false)}
            >
              Tutup
            </button>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleTestPrintLabel}
                disabled={isPrintingDirect}
                style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}
                id="btn-test-print-label"
              >
                <span>🎯</span>
                <span>{isPrintingDirect ? 'Mengirim Tes...' : 'Tes Cetak 1 Label'}</span>
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  handleSavePrinterSettings(labelPrinterSettings);
                  setPrinterModalOpen(false);
                }}
                style={{ fontWeight: 700 }}
              >
                💾 Simpan & Selesai
              </button>
            </div>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* Section 1: Koneksi Bluetooth BLE (HP / Tablet) */}
          <div style={{
            background: 'var(--bg-elevated, #24242c)',
            border: '1px solid var(--border-light, #3f3f46)',
            borderRadius: 10,
            padding: 16,
            display: 'flex',
            flexDirection: 'column',
            gap: 12
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 20 }}>📶</span>
                <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>
                  Koneksi Bluetooth Thermal (HP / Tablet)
                </span>
              </div>
              <span className={`badge ${labelBtPrinter?.connected ? 'badge-success' : 'badge-gray'}`} style={{ fontSize: 11 }}>
                {labelBtPrinter?.connected ? '🟢 Terhubung' : '⚪ Belum Terhubung'}
              </span>
            </div>

            {labelBtPrinter?.connected ? (
              <div style={{
                background: 'rgba(34, 197, 94, 0.1)',
                border: '1px solid rgba(34, 197, 94, 0.3)',
                padding: '12px 14px',
                borderRadius: 8,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 10
              }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14, color: '#22c55e' }}>
                    {labelBtPrinter.name}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    Device ID: {labelBtPrinter.id || 'Web Bluetooth Active'}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={handleDisconnectBluetooth}
                  style={{ color: '#ef4444', borderColor: '#ef4444', fontSize: 12 }}
                >
                  🔌 Putuskan Koneksi
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: 0, lineHeight: 1.4 }}>
                  Hubungkan printer thermal stiker barcode Anda via Web Bluetooth secara instan dari Google Chrome di HP Android, Tablet, atau PC tanpa instal driver/aplikasi tambahan.
                </p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleConnectBluetooth}
                  disabled={connectingLabelBt}
                  style={{
                    alignSelf: 'flex-start',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontWeight: 700,
                    padding: '9px 18px',
                    background: '#2563eb'
                  }}
                  id="btn-scan-bluetooth-label"
                >
                  <span>{connectingLabelBt ? '⏳' : '🔍'}</span>
                  <span>{connectingLabelBt ? 'Memindai Bluetooth...' : 'Cari & Hubungkan Printer Bluetooth'}</span>
                </button>
              </div>
            )}

            {bluetoothLabelError && (
              <div style={{
                background: 'rgba(239, 68, 68, 0.15)',
                border: '1px solid rgba(239, 68, 68, 0.4)',
                color: '#f87171',
                padding: '10px 14px',
                borderRadius: 8,
                fontSize: 12,
              }}>
                ⚠️ {bluetoothLabelError}
              </div>
            )}
          </div>

          {/* Section 2: Bahasa Perintah Mesin (Protokol Printer) */}
          <div style={{
            background: 'var(--bg-elevated, #24242c)',
            border: '1px solid var(--border-light, #3f3f46)',
            borderRadius: 10,
            padding: 16,
            display: 'flex',
            flexDirection: 'column',
            gap: 12
          }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-primary)' }}>
              ⚙️ Bahasa Perintah & Format Printer
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
              <label style={{
                border: labelPrinterSettings.protocol === 'tspl' ? '2px solid #3b82f6' : '1px solid var(--border-light, #3f3f46)',
                background: labelPrinterSettings.protocol === 'tspl' ? 'rgba(59, 130, 246, 0.08)' : 'transparent',
                borderRadius: 8,
                padding: 12,
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: 4
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="radio"
                    name="labelProtocol"
                    value="tspl"
                    checked={labelPrinterSettings.protocol === 'tspl'}
                    onChange={() => setLabelPrinterSettings(p => ({ ...p, protocol: 'tspl' }))}
                  />
                  <strong style={{ fontSize: 13, color: 'var(--text-primary)' }}>TSPL-2 (Rekomendasi Utama)</strong>
                </div>
                <span style={{ fontSize: 11, color: 'var(--text-secondary)', paddingLeft: 22 }}>
                  Standar printer label stiker (Xprinter, Panda, Kassen, Blueprint, Rongta). Barcode vektor tajam dan presisi sensor gap.
                </span>
              </label>

              <label style={{
                border: labelPrinterSettings.protocol === 'escpos_raster' ? '2px solid #3b82f6' : '1px solid var(--border-light, #3f3f46)',
                background: labelPrinterSettings.protocol === 'escpos_raster' ? 'rgba(59, 130, 246, 0.08)' : 'transparent',
                borderRadius: 8,
                padding: 12,
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: 4
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="radio"
                    name="labelProtocol"
                    value="escpos_raster"
                    checked={labelPrinterSettings.protocol === 'escpos_raster'}
                    onChange={() => setLabelPrinterSettings(p => ({ ...p, protocol: 'escpos_raster' }))}
                  />
                  <strong style={{ fontSize: 13, color: 'var(--text-primary)' }}>ESC/POS Raster Bitmap</strong>
                </div>
                <span style={{ fontSize: 11, color: 'var(--text-secondary)', paddingLeft: 22 }}>
                  Untuk printer kasir mini portable (POS-58 / POS-80) yang dipasangi roll stiker thermal continuous.
                </span>
              </label>
            </div>
          </div>

          {/* Section 2.5: Mesin Tipografi & Kualitas Cetak */}
          <div style={{
            background: 'var(--bg-elevated, #24242c)',
            border: '1px solid var(--border-light, #3f3f46)',
            borderRadius: 10,
            padding: 16,
            display: 'flex',
            flexDirection: 'column',
            gap: 12
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-primary)' }}>
                🖨️ Mesin Tipografi & Kualitas Cetak
              </div>
              <span style={{
                fontSize: 11,
                fontWeight: 700,
                color: '#10b981',
                background: 'rgba(16, 185, 129, 0.12)',
                padding: '2px 8px',
                borderRadius: 4
              }}>
                Arsitektur Final Hybrid
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: 10 }}>
              <label style={{
                border: (labelPrinterSettings.printEngine || 'hybrid_tspl') === 'hybrid_tspl' ? '2px solid #10b981' : '1px solid var(--border-light, #3f3f46)',
                background: (labelPrinterSettings.printEngine || 'hybrid_tspl') === 'hybrid_tspl' ? 'rgba(16, 185, 129, 0.08)' : 'transparent',
                borderRadius: 8,
                padding: 12,
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: 4
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="radio"
                    name="labelPrintEngine"
                    value="hybrid_tspl"
                    checked={(labelPrinterSettings.printEngine || 'hybrid_tspl') === 'hybrid_tspl'}
                    onChange={() => setLabelPrinterSettings(p => ({ ...p, printEngine: 'hybrid_tspl' }))}
                  />
                  <strong style={{ fontSize: 13, color: 'var(--text-primary)' }}>
                    Hybrid Canvas + CODE128 (Rekomendasi)
                  </strong>
                </div>
                <span style={{ fontSize: 11, color: 'var(--text-secondary)', paddingLeft: 22 }}>
                  Teks Canvas HD (2 strip biner) + Barcode native TSPL CODE128. Teks rapi seperti PC, barcode 100% tajam, dan transfer BLE 2x lebih cepat.
                </span>
              </label>

              <label style={{
                border: labelPrinterSettings.printEngine === 'graphic_hd' ? '2px solid #3b82f6' : '1px solid var(--border-light, #3f3f46)',
                background: labelPrinterSettings.printEngine === 'graphic_hd' ? 'rgba(59, 130, 246, 0.08)' : 'transparent',
                borderRadius: 8,
                padding: 12,
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: 4
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="radio"
                    name="labelPrintEngine"
                    value="graphic_hd"
                    checked={labelPrinterSettings.printEngine === 'graphic_hd'}
                    onChange={() => setLabelPrinterSettings(p => ({ ...p, printEngine: 'graphic_hd' }))}
                  />
                  <strong style={{ fontSize: 13, color: 'var(--text-primary)' }}>
                    Full Grafik Canvas HD
                  </strong>
                </div>
                <span style={{ fontSize: 11, color: 'var(--text-secondary)', paddingLeft: 22 }}>
                  Seluruh stiker termasuk barcode dirender sebagai gambar bitmap biner 203 DPI.
                </span>
              </label>

              <label style={{
                border: labelPrinterSettings.printEngine === 'tspl_text' ? '2px solid #3b82f6' : '1px solid var(--border-light, #3f3f46)',
                background: labelPrinterSettings.printEngine === 'tspl_text' ? 'rgba(59, 130, 246, 0.08)' : 'transparent',
                borderRadius: 8,
                padding: 12,
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: 4
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="radio"
                    name="labelPrintEngine"
                    value="tspl_text"
                    checked={labelPrinterSettings.printEngine === 'tspl_text'}
                    onChange={() => setLabelPrinterSettings(p => ({ ...p, printEngine: 'tspl_text' }))}
                  />
                  <strong style={{ fontSize: 13, color: 'var(--text-primary)' }}>
                    Teks Mentah TSPL (ROM)
                  </strong>
                </div>
                <span style={{ fontSize: 11, color: 'var(--text-secondary)', paddingLeft: 22 }}>
                  Menggunakan font ROM internal printer. Karakter besar bawaan firmware.
                </span>
              </label>
            </div>

            {/* Polaritas Bitmap */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, paddingTop: 4 }}>
              <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>
                Polaritas Bitmap Printer:
              </label>
              <select
                className="form-control"
                value={labelPrinterSettings.bitmapPolarity || 'inverted_rpp02n'}
                onChange={e => setLabelPrinterSettings(p => ({ ...p, bitmapPolarity: e.target.value as any }))}
                style={{ width: 'auto', minWidth: 220, height: 34, fontSize: 12 }}
              >
                <option value="inverted_rpp02n">RPP02N / Iware / Rongta (0=Hitam, 1=Putih)</option>
                <option value="standard_tsc">Standard TSC / Xprinter (1=Hitam, 0=Putih)</option>
              </select>
            </div>
          </div>

          {/* Section 3: Kalibrasi Cetak (Density, Speed, Gap) */}
          <div style={{
            background: 'var(--bg-elevated, #24242c)',
            border: '1px solid var(--border-light, #3f3f46)',
            borderRadius: 10,
            padding: 16,
            display: 'flex',
            flexDirection: 'column',
            gap: 14
          }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-primary)' }}>
              🎯 Kalibrasi Mesin Cetak Label
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14 }}>
              {/* Density / Kegelapan */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                  <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>
                    Tingkat Kegelapan (Density)
                  </label>
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#3b82f6' }}>
                    Level {labelPrinterSettings.density}
                  </span>
                </div>
                <input
                  type="range"
                  min="1"
                  max="15"
                  step="1"
                  value={labelPrinterSettings.density}
                  onChange={e => setLabelPrinterSettings(p => ({ ...p, density: parseInt(e.target.value) || 8 }))}
                  style={{ width: '100%', cursor: 'pointer' }}
                />
                <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                  Rekomendasi: 8 (Naikkan jika cetakan barcode tipis).
                </div>
              </div>

              {/* Kecepatan Cetak */}
              <div>
                <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 4, display: 'block' }}>
                  Kecepatan Cetak (Speed)
                </label>
                <select
                  className="form-control"
                  value={labelPrinterSettings.speed}
                  onChange={e => setLabelPrinterSettings(p => ({ ...p, speed: parseInt(e.target.value) || 3 }))}
                  style={{ width: '100%', height: 38, fontSize: 12.5 }}
                >
                  <option value={2}>2 inch/detik (Lambat - Sangat Tajam)</option>
                  <option value={3}>3 inch/detik (Standar Seimbang)</option>
                  <option value={4}>4 inch/detik (Cepat)</option>
                </select>
              </div>

              {/* Sensor Media */}
              <div>
                <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 4, display: 'block' }}>
                  Sensor Kertas Stiker
                </label>
                <select
                  className="form-control"
                  value={labelPrinterSettings.sensorType}
                  onChange={e => setLabelPrinterSettings(p => ({ ...p, sensorType: e.target.value as any }))}
                  style={{ width: '100%', height: 38, fontSize: 12.5 }}
                >
                  <option value="gap">Gap Sensor (Celah Stiker 2mm)</option>
                  <option value="continuous">Continuous (Roll Stiker Tanpa Celah)</option>
                  <option value="black_mark">Black Mark (Garis Hitam)</option>
                </select>
              </div>
            </div>
          </div>
        </div>
      </Modal>

      {/* Floating Toast Notification */}
      {printToastMsg && (
        <div style={{
          position: 'fixed',
          top: 20,
          right: 20,
          background: printToastMsg.type === 'success' ? '#15803d' : printToastMsg.type === 'error' ? '#b91c1c' : '#1d4ed8',
          color: '#ffffff',
          padding: '12px 18px',
          borderRadius: 8,
          boxShadow: '0 8px 24px rgba(0,0,0,0.3)',
          zIndex: 9999,
          fontSize: 13,
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          animation: 'fadeIn 0.2s ease',
        }}>
          <span>{printToastMsg.type === 'success' ? '✅' : printToastMsg.type === 'error' ? '❌' : 'ℹ️'}</span>
          <span>{printToastMsg.text}</span>
        </div>
      )}

      {/* Dedicated Invisible Print Stage Component */}
      <PrintBarcodeLabel
        items={printQueue}
        settingsOverride={settings}
      />
    </div>
  );
}

