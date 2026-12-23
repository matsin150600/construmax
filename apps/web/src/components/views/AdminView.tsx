'use client';

import { useEffect, useState } from 'react';
import { ETIQUETA_ROL, ROLES, type Rol, type UsuarioAdmin } from '@construmax/domain';
import { useApp, useToast } from '../providers';
import { mensajeDeError } from '@/lib/api-client';

type Tab = 'usuarios' | 'proveedores' | 'productos' | 'categorias' | 'ubicaciones';

const TABS: { id: Tab; label: string }[] = [
  { id: 'usuarios', label: 'Usuarios' },
  { id: 'proveedores', label: 'Proveedores' },
  { id: 'productos', label: 'Productos' },
  { id: 'categorias', label: 'Categorías' },
  { id: 'ubicaciones', label: 'Ubicaciones' },
];

export function AdminView() {
  const { cliente } = useApp();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('usuarios');

  return (
    <div className="stack">
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Administración</h2>
            <p className="card-sub">Gestiona usuarios, roles y catálogos maestros desde la aplicación.</p>
          </div>
        </div>
        <div className="tabs-row" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: '0 16px 16px' }}>
          {TABS.map((t) => (
            <button key={t.id} type="button" className={`btn btn-sm ${tab === t.id ? 'btn-navy' : 'btn-ghost'}`} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'usuarios' && <UsuariosPanel />}
      {tab === 'proveedores' && <ProveedoresPanel />}
      {tab === 'productos' && <ProductosPanel />}
      {tab === 'categorias' && <CategoriasPanel />}
      {tab === 'ubicaciones' && <UbicacionesPanel />}
    </div>
  );
}

function UsuariosPanel() {
  const { cliente, usuario } = useApp();
  const toast = useToast();
  const [items, setItems] = useState<UsuarioAdmin[]>([]);
  const [cargando, setCargando] = useState(true);
  const [editando, setEditando] = useState<UsuarioAdmin | null>(null);
  const [creando, setCreando] = useState(false);
  const [form, setForm] = useState<any>({ email: '', nombre: '', rol: 'ALMACEN', password: '', debeCambiarPassword: true, activo: true, bloqueado: false });
  const [guardando, setGuardando] = useState(false);

  const cargar = async () => {
    setCargando(true);
    try { setItems(await cliente.listarUsuarios()); }
    catch (e) { toast.err(mensajeDeError(e)); }
    finally { setCargando(false); }
  };
  useEffect(() => { void cargar(); }, []);

  const abrirCrear = () => { setEditando(null); setForm({ email: '', nombre: '', rol: 'ALMACEN', password: '', debeCambiarPassword: true, activo: true, bloqueado: false }); setCreando(true); };
  const abrirEditar = (u: UsuarioAdmin) => { setCreando(false); setEditando(u); setForm({ email: u.email, nombre: u.nombre, rol: u.rol, passwordNueva: '', debeCambiarPassword: u.debeCambiarPassword, activo: u.activo, bloqueado: u.bloqueado }); };

  const guardar = async () => {
    setGuardando(true);
    try {
      if (creando) {
        await cliente.crearUsuario({ email: form.email, nombre: form.nombre, rol: form.rol, password: form.password, debeCambiarPassword: !!form.debeCambiarPassword });
        toast.ok('Usuario creado.');
      } else if (editando) {
        const payload: any = { email: form.email, nombre: form.nombre, rol: form.rol, activo: !!form.activo, bloqueado: !!form.bloqueado, debeCambiarPassword: !!form.debeCambiarPassword };
        if (form.passwordNueva) payload.passwordNueva = form.passwordNueva;
        await cliente.actualizarUsuario(editando.id, payload);
        toast.ok('Usuario actualizado.');
      }
      setCreando(false); setEditando(null);
      await cargar();
    } catch (e) { toast.err(mensajeDeError(e)); }
    finally { setGuardando(false); }
  };

  const toggleEstado = async (u: UsuarioAdmin, campo: 'activo' | 'bloqueado', valor: boolean) => {
    try {
      await cliente.actualizarUsuario(u.id, { [campo]: valor } as any);
      toast.ok('Cambio guardado.');
      await cargar();
    } catch (e) { toast.err(mensajeDeError(e)); }
  };

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h3 className="card-title">Usuarios y roles</h3>
          <p className="card-sub">Crea usuarios, asigna roles, activa/bloquea accesos y rota credenciales. No se eliminan usuarios con historial.</p>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={abrirCrear}>Nuevo usuario</button>
      </div>

      {(creando || editando) && (
        <div style={{ padding: 16, borderBottom: '1px solid var(--line)' }}>
          <div className="form-grid" style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))' }}>
            <label className="field"><span>Nombre</span><input className="input" value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} /></label>
            <label className="field"><span>Correo</span><input className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            <label className="field"><span>Rol</span>
              <select className="input" value={form.rol} onChange={(e) => setForm({ ...form, rol: e.target.value as Rol })}>
                {ROLES.map((r) => <option key={r} value={r}>{ETIQUETA_ROL[r]}</option>)}
              </select>
            </label>
            {creando ? (
              <label className="field"><span>Contraseña temporal</span><input className="input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
            ) : (
              <label className="field"><span>Nueva contraseña (opcional)</span><input className="input" type="password" value={form.passwordNueva} onChange={(e) => setForm({ ...form, passwordNueva: e.target.value })} placeholder="Dejar vacío para no cambiar" /></label>
            )}
            <label className="field" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={!!form.debeCambiarPassword} onChange={(e) => setForm({ ...form, debeCambiarPassword: e.target.checked })} /> <span>Forzar cambio de contraseña</span></label>
            {!creando && <label className="field" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={!!form.activo} onChange={(e) => setForm({ ...form, activo: e.target.checked })} /> <span>Usuario activo</span></label>}
            {!creando && <label className="field" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={!!form.bloqueado} onChange={(e) => setForm({ ...form, bloqueado: e.target.checked })} /> <span>Usuario bloqueado</span></label>}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button type="button" className="btn btn-primary btn-sm" disabled={guardando} onClick={() => void guardar()}>{guardando ? 'Guardando...' : 'Guardar'}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setCreando(false); setEditando(null); }}>Cancelar</button>
          </div>
        </div>
      )}

      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th><th>Estado</th><th>Último acceso</th><th>Acciones</th></tr></thead>
          <tbody>
            {cargando ? <tr><td colSpan={6}>Cargando...</td></tr> : items.map((u) => {
              const esYo = u.id === usuario.id;
              return (
                <tr key={u.id}>
                  <td>{u.nombre}{esYo ? ' (tú)' : ''}</td>
                  <td>{u.email}</td>
                  <td>{ETIQUETA_ROL[u.rol]}</td>
                  <td>
                    <span className={`badge ${u.activo && !u.bloqueado ? 'badge-ok' : 'badge-warn'}`}>{!u.activo ? 'Inactivo' : u.bloqueado ? 'Bloqueado' : 'Activo'}</span>
                    {u.debeCambiarPassword ? <span className="badge badge-muted" style={{ marginLeft: 6 }}>Cambio de clave pendiente</span> : null}
                  </td>
                  <td>{u.ultimoAcceso ? new Date(u.ultimoAcceso).toLocaleString('es-PE') : 'Sin acceso'}</td>
                  <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => abrirEditar(u)}>Editar</button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={esYo} onClick={() => void toggleEstado(u, 'activo', !u.activo)}>{u.activo ? 'Desactivar' : 'Activar'}</button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={esYo} onClick={() => void toggleEstado(u, 'bloqueado', !u.bloqueado)}>{u.bloqueado ? 'Desbloquear' : 'Bloquear'}</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ProveedoresPanel() {
  const { cliente } = useApp();
  const toast = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [form, setForm] = useState<any>({ ruc: '', razonSocial: '', contacto: '', telefono: '', email: '', plazoEntregaDias: '', loteMinimo: '', condiciones: '', activo: true });
  const [editId, setEditId] = useState<number | null>(null);
  const cargar = async () => { try { setItems(await cliente.listarProveedores()); } catch (e) { toast.err(mensajeDeError(e)); } };
  useEffect(() => { void cargar(); }, []);
  const limpiar = () => { setEditId(null); setForm({ ruc: '', razonSocial: '', contacto: '', telefono: '', email: '', plazoEntregaDias: '', loteMinimo: '', condiciones: '', activo: true }); };
  const guardar = async () => {
    try {
      const payload = { ...form, plazoEntregaDias: form.plazoEntregaDias === '' ? null : Number(form.plazoEntregaDias), loteMinimo: form.loteMinimo === '' ? null : Number(form.loteMinimo) };
      if (editId) await cliente.actualizarProveedor(editId, payload); else await cliente.crearProveedor(payload);
      toast.ok('Proveedor guardado.'); limpiar(); await cargar();
    } catch (e) { toast.err(mensajeDeError(e)); }
  };
  return (
    <div className="card">
      <div className="card-header"><div><h3 className="card-title">Proveedores</h3><p className="card-sub">Alta, edición y activación/desactivación lógica con RUC único.</p></div></div>
      <div style={{ padding: 16, borderBottom: '1px solid var(--line)' }}>
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))' }}>
          <label className="field"><span>RUC</span><input className="input" value={form.ruc} onChange={(e) => setForm({ ...form, ruc: e.target.value })} /></label>
          <label className="field"><span>Razón social</span><input className="input" value={form.razonSocial} onChange={(e) => setForm({ ...form, razonSocial: e.target.value })} /></label>
          <label className="field"><span>Contacto</span><input className="input" value={form.contacto} onChange={(e) => setForm({ ...form, contacto: e.target.value })} /></label>
          <label className="field"><span>Teléfono</span><input className="input" value={form.telefono} onChange={(e) => setForm({ ...form, telefono: e.target.value })} /></label>
          <label className="field"><span>Correo</span><input className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
          <label className="field"><span>Plazo entrega (días)</span><input className="input" type="number" value={form.plazoEntregaDias} onChange={(e) => setForm({ ...form, plazoEntregaDias: e.target.value })} /></label>
          <label className="field"><span>Lote mínimo</span><input className="input" type="number" value={form.loteMinimo} onChange={(e) => setForm({ ...form, loteMinimo: e.target.value })} /></label>
          <label className="field"><span>Condiciones</span><input className="input" value={form.condiciones} onChange={(e) => setForm({ ...form, condiciones: e.target.value })} /></label>
          <label className="field" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={!!form.activo} onChange={(e) => setForm({ ...form, activo: e.target.checked })} /> <span>Activo</span></label>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void guardar()}>{editId ? 'Actualizar' : 'Crear'} proveedor</button>
          {editId && <button type="button" className="btn btn-ghost btn-sm" onClick={limpiar}>Cancelar</button>}
        </div>
      </div>
      <div className="table-wrap"><table className="table"><thead><tr><th>RUC</th><th>Razón social</th><th>Plazo</th><th>Lote mínimo</th><th>Estado</th><th></th></tr></thead>
        <tbody>{items.map((p) => (<tr key={p.id}><td>{p.ruc}</td><td>{p.razonSocial}</td><td>{p.plazoEntregaDias ?? '—'}</td><td>{p.loteMinimo ?? '—'}</td><td><span className={`badge ${p.activo ? 'badge-ok' : 'badge-warn'}`}>{p.activo ? 'Activo' : 'Inactivo'}</span></td><td><button type="button" className="btn btn-ghost btn-sm" onClick={() => { setEditId(p.id); setForm({ ruc: p.ruc, razonSocial: p.razonSocial, contacto: p.contacto ?? '', telefono: p.telefono ?? '', email: p.email ?? '', plazoEntregaDias: p.plazoEntregaDias ?? '', loteMinimo: p.loteMinimo ?? '', condiciones: p.condiciones ?? '', activo: p.activo }); }}>Editar</button></td></tr>))}</tbody>
      </table></div>
    </div>
  );
}

function CategoriasPanel() {
  const { cliente } = useApp();
  const toast = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [nombre, setNombre] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [editId, setEditId] = useState<number | null>(null);
  const cargar = async () => { try { setItems(await cliente.listarCategorias()); } catch (e) { toast.err(mensajeDeError(e)); } };
  useEffect(() => { void cargar(); }, []);
  const guardar = async () => { try { if (editId) await cliente.actualizarCategoria(editId, { nombre, descripcion }); else await cliente.crearCategoria({ nombre, descripcion }); setNombre(''); setDescripcion(''); setEditId(null); toast.ok('Categoría guardada.'); await cargar(); } catch (e) { toast.err(mensajeDeError(e)); } };
  return (
    <div className="card"><div className="card-header"><div><h3 className="card-title">Categorías</h3><p className="card-sub">Catálogo de categorías de productos.</p></div></div>
      <div style={{ padding: 16, borderBottom: '1px solid var(--line)', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input className="input" placeholder="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} />
        <input className="input" placeholder="Descripción (opcional)" value={descripcion} onChange={(e) => setDescripcion(e.target.value)} />
        <button type="button" className="btn btn-primary btn-sm" onClick={() => void guardar()}>{editId ? 'Actualizar' : 'Crear'}</button>
        {editId && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setEditId(null); setNombre(''); setDescripcion(''); }}>Cancelar</button>}
      </div>
      <div className="table-wrap"><table className="table"><thead><tr><th>Nombre</th><th>Descripción</th><th></th></tr></thead><tbody>{items.map((c) => (<tr key={c.id}><td>{c.nombre}</td><td>{c.descripcion || '—'}</td><td><button type="button" className="btn btn-ghost btn-sm" onClick={() => { setEditId(c.id); setNombre(c.nombre); setDescripcion(c.descripcion || ''); }}>Editar</button></td></tr>))}</tbody></table></div>
    </div>
  );
}

function ProductosPanel() {
  const { cliente } = useApp();
  const toast = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [categorias, setCategorias] = useState<any[]>([]);
  const [unidades, setUnidades] = useState<any[]>([]);
  const [form, setForm] = useState<any>({ sku: '', nombre: '', idCategoria: '', idUnidad: '', factorConversion: 1, activo: true });
  const [editId, setEditId] = useState<number | null>(null);
  const cargar = async () => {
    try { const [p, c, u] = await Promise.all([cliente.listarProductos(), cliente.listarCategorias(), cliente.listarUnidades()]); setItems(p); setCategorias(c); setUnidades(u); }
    catch (e) { toast.err(mensajeDeError(e)); }
  };
  useEffect(() => { void cargar(); }, []);
  const guardar = async () => {
    try {
      const payload = { ...form, idCategoria: Number(form.idCategoria), idUnidad: Number(form.idUnidad), factorConversion: Number(form.factorConversion || 1) };
      if (editId) await cliente.actualizarProducto(editId, payload); else await cliente.crearProducto(payload);
      toast.ok('Producto guardado.'); setEditId(null); setForm({ sku: '', nombre: '', idCategoria: '', idUnidad: '', factorConversion: 1, activo: true }); await cargar();
    } catch (e) { toast.err(mensajeDeError(e)); }
  };
  return (
    <div className="card"><div className="card-header"><div><h3 className="card-title">Productos</h3><p className="card-sub">Alta, edición y desactivación lógica. El SKU es único (si se repite, se rechaza).</p></div></div>
      <div style={{ padding: 16, borderBottom: '1px solid var(--line)' }}>
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))' }}>
          <label className="field"><span>SKU</span><input className="input" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value.toUpperCase() })} /></label>
          <label className="field"><span>Nombre</span><input className="input" value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} /></label>
          <label className="field"><span>Categoría</span><select className="input" value={form.idCategoria} onChange={(e) => setForm({ ...form, idCategoria: e.target.value })}><option value="">Seleccione</option>{categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></label>
          <label className="field"><span>Unidad base</span><select className="input" value={form.idUnidad} onChange={(e) => setForm({ ...form, idUnidad: e.target.value })}><option value="">Seleccione</option>{unidades.map((u) => <option key={u.id} value={u.id}>{u.codigo} - {u.nombre}</option>)}</select></label>
          <label className="field"><span>Factor de conversión</span><input className="input" type="number" step="0.000001" value={form.factorConversion} onChange={(e) => setForm({ ...form, factorConversion: e.target.value })} /></label>
          <label className="field" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={!!form.activo} onChange={(e) => setForm({ ...form, activo: e.target.checked })} /> <span>Activo</span></label>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}><button type="button" className="btn btn-primary btn-sm" onClick={() => void guardar()}>{editId ? 'Actualizar' : 'Crear'} producto</button>{editId && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setEditId(null); setForm({ sku: '', nombre: '', idCategoria: '', idUnidad: '', factorConversion: 1, activo: true }); }}>Cancelar</button>}</div>
      </div>
      <div className="table-wrap"><table className="table"><thead><tr><th>SKU</th><th>Nombre</th><th>Categoría</th><th>Unidad</th><th>Factor</th><th>Estado</th><th></th></tr></thead>
        <tbody>{items.map((p) => (<tr key={p.id}><td>{p.sku}</td><td>{p.nombre}</td><td>{p.categoria}</td><td>{p.unidadCodigo}</td><td>{p.factorConversion}</td><td><span className={`badge ${p.activo ? 'badge-ok' : 'badge-warn'}`}>{p.activo ? 'Activo' : 'Inactivo'}</span></td><td><button type="button" className="btn btn-ghost btn-sm" onClick={() => { setEditId(p.id); setForm({ sku: p.sku, nombre: p.nombre, idCategoria: p.idCategoria, idUnidad: p.idUnidad, factorConversion: p.factorConversion, activo: p.activo }); }}>Editar</button></td></tr>))}</tbody>
      </table></div>
    </div>
  );
}

function UbicacionesPanel() {
  const { cliente } = useApp();
  const toast = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [form, setForm] = useState<any>({ codigo: '', nombre: '', tipo: 'BODEGA', activo: true });
  const [editId, setEditId] = useState<number | null>(null);
  const cargar = async () => { try { setItems(await cliente.listarUbicaciones()); } catch (e) { toast.err(mensajeDeError(e)); } };
  useEffect(() => { void cargar(); }, []);
  const guardar = async () => { try { if (editId) await cliente.actualizarUbicacion(editId, form); else await cliente.crearUbicacion(form); setEditId(null); setForm({ codigo: '', nombre: '', tipo: 'BODEGA', activo: true }); toast.ok('Ubicación guardada.'); await cargar(); } catch (e) { toast.err(mensajeDeError(e)); } };
  return (
    <div className="card"><div className="card-header"><div><h3 className="card-title">Ubicaciones y almacenes</h3><p className="card-sub">Gestión de almacenes/ubicaciones operativas.</p></div></div>
      <div style={{ padding: 16, borderBottom: '1px solid var(--line)', display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))' }}>
        <label className="field"><span>Código</span><input className="input" value={form.codigo} onChange={(e) => setForm({ ...form, codigo: e.target.value.toUpperCase() })} /></label>
        <label className="field"><span>Nombre</span><input className="input" value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} /></label>
        <label className="field"><span>Tipo</span><select className="input" value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })}><option value="BODEGA">Bodega</option><option value="OBRA">Obra</option><option value="TIENDA">Tienda</option></select></label>
        <label className="field" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={!!form.activo} onChange={(e) => setForm({ ...form, activo: e.target.checked })} /> <span>Activa</span></label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'end' }}><button type="button" className="btn btn-primary btn-sm" onClick={() => void guardar()}>{editId ? 'Actualizar' : 'Crear'}</button>{editId && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setEditId(null); setForm({ codigo: '', nombre: '', tipo: 'BODEGA', activo: true }); }}>Cancelar</button>}</div>
      </div>
      <div className="table-wrap"><table className="table"><thead><tr><th>Código</th><th>Nombre</th><th>Tipo</th><th>Estado</th><th></th></tr></thead><tbody>{items.map((u) => (<tr key={u.id}><td>{u.codigo}</td><td>{u.nombre}</td><td>{u.tipo}</td><td><span className={`badge ${u.activo ? 'badge-ok' : 'badge-warn'}`}>{u.activo ? 'Activa' : 'Inactiva'}</span></td><td><button type="button" className="btn btn-ghost btn-sm" onClick={() => { setEditId(u.id); setForm({ codigo: u.codigo, nombre: u.nombre, tipo: u.tipo, activo: u.activo }); }}>Editar</button></td></tr>))}</tbody></table></div>
    </div>
  );
}
