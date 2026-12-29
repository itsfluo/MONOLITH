import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Folder, FolderPlus, ArrowUp, HardDrive, X, Check } from 'lucide-react';

interface FolderBrowserModalProps {
  open: boolean;
  initialPath: string;
  defaultExportsDir: string;
  onSelect: (path: string) => void;
  onClose: () => void;
}

interface DirEntry {
  name: string;
  path: string;
}

interface QuickLink {
  label: string;
  path: string;
}

function getApiBase(): string {
  if (typeof window !== 'undefined' && window.location.port === '5173') {
    return `http://${window.location.hostname || '127.0.0.1'}:3001`;
  }
  return '';
}

export const FolderBrowserModal: React.FC<FolderBrowserModalProps> = ({
  open,
  initialPath,
  defaultExportsDir,
  onSelect,
  onClose,
}) => {
  const [drives, setDrives] = useState<string[]>([]);
  const [quick, setQuick] = useState<QuickLink[]>([]);
  const [currentPath, setCurrentPath] = useState('');
  const [pathInput, setPathInput] = useState('');
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [dirs, setDirs] = useState<DirEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const mouseDownOnBackdropRef = useRef(false);

  const loadDir = useCallback(async (targetPath: string) => {
    setLoading(true);
    setError(null);
    try {
      const base = getApiBase();
      const res = await fetch(`${base}/api/fs/list?path=${encodeURIComponent(targetPath)}`);
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Impossibile leggere la cartella.');
      }
      setCurrentPath(json.path);
      setPathInput(json.path);
      setParentPath(json.parent);
      setDirs(Array.isArray(json.dirs) ? json.dirs : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setCreatingFolder(false);
    setNewFolderName('');
    setError(null);

    const base = getApiBase();
    fetch(`${base}/api/fs/roots`)
      .then((r) => r.json())
      .then((json) => {
        if (json.ok) {
          setDrives(Array.isArray(json.drives) ? json.drives : []);
          setQuick(Array.isArray(json.quick) ? json.quick : []);
        }
      })
      .catch(() => undefined);

    const startPath = initialPath.trim() || defaultExportsDir || 'C:\\';
    loadDir(startPath);
  }, [open, initialPath, defaultExportsDir, loadDir]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleCreateFolder = async () => {
    const trimmed = newFolderName.trim();
    if (!trimmed || !currentPath) return;
    setError(null);
    try {
      const base = getApiBase();
      const res = await fetch(`${base}/api/fs/mkdir`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parent: currentPath, name: trimmed }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Creazione cartella fallita.');
      }
      setNewFolderName('');
      setCreatingFolder(false);
      await loadDir(json.path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        mouseDownOnBackdropRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && mouseDownOnBackdropRef.current) {
          onClose();
        }
        mouseDownOnBackdropRef.current = false;
      }}
    >
      <div className="modal-dialog" style={{ width: 'min(620px, 100%)' }} role="dialog" aria-modal="true">
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Folder size={14} color="var(--accent)" />
            <span className="brand-title" style={{ fontSize: 12 }}>SELEZIONA CARTELLA EXPORT</span>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={13} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 10 }}>
          {/* Quick Drives & User Folders */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {drives.map((d) => (
              <button
                key={d}
                type="button"
                className={`btn btn-ghost btn-sm ${currentPath.toUpperCase() === d.toUpperCase() ? 'active' : ''}`}
                onClick={() => loadDir(d)}
              >
                <HardDrive size={11} />
                {d}
              </button>
            ))}
            {quick.map((q) => (
              <button
                key={q.path}
                type="button"
                className={`btn btn-ghost btn-sm ${currentPath.toLowerCase() === q.path.toLowerCase() ? 'active' : ''}`}
                onClick={() => loadDir(q.path)}
              >
                {q.label}
              </button>
            ))}
          </div>

          {/* Current path bar */}
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={!parentPath || loading}
              onClick={() => parentPath && loadDir(parentPath)}
              title="Cartella superiore"
            >
              <ArrowUp size={12} />
            </button>
            <input
              type="text"
              value={pathInput}
              onChange={(e) => setPathInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && pathInput.trim()) loadDir(pathInput.trim());
              }}
              placeholder="D:\percorso\cartella"
            />
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => pathInput.trim() && loadDir(pathInput.trim())}
            >
              VAI
            </button>
            <button
              type="button"
              className={`btn btn-ghost btn-sm ${creatingFolder ? 'active' : ''}`}
              onClick={() => setCreatingFolder((v) => !v)}
              title="Nuova sottocartella"
            >
              <FolderPlus size={12} />
            </button>
          </div>

          {creatingFolder ? (
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                type="text"
                autoFocus
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreateFolder();
                }}
                placeholder="Nome nuova cartella..."
              />
              <button type="button" className="btn btn-accent btn-sm" onClick={handleCreateFolder}>
                CREA
              </button>
            </div>
          ) : null}

          {error ? <div className="error-box">{error}</div> : null}

          {/* Directory Listing */}
          <div
            style={{
              border: '1px solid var(--border-hairline)',
              background: 'var(--bg-void)',
              height: 260,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {loading ? (
              <div className="hint-text" style={{ padding: 14 }}>Caricamento...</div>
            ) : dirs.length === 0 ? (
              <div className="hint-text" style={{ padding: 14 }}>
                Nessuna sottocartella qui. Puoi selezionare direttamente questa cartella.
              </div>
            ) : (
              dirs.map((d) => (
                <button
                  key={d.path}
                  type="button"
                  onClick={() => loadDir(d.path)}
                  style={{
                    appearance: 'none',
                    border: 'none',
                    borderBottom: '1px solid #161616',
                    background: 'transparent',
                    color: '#ffffff',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 11,
                    padding: '8px 10px',
                    textAlign: 'left',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    cursor: 'pointer',
                  }}
                >
                  <Folder size={13} color="var(--accent)" />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {d.name}
                  </span>
                </button>
              ))
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <span className="hint-text" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {currentPath}
            </span>
            <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
                ANNULLA
              </button>
              <button
                type="button"
                className="btn btn-accent btn-sm"
                disabled={!currentPath}
                onClick={() => {
                  onSelect(currentPath);
                  onClose();
                }}
              >
                <Check size={12} />
                SELEZIONA CARTELLA
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
