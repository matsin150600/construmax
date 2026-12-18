'use client';

import { useEffect, useRef, useState } from 'react';
import type { RespuestaAsistente } from '@construmax/domain';
import { mensajeDeError } from '@/lib/api-client';
import { SUGERENCIAS_ASISTENTE } from '@/lib/demo-asistente';
import { Icono } from '../icons';
import { useApp } from '../providers';

interface Mensaje {
  id: number;
  autor: 'bot' | 'user';
  texto: string;
  tipo?: RespuestaAsistente['tipo'];
}

const ETIQUETA_TIPO: Record<RespuestaAsistente['tipo'], string> = {
  CONSULTA: 'Consulta respondida con datos registrados',
  DATOS_NO_REGISTRADOS: 'Dato no registrado',
  AYUDA: 'Ayuda',
};

const SALUDO_INICIAL =
  'Hola. Soy el asistente operativo de CONSTRUMAX. Puedo consultarle sobre existencias, órdenes de compra, reposición y movimientos registrados en Bodega Central. Respondo únicamente con datos registrados en el sistema: si un dato no existe, se lo indico sin estimar ni inventar información.';

export function AsistenteView() {
  const { cliente, usuario } = useApp();
  const [mensajes, setMensajes] = useState<Mensaje[]>([{ id: 1, autor: 'bot', texto: SALUDO_INICIAL }]);
  const [sugerencias, setSugerencias] = useState<string[]>(SUGERENCIAS_ASISTENTE);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const contador = useRef(2);
  const cajaRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const caja = cajaRef.current;
    if (caja) caja.scrollTop = caja.scrollHeight;
  }, [mensajes, enviando]);

  const enviar = async (preguntaOriginal: string) => {
    const pregunta = preguntaOriginal.trim();
    if (enviando) return;
    if (pregunta.length < 2) {
      setError('Escriba una consulta de al menos 2 caracteres.');
      return;
    }
    setError(null);
    setTexto('');
    const idUsuario = contador.current++;
    setMensajes((prev) => [...prev, { id: idUsuario, autor: 'user', texto: pregunta }]);
    setEnviando(true);
    try {
      const respuesta = await cliente.consultarAsistente(pregunta);
      setMensajes((prev) => [
        ...prev,
        { id: contador.current++, autor: 'bot', texto: respuesta.respuesta, tipo: respuesta.tipo },
      ]);
      if (respuesta.sugerencias.length > 0) setSugerencias(respuesta.sugerencias);
    } catch (e) {
      setError(mensajeDeError(e));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div>
      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">Asistente operativo</div>
            <div className="card-desc">
              Consultas en lenguaje natural respondidas solo con la información registrada en el sistema para {usuario.rol === 'VENTAS' ? 'el equipo de ventas' : 'su rol'}. No
              realiza estimaciones ni proyecciones.
            </div>
          </div>
          <span className="badge badge-navy">
            <Icono nombre="chat" size={11} /> Solo datos registrados
          </span>
        </div>

        <div className="chat-box" ref={cajaRef} role="log" aria-live="polite" aria-label="Conversación con el asistente">
          {mensajes.map((m) => (
            <div key={m.id} className={`msg-row ${m.autor === 'bot' ? 'bot' : 'user'}`}>
              <div className={`msg ${m.autor === 'bot' ? 'msg-bot' : 'msg-user'}`}>{m.texto}</div>
              {m.autor === 'bot' && m.tipo ? (
                <div className="msg-meta">
                  <span className={`badge ${m.tipo === 'CONSULTA' ? 'badge-ok' : m.tipo === 'DATOS_NO_REGISTRADOS' ? 'badge-warn' : 'badge-muted'}`}>
                    {ETIQUETA_TIPO[m.tipo]}
                  </span>
                </div>
              ) : null}
            </div>
          ))}
          {enviando ? (
            <div className="msg-row bot">
              <div className="msg msg-bot">
                <span className="typing">Consultando los datos registrados…</span>
              </div>
            </div>
          ) : null}
        </div>

        {error ? (
          <div className="alert-box alert-err" role="alert">
            {error}
          </div>
        ) : null}

        <form
          className="chat-form"
          onSubmit={(e) => {
            e.preventDefault();
            void enviar(texto);
          }}
        >
          <label htmlFor="asistente-pregunta" className="form-label" style={{ position: 'absolute', left: -9999 }}>
            Escriba su consulta
          </label>
          <input
            id="asistente-pregunta"
            className="form-control"
            type="text"
            maxLength={500}
            autoComplete="off"
            placeholder="Ejemplo: ¿Puedo vender 15 unidades del tubo PVC?"
            value={texto}
            disabled={enviando}
            onChange={(e) => {
              setTexto(e.target.value);
              setError(null);
            }}
          />
          <button type="submit" className="btn btn-primary" disabled={enviando || texto.trim().length < 2}>
            <Icono nombre="enviar" size={14} /> {enviando ? 'Consultando…' : 'Preguntar'}
          </button>
        </form>

        <div className="chat-suggestions" aria-label="Consultas sugeridas">
          {sugerencias.map((s) => (
            <button
              key={s}
              type="button"
              className="suggestion-chip"
              disabled={enviando}
              onClick={() => void enviar(s)}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      <div className="info-panel" style={{ marginTop: 16 }}>
        <strong>Cómo responde el asistente:</strong> usa el saldo lógico, las unidades en revisión física, el disponible para venta, las órdenes de
        compra, la reposición calculada y el kardex. Cuando la consulta pide un dato que no está registrado (por ejemplo, clima, tipo de cambio o
        una fecha futura), lo indica explícitamente y no completa la respuesta con supuestos. Las consultas sobre permisos o funciones se responden
        con una guía breve de uso.
      </div>
    </div>
  );
}
