'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useBloqueoScroll } from './providers';
import { Icono } from './icons';

export interface ModalProps {
  titulo: string;
  subtitulo?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  ancho?: 'normal' | 'ancho';
}

/** Modal accesible con cabecera oscura, cierre con Escape y clic en el fondo. */
export function Modal({ titulo, subtitulo, onClose, children, footer, ancho = 'normal' }: ModalProps) {
  const [montado, setMontado] = useState(false);
  useBloqueoScroll(montado);

  useEffect(() => {
    setMontado(true);
  }, []);

  useEffect(() => {
    const alPresionar = (evento: KeyboardEvent) => {
      if (evento.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', alPresionar);
    return () => window.removeEventListener('keydown', alPresionar);
  }, [onClose]);

  if (!montado) return null;

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(evento) => {
        if (evento.target === evento.currentTarget) onClose();
      }}
    >
      <div className={`modal-card ${ancho === 'ancho' ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={titulo}>
        <div className="modal-head">
          <div>
            <h2>{titulo}</h2>
            {subtitulo ? <p>{subtitulo}</p> : null}
          </div>
          <button type="button" className="icon-close" onClick={onClose} aria-label="Cerrar ventana">
            <Icono nombre="equis" size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
