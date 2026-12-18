import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="login-form-side" style={{ minHeight: '100vh' }}>
      <div className="login-card" style={{ textAlign: 'center' }}>
        <h2>Página no encontrada</h2>
        <p className="sub">La dirección que ingresó no existe o no está disponible.</p>
        <Link className="btn btn-primary" href="/">
          Volver al inicio
        </Link>
      </div>
    </div>
  );
}
