import React, { useState } from 'react';
import { REFERENCE_IMAGES } from '../utils/resorts';

interface ReferenceGalleryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onJumpToResort: (resortName: string) => void;
}

export const ReferenceGalleryModal: React.FC<ReferenceGalleryModalProps> = ({
  isOpen,
  onClose,
  onJumpToResort
}) => {
  const [selectedImgId, setSelectedImgId] = useState<string>(REFERENCE_IMAGES[0].id);

  if (!isOpen) return null;

  const activeImg = REFERENCE_IMAGES.find((img) => img.id === selectedImgId) || REFERENCE_IMAGES[0];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-window" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3>Reference Track Map Snapshots (from Data_and_images)</h3>
            <p className="modal-subtitle">
              Compare original static track renders with the interactive live GPS telemetry map
            </p>
          </div>
          <div className="modal-header-actions">
            <button
              className="btn btn-primary-outline"
              onClick={() => {
                onJumpToResort(activeImg.resortName);
                onClose();
              }}
            >
              Zoom Live Map to {activeImg.resortName} →
            </button>
            <button className="btn-close-modal" onClick={onClose}>
              ×
            </button>
          </div>
        </div>

        <div className="modal-body">
          <div className="gallery-sidebar">
            {REFERENCE_IMAGES.map((img) => (
              <div
                key={img.id}
                className={`gallery-thumb-card ${img.id === activeImg.id ? 'active' : ''}`}
                onClick={() => setSelectedImgId(img.id)}
              >
                <div className="gtc-title">{img.title}</div>
                <div className="gtc-meta">
                  <span>{img.resortName}</span> • <span>{img.season}</span> •{' '}
                  <span className="gtc-tag">{img.category}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="gallery-stage">
            <img src={activeImg.path} alt={activeImg.title} className="gallery-full-img" />
            <div className="gallery-caption">
              <strong>{activeImg.title}</strong> — <code>{activeImg.path}</code>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
