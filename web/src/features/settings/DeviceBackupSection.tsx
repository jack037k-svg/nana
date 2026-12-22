import { useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Download, FileUp, RotateCcw, Upload } from 'lucide-react';
import { ConfirmModal } from '@/components/ConfirmModal';
import { useI18n } from '@/i18n';
import { useJobActions } from '@/stores/jobs';
import { exportSettingsJSON, importSettingsJSON, resetSettings } from '@/stores/settings';

function formatExportFilename(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `nana-settings-${y}${m}${d}.json`;
}

export function DeviceBackupSection() {
  const { t } = useI18n();
  const { notify } = useJobActions();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importText, setImportText] = useState('');
  const [showPasteImport, setShowPasteImport] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  const handleExport = () => {
    const blob = new Blob([exportSettingsJSON()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = formatExportFilename();
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify(t('settings.exported'), 'success');
  };

  const applyImportedText = (raw: string) => {
    if (importSettingsJSON(raw)) {
      setShowPasteImport(false);
      setImportText('');
      notify(t('settings.imported'), 'success');
    } else {
      notify(t('settings.invalidJson'), 'error');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      applyImportedText(text);
    } catch {
      notify(t('settings.invalidJson'), 'error');
    }
  };

  return (
    <section className="space-y-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <div>
        <h2 className="text-sm font-bold text-[var(--fg-muted)]">{t('settings.deviceBackupHeading')}</h2>
        <p className="mt-1 text-xs text-[var(--fg-muted)]">{t('settings.deviceBackupDesc')}</p>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={(e) => void handleFileChange(e)}
        className="hidden"
      />

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleExport}
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold transition hover:bg-[var(--surface-3)]"
        >
          <Download className="h-3.5 w-3.5" /> {t('settings.exportJson')}
        </button>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold transition hover:bg-[var(--surface-3)]"
        >
          <FileUp className="h-3.5 w-3.5" /> {t('settings.importFileButton')}
        </button>
        <button
          type="button"
          onClick={() => setShowPasteImport((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3.5 py-2 text-xs font-semibold text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
        >
          <Upload className="h-3.5 w-3.5" />
          <span>{t('settings.importPasteToggle')}</span>
          {showPasteImport ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
      </div>

      {showPasteImport && (
        <div className="space-y-2 rounded-2xl border border-[var(--border)] bg-[var(--bg)]/50 p-3">
          <textarea
            rows={4}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder={t('settings.importPlaceholder')}
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 font-mono text-base sm:text-xs"
          />
          <button
            type="button"
            disabled={!importText.trim()}
            onClick={() => applyImportedText(importText)}
            className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-xs font-bold text-white disabled:opacity-50"
          >
            {t('settings.applyImport')}
          </button>
        </div>
      )}

      {/* Separated destructive reset row */}
      <div className="flex flex-col gap-2.5 border-t border-[var(--border)] pt-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div>
          <div className="text-sm font-semibold">{t('settings.resetDeviceLabel')}</div>
          <div className="text-xs text-[var(--fg-muted)]">{t('settings.resetDeviceDesc')}</div>
        </div>
        <button
          type="button"
          onClick={() => setResetConfirmOpen(true)}
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-500 transition hover:bg-rose-500/20"
        >
          <RotateCcw className="h-3.5 w-3.5" /> {t('common.reset')}
        </button>
      </div>

      <ConfirmModal
        open={resetConfirmOpen}
        title={t('settings.resetDeviceLabel')}
        message={t('settings.resetConfirm')}
        confirmLabel={t('common.reset')}
        tone="danger"
        onCancel={() => setResetConfirmOpen(false)}
        onConfirm={() => {
          setResetConfirmOpen(false);
          resetSettings();
          notify(t('settings.resetDone'));
        }}
      />
    </section>
  );
}
