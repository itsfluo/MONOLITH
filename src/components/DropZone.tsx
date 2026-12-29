import React, { useRef, useState } from 'react';
import { Upload, X } from 'lucide-react';

interface DropZoneProps {
  label: string;
  accept: string;
  fileName: string | null;
  subText?: string;
  requiredTag?: string;
  onFile: (file: File) => void;
  onClear?: () => void;
}

export const DropZone: React.FC<DropZoneProps> = ({
  label,
  accept,
  fileName,
  subText,
  requiredTag,
  onFile,
  onClear,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onFile(file);
  };

  return (
    <div
      className={`dropzone ${dragging ? 'dragging' : ''} ${fileName ? 'loaded' : ''}`}
      onClick={() => inputRef.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click();
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = '';
        }}
      />
      <div className="dropzone-info">
        <div className="dropzone-title">
          {label}{' '}
          {requiredTag ? (
            <span style={{ color: requiredTag === 'REQ' ? 'var(--accent)' : '#666' }}>
              [{requiredTag}]
            </span>
          ) : null}
        </div>
        <div className="dropzone-file" style={{ color: fileName ? '#ffffff' : '#666666' }}>
          {fileName || `Drop ${accept} or click to browse`}
        </div>
        {subText ? <div className="dropzone-sub">{subText}</div> : null}
      </div>
      {fileName && onClear ? (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          title="Remove file"
          onClick={(e) => {
            e.stopPropagation();
            onClear();
          }}
        >
          <X size={12} />
        </button>
      ) : (
        <Upload size={14} color={dragging ? 'var(--accent)' : '#888888'} />
      )}
    </div>
  );
};
