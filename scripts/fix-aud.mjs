import fs from 'node:fs';
let s = fs.readFileSync('apps/api/src/routes.ts','utf8');
s = s.replace("router.get('/auditoria/discrepancias', auth, requerirRol('ADMIN'), async (_req, res) => {", "router.get('/auditoria/discrepancias', auth, requerirRol('ADMIN', 'AUDITORIA'), async (_req, res) => {");
s = s.replace("router.post('/auditoria/discrepancias/:id/resolver', auth, requerirRol('ADMIN'), async (req, res) => {", "router.post('/auditoria/discrepancias/:id/resolver', auth, requerirRol('ADMIN'), async (req, res) => {");
s = s.replace("router.get('/auditoria/eventos', auth, requerirRol('ADMIN'), async (req, res) => {", "router.get('/auditoria/eventos', auth, requerirRol('ADMIN', 'AUDITORIA'), async (req, res) => {");
s = s.replace("router.get('/auditoria/ajustes', auth, requerirRol('ADMIN'), async (req, res) => {", "router.get('/auditoria/ajustes', auth, requerirRol('ADMIN', 'AUDITORIA'), async (req, res) => {");
fs.writeFileSync('apps/api/src/routes.ts',s); console.log('ok');
