/**
 * TRIMESTRES IVA — FuturMovil
 * Backend API (Apps Script) para https://puntofibra.github.io/trimestre/
 * Hoja: trimestre  ·  Pestañas: clave, Tareas, Archivos
 * Contraseñas: pestaña "Ajustes" (Mi contraseña / Contraseña del gestor). Si "Mi contraseña"
 * está vacía, valen como mías las claves de la columna A de la pestaña "clave" (modo antiguo).
 * Registro de entradas y cambios: pestaña "Accesos".
 * Subpaneles (clientes con licencia mensual): pestaña "Subpaneles". Sus tareas, documentos y
 * registro van en las mismas pestañas con la columna "panel"; sus archivos, en Drive dentro de
 * la carpeta "Subpaneles". La licencia vive en el programa de Licencias (vínculo firmado HMAC).
 * Implementar como App web → Ejecutar como: Yo · Acceso: Cualquier usuario.
 */

const SHEET_ID = '1lQwinJ1teQQx1Hf3VveZiaagdeJ40w-q9TiP1nXdViE';
const H_TAREAS = ['id', 'trimestre', 'titulo', 'notas', 'icono', 'hecho', 'fechaHecho', 'orden', 'creado', 'gestor', 'fechaGestor', 'panel'];
const H_ARCH = ['id', 'tareaId', 'trimestre', 'nombre', 'fileId', 'url', 'mime', 'size', 'fecha', 'panel'];
const H_ACC = ['fecha', 'quien', 'accion', 'detalle', 'dispositivo', 'panel'];
const H_PAN = ['id', 'nombre', 'email', 'telefono', 'clave', 'emailGestor', 'claveGestor', 'licencia', 'tipo', 'precio', 'descuento', 'estado', 'creado', 'vence', 'licEst', 'clase', 'padre', 'creditos', 'codCred', 'faltaDesde', 'aviso'];
const H_CRED = ['fecha', 'panel', 'creditos', 'motivo', 'pago', 'saldo'];
const MYPOS_TAG = 'futurmovil';
const DIA = 86400000, CARENCIA_DIAS = 3, BORRAR_DIAS = 90;
const H_SES = ['hash', 'rol', 'panel', 'expira', 'creado'];
const APP_URL = 'https://puntofibra.github.io/trimestre/';
const AJ_GESTOR_MAIL = 'Correo del gestor', AJ_MAIL = 'Mi correo';
const PRUEBA_DIAS = 15;
let _P = '';      // subpanel de la petición ('' = tu panel principal)
let _COMO = false; // tú, viendo un subpanel desde tus Ajustes
let _GES = '';     // un gestor, viendo el panel de uno de sus clientes
const AJ_ADMIN = 'Mi contraseña', AJ_GESTOR = 'Contraseña del gestor';

/* ---------- Entrada ---------- */
function doGet(e) {
  return out_({ ok: true, app: 'trimestre', hora: new Date().toISOString() });
}

function doPost(e) {
  let req = {};
  try { req = JSON.parse(e.postData.contents || '{}'); } catch (err) { return out_({ ok: false, error: 'JSON inválido' }); }
  try {
    // Entrar, recuperar la contraseña y la llave NFC no necesitan sesión
    if (PUBLICAS[req.accion]) {
      const lk = LockService.getScriptLock(); lk.waitLock(20000);
      try { return out_(Object.assign({ ok: true }, PUBLICAS[req.accion](req))); } finally { lk.releaseLock(); }
    }
    const q = sesionDe_(req.token);
    if (!q) return out_({ ok: false, error: 'SESION', msg: 'Tu sesión ha caducado. Vuelve a entrar' });
    let rol = q.rol; _P = q.panel || ''; _COMO = false; _GES = '';
    // Tú puedes entrar en cualquier subpanel desde Ajustes, para verlo como lo ve el cliente
    if (rol === 'admin' && !_P && req.como) {
      if (!panel_(req.como)) return out_({ ok: false, error: 'Ese subpanel ya no existe' });
      _P = String(req.como); _COMO = true;
    } else if (rol === 'admin' && _P && req.como) {
      // Un gestor solo puede entrar en los paneles de sus propios clientes
      const g = panel_(_P), c = panel_(req.como);
      if (!esGestor_(g) || !c || String(c.padre) !== String(g.id)) return out_({ ok: false, error: 'Ese cliente no es tuyo' });
      _GES = _P; _P = String(req.como); _COMO = true;
    }
    req._rol = rol;
    const fn = ACCIONES[req.accion];
    if (!fn) return out_({ ok: false, error: 'Acción desconocida: ' + req.accion });
    // El gestor solo puede ver, descargar, subir documentos y marcar "Descargado por el gestor"
    if (rol === 'gestor' && GESTOR_PUEDE.indexOf(req.accion) < 0) return out_({ ok: false, error: 'Con el acceso de gestor no se puede hacer esto' });
    // Los subpaneles no abren carpetas de Drive ni gestionan otros paneles
    if (_P && SOLO_PRINCIPAL.indexOf(req.accion) >= 0) return out_({ ok: false, error: 'No disponible en este panel' });
    if (_P && !_COMO) {
      const p = panel_(_P);
      if (!p) return out_({ ok: false, error: 'SESION', msg: 'Este panel ya no existe' });
      if (p.estado === 'suspendido') return out_({ ok: false, error: 'SUSP' });
      if (p.padre) { const g = panel_(p.padre); if (!g || gesBloqueado_(g)) return out_({ ok: false, error: 'GESTOR', gestor: g ? g.nombre : '', mail: g ? String(g.email || '') : '', tel: g ? String(g.telefono || '') : '' }); }
      // Acciones del gestor: solo en un panel de gestor
      if (ACC_GESTOR.indexOf(req.accion) >= 0 && !esGestor_(p)) return out_({ ok: false, error: 'No disponible en este panel' });
    }
    if (ACC_GESTOR.indexOf(req.accion) >= 0 && !esGestor_(panel_(_P))) return out_({ ok: false, error: 'No disponible en este panel' });
    if (_P && !_COMO) {
      const p = panel_(_P);
      if (req.accion !== 'licEstado') { const lic = licExige_(p); if (lic) return out_(lic); }
    }
    const lectura = ['datos', 'ajustesVer', 'panLista', 'yo', 'totpEstado', 'llaves', 'gesLista', 'gesComprar'].indexOf(req.accion) >= 0;
    if (lectura) return out_(fn(req));
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try { return out_(fn(req)); } finally { lock.releaseLock(); }
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message || err) });
  }
}

const GESTOR_PUEDE = ['yo', 'salir', 'datos', 'subir', 'gestor', 'descargar', 'licEstado'];
const SOLO_PRINCIPAL = ['carpeta', 'panLista', 'panCrear', 'panEditar', 'panEstado', 'panBorra', 'panCreditos', 'panLicPide', 'panLicPon', 'licVincula', 'totpEstado', 'totpEmpezar', 'totpConfirmar', 'totpQuitar', 'llaves', 'llaveBorrar', 'llaveAnadir'];
const ACC_GESTOR = ['gesLista', 'gesCrear', 'gesEditar', 'gesBorra', 'gesComprar'];
const PUBLICAS = { credPago: credPago_, login: login_, olvido: olvido_, reset: reset_, llaveNfc: llaveNfc_, llavePar: llavePar_, llaveParLeer: llaveParLeer_, llaveEstado: llaveEstado_ };

const ACCIONES = {
  descargar: descargar_,
  yo: (r) => {
    if (r.registrar && !_COMO) log_(r, 'Entrada', '');
    const p = _P ? panel_(_P) : null;
    return Object.assign({ ok: true, rol: r._rol, panel: _P, como: _COMO, nombre: p ? p.nombre : '' }, panInfo_(p));
  },
  salir: (r) => { borraSesion_(r.token); return { ok: true }; },
  totpEstado: () => ({ ok: true, activo: !!PropertiesService.getScriptProperties().getProperty('TOTP') }),
  totpEmpezar: totpEmpezar_,
  totpConfirmar: totpConfirmar_,
  totpQuitar: (r) => { PropertiesService.getScriptProperties().deleteProperty('TOTP'); log_(r, 'Ajustes', 'Desactivó Google Authenticator'); return { ok: true }; },
  llaves: () => ({ ok: true, llaves: llavesLee_().map(k => '••••' + k.slice(-6)) }),
  llaveBorrar: llaveBorrar_,
  llaveAnadir: llaveAnadir_,
  licEstado: licEstado_,
  panLista: panLista_,
  panCrear: panCrear_,
  panEditar: panEditar_,
  panEstado: panEstado_,
  panBorra: panBorra_,
  panCreditos: panCreditos_,
  gesLista: gesLista_,
  gesCrear: gesCrear_,
  gesEditar: gesEditar_,
  gesBorra: gesBorra_,
  gesComprar: gesComprar_,
  panLicPide: panLicPide_,
  panLicPon: panLicPon_,
  licVincula: licVincula_,
  ajustesVer: ajustesVer_,
  ajustesGuardar: ajustesGuardar_,
  datos: datos_,
  add: add_,
  edit: edit_,
  del: del_,
  toggle: toggle_,
  gestor: gestor_,
  reorder: reorder_,
  copiar: copiar_,
  subir: subir_,
  borrarArchivo: borrarArchivo_,
  carpeta: (r) => ({ ok: true, url: (r.sub === 'justificantes' ? carpetaJust_(r.tri) : r.sub === 'nominas' ? carpetaSub_(r.tri, 'Nóminas') : r.sub === 'empresa' ? carpetaEmp_() : carpetaTri_(r.tri, true)).getUrl() })
};

/* ---------- Claves y ajustes ---------- */
/* ---------------- cuentas: correo + contraseña ----------------
   Tú: futurmovil.com@gmail.com con «Mi contraseña» (libre), o solo el código de Google
   Authenticator, o tu llave NFC. Tu gestor y los clientes de cada subpanel (y sus gestores):
   correo + contraseña alfanumérica de 8 o más, que pueden recuperar por correo. */
function mail_(s) { s = String(s || '').trim().toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) throw new Error('El correo no es válido'); return s; }
function cuentas_() {
  const aj = ajustes_(), r = [];
  if (aj.mail) r.push({ email: aj.mail.toLowerCase(), clave: aj.admin, rol: 'admin', panel: '', antiguas: aj.admin ? [] : clavesAntiguas_() });
  if (aj.gestorMail) r.push({ email: aj.gestorMail.toLowerCase(), clave: aj.gestor, rol: 'gestor', panel: '' });
  paneles_().forEach(p => {
    if (p.email) r.push({ email: String(p.email).toLowerCase(), clave: String(p.clave || ''), rol: 'admin', panel: String(p.id) });
    if (p.emailGestor) r.push({ email: String(p.emailGestor).toLowerCase(), clave: String(p.claveGestor || ''), rol: 'gestor', panel: String(p.id) });
  });
  return r;
}
function cuenta_(mail) { mail = String(mail || '').toLowerCase(); return cuentas_().find(c => c.email === mail) || null; }
/** ¿Ese correo ya lo usa otra cuenta? (rol + panel identifican la cuenta que se está editando) */
function mailUsado_(mail, rol, panel) { mail = String(mail || '').toLowerCase(); return cuentas_().some(c => c.email === mail && !(c.rol === rol && c.panel === String(panel))); }
/** Contraseñas de gestores y subpaneles: alfanuméricas, mínimo 8, con letras y números. */
function claveSegura_(c, que) {
  if (!/^[A-Za-z0-9]{8,}$/.test(c) || !/[A-Za-z]/.test(c) || !/[0-9]/.test(c)) throw new Error(que + ' debe tener al menos 8 caracteres, solo letras y números, y llevar alguna letra y algún número');
}
function sha_(t) { return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(t), Utilities.Charset.UTF_8).map(b => ('0' + (b & 255).toString(16)).slice(-2)).join(''); }
function freno_(clave, max) {
  const c = CacheService.getScriptCache(), k = 'fr_' + sha_(clave).slice(0, 24), n = Number(c.get(k) || 0);
  if (n >= max) throw new Error('Demasiados intentos. Espera 15 minutos y vuelve a probar');
  c.put(k, String(n + 1), 900);
  return () => c.remove(k);
}

/* ---------------- sesiones ---------------- */
function nuevaSesion_(rol, panel) {
  const tok = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  const dias = rol === 'gestor' ? 1 : 30;
  hoja_('Sesiones', H_SES).appendRow([sha_(tok), rol, String(panel || ''), Date.now() + dias * 864e5, new Date()]);
  if (Math.random() < .1) limpiaSesiones_();
  return tok;
}
function sesionDe_(tok) {
  if (!tok) return null;
  const h = sha_(tok), c = CacheService.getScriptCache(), v = c.get('s_' + h);
  if (v) return JSON.parse(v);
  const f = filas_('Sesiones', H_SES).find(x => x.hash === h);
  if (!f || Number(f.expira) < Date.now()) return null;
  const o = { rol: f.rol, panel: String(f.panel || '') };
  c.put('s_' + h, JSON.stringify(o), 1800);
  return o;
}
function borraSesion_(tok) {
  if (!tok) return; const h = sha_(tok);
  borraSesiones_(x => x.hash === h);
}
/** Cierra las sesiones de una cuenta (al cambiar su contraseña), menos la de quien la cambia. */
function borraSesionesDe_(rol, panel, salvoTok) {
  const salvo = salvoTok ? sha_(salvoTok) : '';
  borraSesiones_(x => x.rol === rol && String(x.panel || '') === String(panel || '') && x.hash !== salvo);
}
function borraSesiones_(fn) {
  const sh = hoja_('Sesiones', H_SES), d = sh.getDataRange().getValues(), c = CacheService.getScriptCache();
  for (let i = d.length - 1; i >= 1; i--) {
    const x = { hash: d[i][0], rol: d[i][1], panel: d[i][2] };
    if (fn(x)) { sh.deleteRow(i + 1); c.remove('s_' + x.hash); }
  }
}
function limpiaSesiones_() {
  const sh = hoja_('Sesiones', H_SES), d = sh.getDataRange().getValues();
  for (let i = d.length - 1; i >= 1; i--) if (Number(d[i][3]) < Date.now()) sh.deleteRow(i + 1);
}
function respuestaEntrar_(rol, panel) {
  const p = panel ? panel_(panel) : null;
  return Object.assign({ token: nuevaSesion_(rol, panel), rol: rol, panel: String(panel || ''), nombre: p ? p.nombre : '' }, panInfo_(p));
}

/* ---------------- entrar ---------------- */
function login_(r) {
  const pw = String(r.password || '').trim(), em = String(r.email || '').trim().toLowerCase();
  // tú: correo vacío + código de 6 cifras de Google Authenticator
  if (!em && /^\d{6}$/.test(pw)) {
    const libre = freno_('totp', 6), sec = PropertiesService.getScriptProperties().getProperty('TOTP');
    if (!sec || !totpOk_(sec, pw)) throw new Error(sec ? 'Código incorrecto' : 'Escribe tu correo y tu contraseña');
    libre();
    return respuestaEntrar_('admin', '');
  }
  // mientras no hayas puesto «Mi correo» en Ajustes, entras sin correo con tu contraseña de siempre
  if (!em) {
    const aj = ajustes_(), libre = freno_('lg_admin', 8);
    if (aj.mail) throw new Error('Escribe tu correo');
    if (!((aj.admin && pw === aj.admin) || (!aj.admin && clavesAntiguas_().indexOf(pw) >= 0))) throw new Error('Correo o contraseña incorrectos');
    libre();
    return respuestaEntrar_('admin', '');
  }
  const mail = mail_(em), libre = freno_('lg_' + mail, 8), c = cuenta_(mail);
  const okClave = c && ((c.clave && pw === c.clave) || (c.antiguas && c.antiguas.indexOf(pw) >= 0));
  if (!okClave) throw new Error(c && !c.clave && !(c.antiguas || []).length ? 'Esta cuenta aún no tiene contraseña: pulsa «¿Olvidaste tu contraseña?» para crearla' : 'Correo o contraseña incorrectos');
  if (c.panel) { const p = panel_(c.panel); if (!p) throw new Error('Correo o contraseña incorrectos'); if (p.estado === 'suspendido') throw new Error('Este panel está suspendido. Ponte en contacto con soporte'); }
  libre();
  return respuestaEntrar_(c.rol, c.panel);
}
function olvido_(r) {
  const mail = mail_(r.email); freno_('fg_' + mail, 5);
  const c = cuenta_(mail);
  if (c) {
    const cod = ('000000' + Math.floor(Math.random() * 1e6)).slice(-6);
    CacheService.getScriptCache().put('rc_' + sha_(mail).slice(0, 24), cod, 900);
    correo_(mail, 'Tu código: ' + cod, 'Tu código para crear una contraseña nueva es:<div style="font-size:34px;font-weight:800;letter-spacing:8px;margin:18px 0">' + cod + '</div>Caduca en 15 minutos. Si no lo has pedido tú, ignora este correo.');
  }
  return {};   // misma respuesta exista o no la cuenta
}
function reset_(r) {
  const mail = mail_(r.email), libre = freno_('rs_' + mail, 6), cc = CacheService.getScriptCache(), k = 'rc_' + sha_(mail).slice(0, 24);
  const cod = cc.get(k);
  if (!cod || cod !== String(r.code || '').trim()) throw new Error('El código no es correcto o ha caducado');
  const c = cuenta_(mail); if (!c) throw new Error('Cuenta no encontrada');
  const pw = String(r.password || '').trim();
  if (c.rol === 'admin' && !c.panel) { if (!pw) throw new Error('Escribe la contraseña nueva'); setAjuste_(AJ_ADMIN, pw); }
  else {
    claveSegura_(pw, 'La contraseña');
    if (!c.panel) setAjuste_(AJ_GESTOR, pw);
    else { const p = panel_(c.panel); if (c.rol === 'admin') p.clave = pw; else p.claveGestor = pw; guardaPanel_(p); }
  }
  cc.remove(k); libre();
  borraSesionesDe_(c.rol, c.panel, '');
  _P = c.panel; log_({ _rol: c.rol }, 'Contraseña', 'Creó una contraseña nueva con el código del correo'); _P = '';
  return respuestaEntrar_(c.rol, c.panel);
}

/* ---------------- correo ---------------- */
function correo_(para, asunto, html) {
  try {
    const cuerpo = '<div style="font-family:system-ui,Segoe UI,Roboto,sans-serif;background:#070712;padding:28px 14px"><div style="max-width:480px;margin:0 auto;background:#15152b;border:1px solid #2a2a4a;border-radius:20px;padding:28px;color:#eef0ff">'
      + '<div style="font-weight:800;font-size:18px;margin-bottom:16px;color:#a78bfa">Trimestres IVA</div>'
      + '<div style="font-size:15px;line-height:1.6">' + html + '</div>'
      + '<a href="' + APP_URL + '" style="display:inline-block;margin-top:22px;padding:13px 22px;border-radius:12px;background:linear-gradient(90deg,#7c5cff,#22d3ee);color:#fff;font-weight:800;text-decoration:none">Abrir la app</a></div></div>';
    MailApp.sendEmail({ to: para, subject: asunto, htmlBody: cuerpo, name: 'Trimestres IVA' });
  } catch (e) {}
}

/* ---------------- Google Authenticator (solo tú) ---------------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32dec_(s) { let bits = '', out = []; s.replace(/=+$/, '').split('').forEach(ch => { bits += ('00000' + B32.indexOf(ch).toString(2)).slice(-5); }); for (let i = 0; i + 8 <= bits.length; i += 8) { let b = parseInt(bits.substr(i, 8), 2); out.push(b > 127 ? b - 256 : b); } return out; }
function totpEn_(sec, paso) {
  const msg = []; let n = paso; for (let i = 7; i >= 0; i--) { msg[i] = n & 255; if (msg[i] > 127) msg[i] -= 256; n = Math.floor(n / 256); }
  const h = Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_1, msg, b32dec_(sec)).map(b => b & 255);
  const o = h[19] & 15, bin = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return ('000000' + (bin % 1e6)).slice(-6);
}
function totpOk_(sec, cod) { const p = Math.floor(Date.now() / 30000); for (let i = -1; i <= 1; i++) if (totpEn_(sec, p + i) === String(cod)) return true; return false; }
function totpEmpezar_() {
  let s = ''; for (let i = 0; i < 32; i++) s += B32.charAt(Math.floor(Math.random() * 32));
  CacheService.getScriptCache().put('totp_new', s, 900);
  const et = encodeURIComponent('Trimestres IVA');
  return { ok: true, secret: s, uri: 'otpauth://totp/' + et + ':admin?secret=' + s + '&issuer=' + et };
}
function totpConfirmar_(r) {
  const s = CacheService.getScriptCache().get('totp_new');
  if (!s) throw new Error('Ha caducado. Vuelve a empezar');
  if (!totpOk_(s, String(r.code || '').trim())) throw new Error('El código no coincide. Revisa la hora del móvil y prueba otra vez');
  PropertiesService.getScriptProperties().setProperty('TOTP', s);
  log_(r, 'Ajustes', 'Activó Google Authenticator');
  return { ok: true };
}

/* ---------------- llave NFC (solo tú; la primera que se pasa queda guardada) ---------------- */
function llaveN_(s) { s = String(s || '').replace(/[^0-9a-f]/gi, '').toUpperCase(); if (s.length < 8 || s.length > 20) throw new Error('Llave no válida'); return s; }
function llavesLee_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('LLAVES') || '[]'); } catch (e) { return []; } }
function llaveComprueba_(sn) {
  const libre = freno_('nfc', 10), k = llaveN_(sn), ls = llavesLee_();
  let nueva = false;
  if (!ls.length) { PropertiesService.getScriptProperties().setProperty('LLAVES', JSON.stringify([k])); nueva = true; }
  else if (ls.indexOf(k) < 0) throw new Error('Esta llave no está autorizada');
  libre();
  return nueva;
}
function llaveNfc_(r) { const nueva = llaveComprueba_(r.llave); return Object.assign(respuestaEntrar_('admin', ''), { nueva: nueva }); }
function llavePar_() {
  freno_('par', 40);
  const cod = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 24);
  CacheService.getScriptCache().put('par_' + cod, JSON.stringify({ estado: 'espera' }), 300);
  return { codigo: cod };
}
function llaveParLeer_(r) {
  const c = CacheService.getScriptCache(), k = 'par_' + String(r.codigo || '');
  if (!/^par_[0-9a-f]{24}$/.test(k) || !c.get(k)) throw new Error('El código ha caducado. Genera otro en el otro dispositivo');
  try { const nueva = llaveComprueba_(r.llave); c.put(k, JSON.stringify({ estado: 'ok', nueva: nueva }), 120); return { nueva: nueva }; }
  catch (e) { c.put(k, JSON.stringify({ estado: 'denegado', motivo: e.message }), 120); throw e; }
}
function llaveEstado_(r) {
  const c = CacheService.getScriptCache(), k = 'par_' + String(r.codigo || '');
  if (!/^par_[0-9a-f]{24}$/.test(k)) throw new Error('Código no válido');
  const v = c.get(k); if (!v) return { estado: 'caducado' };
  const o = JSON.parse(v);
  if (o.estado === 'ok') { c.remove(k); return Object.assign({ estado: 'ok', nueva: o.nueva }, respuestaEntrar_('admin', '')); }
  return o;
}
function llaveBorrar_(r) {
  const ls = llavesLee_(), i = Number(r.i);
  if (!(i >= 0 && i < ls.length)) throw new Error('Llave no encontrada');
  ls.splice(i, 1); PropertiesService.getScriptProperties().setProperty('LLAVES', JSON.stringify(ls));
  log_(r, 'Ajustes', 'Borró una llave NFC'); return { ok: true };
}
function llaveAnadir_(r) {
  const k = llaveN_(r.llave), ls = llavesLee_();
  if (ls.indexOf(k) >= 0) throw new Error('Esa llave ya estaba guardada');
  ls.push(k); PropertiesService.getScriptProperties().setProperty('LLAVES', JSON.stringify(ls));
  log_(r, 'Ajustes', 'Añadió una llave NFC'); return { ok: true };
}

function clavesAntiguas_() {
  const sh = ss_().getSheetByName('clave');
  if (!sh || sh.getLastRow() < 1) return [];
  return sh.getRange(1, 1, sh.getLastRow(), 1).getDisplayValues().map(r => String(r[0]).trim()).filter(String);
}

function hojaAjustes_() {
  const ss = ss_();
  let sh = ss.getSheetByName('Ajustes');
  if (!sh) {
    sh = ss.insertSheet('Ajustes');
    sh.getRange(1, 1, 5, 2).setValues([['Ajuste', 'Valor'], [AJ_MAIL, ''], [AJ_ADMIN, ''], [AJ_GESTOR_MAIL, ''], [AJ_GESTOR, '']]);
    sh.getRange(1, 1, 1, 2).setFontWeight('bold').setBackground('#1e1b4b').setFontColor('#ffffff');
    sh.getRange('B:B').setNumberFormat('@');
    sh.setColumnWidth(1, 200); sh.setColumnWidth(2, 260);
    sh.setFrozenRows(1);
  }
  return sh;
}

function ajustes_() {
  const sh = hojaAjustes_();
  const vals = sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), 2).getDisplayValues();
  const get = k => { const f = vals.find(r => String(r[0]).trim() === k); return f ? String(f[1]).trim() : ''; };
  return { admin: get(AJ_ADMIN), gestor: get(AJ_GESTOR), gestorMail: get(AJ_GESTOR_MAIL), mail: get(AJ_MAIL) };
}

function setAjuste_(k, v) {
  const sh = hojaAjustes_();
  const vals = sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), 1).getDisplayValues();
  const i = vals.findIndex(r => String(r[0]).trim() === k);
  if (i >= 0) sh.getRange(i + 1, 2).setValue(v);
  else sh.appendRow([k, v]);
}

function ajustesVer_(r) {
  const sh = hoja_('Accesos', H_ACC);
  const n = sh.getLastRow() - 1;
  const filas = n > 0 ? sh.getRange(2, 1, n, H_ACC.length).getValues() : [];
  const registro = filas.filter(f => String(f[5] || '') === _P).slice(-300).reverse()
    .map(f => ({ fecha: f[0] instanceof Date ? f[0].toISOString() : String(f[0]), quien: f[1], accion: f[2], detalle: f[3], dispositivo: f[4] }));
  if (_P) {
    const p = panel_(_P);
    return Object.assign({ ok: true, panel: _P, nombre: p.nombre, email: p.email || '', admin: String(p.clave || ''), gestorMail: p.emailGestor || '', gestor: String(p.claveGestor || ''), registro: registro, licencia: licInfo_(p) }, panInfo_(p));
  }
  const aj = ajustes_();
  return { ok: true, email: aj.mail, admin: aj.admin || (clavesAntiguas_()[0] || ''), gestorMail: aj.gestorMail, gestor: aj.gestor, registro: registro };
}

function ajustesGuardar_(r) {
  const pq = _P ? panel_(_P) : null, unaSola = !!(pq && (esGestor_(pq) || pq.padre));
  if (unaSola) { r.gestor = ''; r.gestorMail = ''; }
  const admin = String(r.admin || '').trim(), gestor = String(r.gestor || '').trim();
  const gMail = String(r.gestorMail || '').trim() ? mail_(r.gestorMail) : '';
  if (gestor && gestor === admin) throw new Error('Las dos contraseñas tienen que ser distintas');
  if (gMail && !gestor) throw new Error('Pon también la contraseña del gestor');
  if (gestor && !gMail) throw new Error('Pon también el correo del gestor');
  if (gestor) claveSegura_(gestor, 'La contraseña del gestor');
  if (gMail && mailUsado_(gMail, 'gestor', _P)) throw new Error('Ese correo ya lo usa otra cuenta');
  if (_P) {
    const p = panel_(_P);
    const mail = mail_(r.email);
    if (mailUsado_(mail, 'admin', _P)) throw new Error('Ese correo ya lo usa otra cuenta');
    if (gMail && gMail === mail) throw new Error('El gestor tiene que tener un correo distinto al tuyo');
    claveSegura_(admin, 'Tu contraseña');
    if (mail !== String(p.email || '').toLowerCase()) { p.email = mail; log_(r, 'Ajustes', 'Cambió su correo'); }
    if (admin !== String(p.clave)) { p.clave = admin; log_(r, 'Ajustes', 'Cambió su contraseña'); if (!_COMO) borraSesionesDe_('admin', _P, r.token); }
    if (gMail !== String(p.emailGestor || '').toLowerCase() || gestor !== String(p.claveGestor || '')) {
      p.emailGestor = gMail; p.claveGestor = gestor;
      log_(r, 'Ajustes', gestor ? 'Cambió el acceso del gestor' : 'Quitó el acceso del gestor'); borraSesionesDe_('gestor', _P, '');
    }
    guardaPanel_(p);
    return { ok: true };
  }
  if (!admin) throw new Error('Escribe tu contraseña');
  const miMail = mail_(r.email);
  if (gMail && gMail === miMail) throw new Error('El gestor tiene que tener un correo distinto al tuyo');
  if (mailUsado_(miMail, 'admin', '')) throw new Error('Ese correo ya lo usa otra cuenta');
  const aj = ajustes_();
  if (miMail !== aj.mail.toLowerCase()) { setAjuste_(AJ_MAIL, miMail); log_(r, 'Ajustes', 'Cambió su correo'); }
  if (admin !== (aj.admin || clavesAntiguas_()[0] || '')) { setAjuste_(AJ_ADMIN, admin); log_(r, 'Ajustes', 'Cambió su contraseña'); borraSesionesDe_('admin', '', r.token); }
  else if (!aj.admin) setAjuste_(AJ_ADMIN, admin);
  if (gestor !== aj.gestor || gMail !== aj.gestorMail.toLowerCase()) {
    setAjuste_(AJ_GESTOR_MAIL, gMail); setAjuste_(AJ_GESTOR, gestor);
    log_(r, 'Ajustes', gestor ? 'Cambió el acceso del gestor' : 'Quitó el acceso del gestor'); borraSesionesDe_('gestor', '', '');
  }
  return { ok: true };
}

/** Apunta en la pestaña "Accesos" quién hizo qué. */
function log_(r, accion, detalle) {
  try {
    hoja_('Accesos', H_ACC).appendRow([new Date(), _COMO ? (_GES ? 'Tu gestor' : 'Soporte FuturMovil') : r._rol === 'gestor' ? 'Gestor' : 'Yo', accion, String(detalle || '').slice(0, 300), String(r.disp || '').slice(0, 80), _P]);
  } catch (e) {}
}

const NOMBRE_ESP_ = { __just: 'Justificantes', __nom1: 'Nóminas', __nom2: 'Nóminas', __nom3: 'Nóminas', __emp: 'Documentación de la empresa' };

/* ---------- Lectura ---------- */
function datos_(r) {
  const tri = r.tri;
  const tareas = mias_('Tareas', H_TAREAS);
  const archivos = mias_('Archivos', H_ARCH);
  const resumen = {};
  tareas.forEach(t => {
    const k = t.trimestre;
    resumen[k] = resumen[k] || { total: 0, hechas: 0 };
    resumen[k].total++;
    if (t.hecho) resumen[k].hechas++;
  });
  const carpeta = tri && !_P ? carpetaTri_(tri, false) : null;
  return {
    ok: true,
    tri: tri,
    tareas: tareas.filter(t => t.trimestre === tri).sort((a, b) => a.orden - b.orden),
    archivos: archivos.filter(a => a.trimestre === tri || a.trimestre === 'GENERAL'),
    resumen: resumen,
    carpeta: carpeta ? carpeta.getUrl() : ''
  };
}

/* ---------- Tareas ---------- */
function add_(r) {
  const sh = hoja_('Tareas', H_TAREAS);
  const titulo = String(r.titulo || '').trim();
  if (!titulo) throw new Error('Falta el título');
  const max = mias_('Tareas', H_TAREAS).filter(t => t.trimestre === r.tri).reduce((m, t) => Math.max(m, t.orden), 0);
  const t = { id: uid_(), trimestre: r.tri, titulo: titulo, notas: String(r.notas || ''), icono: r.icono || '📄', hecho: false, fechaHecho: '', orden: max + 1, creado: new Date(), gestor: false, fechaGestor: '', panel: _P };
  sh.appendRow(H_TAREAS.map(h => t[h]));
  return { ok: true, tarea: limpia_(t) };
}

function edit_(r) {
  return actualiza_(r.id, t => {
    if (r.titulo !== undefined) t.titulo = String(r.titulo).trim() || t.titulo;
    if (r.notas !== undefined) t.notas = String(r.notas);
    if (r.icono !== undefined) t.icono = r.icono;
  });
}

function toggle_(r) {
  return actualiza_(r.id, t => {
    t.hecho = !!r.hecho;
    t.fechaHecho = r.hecho ? new Date() : '';
    if (!t.hecho) { t.gestor = false; t.fechaGestor = ''; }
  });
}

/** El gestor marca que ya se ha descargado la documentación de la tarea. */
function gestor_(r) {
  return actualiza_(r.id, t => {
    t.gestor = !!r.gestor;
    t.fechaGestor = r.gestor ? new Date() : '';
    log_(r, r.gestor ? 'Marcó descargado' : 'Desmarcó descargado', t.titulo + ' · ' + String(t.trimestre).replace('-', ' '));
  });
}

function reorder_(r) {
  const sh = hoja_('Tareas', H_TAREAS);
  const data = sh.getDataRange().getValues();
  const pos = {};
  (r.ids || []).forEach((id, i) => pos[String(id)] = i + 1);
  const col = H_TAREAS.indexOf('orden');
  for (let i = 1; i < data.length; i++) {
    if (pos[String(data[i][0])] && String(data[i][H_TAREAS.indexOf('panel')] || '') === _P) sh.getRange(i + 1, col + 1).setValue(pos[String(data[i][0])]);
  }
  return { ok: true };
}

function del_(r) {
  const sh = hoja_('Tareas', H_TAREAS);
  const data = sh.getDataRange().getValues();
  const pc = H_TAREAS.indexOf('panel');
  let hay = false;
  for (let i = data.length - 1; i >= 1; i--) {
    if (String(data[i][0]) === String(r.id) && String(data[i][pc] || '') === _P) { sh.deleteRow(i + 1); hay = true; break; }
  }
  if (!hay) throw new Error('Tarea no encontrada');
  // Archivos de la tarea: a la papelera de Drive (recuperables) y fuera de la lista
  const sa = hoja_('Archivos', H_ARCH);
  const da = sa.getDataRange().getValues();
  for (let i = da.length - 1; i >= 1; i--) {
    if (String(da[i][1]) === String(r.id)) {
      try { DriveApp.getFileById(da[i][4]).setTrashed(true); } catch (e) {}
      sa.deleteRow(i + 1);
    }
  }
  return { ok: true };
}

function copiar_(r) {
  const todas = mias_('Tareas', H_TAREAS);
  const yaHay = todas.filter(t => t.trimestre === r.to).map(t => t.titulo.toLowerCase());
  const origen = todas.filter(t => t.trimestre === r.from).sort((a, b) => a.orden - b.orden);
  const sh = hoja_('Tareas', H_TAREAS);
  let orden = todas.filter(t => t.trimestre === r.to).reduce((m, t) => Math.max(m, t.orden), 0);
  let n = 0;
  origen.forEach(o => {
    if (yaHay.indexOf(o.titulo.toLowerCase()) >= 0) return;
    orden++; n++;
    const t = { id: uid_(), trimestre: r.to, titulo: o.titulo, notas: o.notas, icono: o.icono, hecho: false, fechaHecho: '', orden: orden, creado: new Date(), gestor: false, fechaGestor: '', panel: _P };
    sh.appendRow(H_TAREAS.map(h => t[h]));
  });
  return { ok: true, copiadas: n };
}

function actualiza_(id, fn) {
  const sh = hoja_('Tareas', H_TAREAS);
  const data = sh.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(id) && String(data[i][H_TAREAS.indexOf('panel')] || '') === _P) {
      const t = {};
      H_TAREAS.forEach((h, j) => t[h] = data[i][j] === undefined ? '' : data[i][j]);
      fn(t);
      sh.getRange(i + 1, 1, 1, H_TAREAS.length).setValues([H_TAREAS.map(h => t[h])]);
      return { ok: true, tarea: limpia_(t) };
    }
  }
  throw new Error('Tarea no encontrada');
}

/* ---------- Archivos ---------- */
const JUST = '__just'; // justificantes presentados del trimestre (los que entrega el gestor)
const NOMS = ['__nom1', '__nom2', '__nom3']; // nóminas de cada mes del trimestre
const EMP = '__emp'; // documentación general de la empresa (no va por trimestre)
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

function subir_(r) {
  const res = subirReal_(r);
  const a = res.archivo;
  const donde = NOMBRE_ESP_[a.tareaId] || ((mias_('Tareas', H_TAREAS).find(t => t.id === a.tareaId) || {}).titulo || 'Tarea');
  log_(r, 'Subió documento', a.nombre + ' · ' + donde + (a.trimestre === 'GENERAL' ? '' : ' · ' + a.trimestre.replace('-', ' ')));
  return res;
}

function subirReal_(r) {
  if (String(r.tareaId) === EMP) return subirEmp_(r);
  if (String(r.tareaId) === JUST || NOMS.indexOf(String(r.tareaId)) >= 0) return subirJust_(r);
  const tarea = mias_('Tareas', H_TAREAS).find(t => t.id === String(r.tareaId));
  if (!tarea) throw new Error('Tarea no encontrada');
  const carpeta = carpetaTri_(tarea.trimestre, true);
  const bytes = Utilities.base64Decode(r.data);
  const nombre = (tarea.titulo + ' - ' + r.nombre).replace(/[\\/:*?"<>|]/g, '_');
  const blob = Utilities.newBlob(bytes, r.mime || 'application/octet-stream', nombre);
  const f = carpeta.createFile(blob);
  f.setDescription('Trimestre ' + tarea.trimestre + ' · ' + tarea.titulo);
  const a = { id: uid_(), tareaId: tarea.id, trimestre: tarea.trimestre, nombre: r.nombre, fileId: f.getId(), url: f.getUrl(), mime: r.mime || '', size: bytes.length, fecha: new Date(), panel: _P };
  hoja_('Archivos', H_ARCH).appendRow(H_ARCH.map(h => a[h]));
  return { ok: true, archivo: limpia_(a), carpeta: _P ? '' : carpeta.getUrl() };
}

function subirJust_(r) {
  const tri = String(r.tri || '');
  const id = String(r.tareaId);
  const n = NOMS.indexOf(id);
  let carpeta, desc;
  if (n >= 0) {
    const m = /^(\d{4})-T([1-4])$/.exec(tri);
    if (!m) throw new Error('Trimestre inválido');
    const mi = (+m[2] - 1) * 3 + n;
    const nomMes = String(mi + 1).padStart(2, '0') + ' ' + MESES[mi];
    carpeta = subcarpeta_(carpetaSub_(tri, 'Nóminas'), nomMes);
    desc = 'Nómina ' + MESES[mi] + ' ' + m[1];
  } else {
    carpeta = carpetaJust_(tri);
    desc = 'Justificante presentado · Trimestre ' + tri;
  }
  const bytes = Utilities.base64Decode(r.data);
  const nombre = String(r.nombre).replace(/[\\/:*?"<>|]/g, '_');
  const f = carpeta.createFile(Utilities.newBlob(bytes, r.mime || 'application/octet-stream', nombre));
  f.setDescription(desc);
  const a = { id: uid_(), tareaId: id, trimestre: tri, nombre: r.nombre, fileId: f.getId(), url: f.getUrl(), mime: r.mime || '', size: bytes.length, fecha: new Date(), panel: _P };
  hoja_('Archivos', H_ARCH).appendRow(H_ARCH.map(h => a[h]));
  return { ok: true, archivo: limpia_(a), carpeta: _P ? '' : carpetaTri_(tri, true).getUrl() };
}

function subirEmp_(r) {
  const carpeta = carpetaEmp_();
  const bytes = Utilities.base64Decode(r.data);
  const nombre = String(r.nombre).replace(/[\\/:*?"<>|]/g, '_');
  const f = carpeta.createFile(Utilities.newBlob(bytes, r.mime || 'application/octet-stream', nombre));
  f.setDescription('Documentación de la empresa');
  const a = { id: uid_(), tareaId: EMP, trimestre: 'GENERAL', nombre: r.nombre, fileId: f.getId(), url: f.getUrl(), mime: r.mime || '', size: bytes.length, fecha: new Date(), panel: _P };
  hoja_('Archivos', H_ARCH).appendRow(H_ARCH.map(h => a[h]));
  return { ok: true, archivo: limpia_(a), carpeta: r.tri && !_P ? carpetaTri_(r.tri, true).getUrl() : '' };
}

/** Carpeta "Documentación de la empresa" junto a las de los trimestres. */
function carpetaEmp_() {
  return subcarpeta_(base_(), 'Documentación de la empresa');
}

/** Subcarpeta "Justificantes" dentro de la carpeta del trimestre. */
function carpetaJust_(tri) { return carpetaSub_(tri, 'Justificantes'); }

/** Subcarpeta con nombre dentro de la carpeta del trimestre (la crea si no existe). */
function carpetaSub_(tri, nombre) { return subcarpeta_(carpetaTri_(tri, true), nombre); }
function subcarpeta_(padre, nombre) {
  const it = padre.getFoldersByName(nombre);
  return it.hasNext() ? it.next() : padre.createFolder(nombre);
}

/** Devuelve el archivo en base64 (el gestor no tiene acceso a tu Drive). */
function descargar_(r) {
  const fila = mias_('Archivos', H_ARCH).find(a => a.id === String(r.id));
  if (!fila) throw new Error('Documento no encontrado');
  const blob = DriveApp.getFileById(fila.fileId).getBlob();
  if (r._rol === 'gestor') log_(r, 'Descargó documento', fila.nombre + (NOMBRE_ESP_[fila.tareaId] ? ' · ' + NOMBRE_ESP_[fila.tareaId] : '') + (fila.trimestre === 'GENERAL' ? '' : ' · ' + String(fila.trimestre).replace('-', ' ')));
  return { ok: true, nombre: fila.nombre, mime: blob.getContentType() || fila.mime || 'application/octet-stream', data: Utilities.base64Encode(blob.getBytes()) };
}

function borrarArchivo_(r) {
  const sh = hoja_('Archivos', H_ARCH);
  const data = sh.getDataRange().getValues();
  for (let i = data.length - 1; i >= 1; i--) {
    if (String(data[i][0]) === String(r.id) && String(data[i][H_ARCH.indexOf('panel')] || '') === _P) {
      try { DriveApp.getFileById(data[i][4]).setTrashed(true); } catch (e) {}
      sh.deleteRow(i + 1);
      log_(r, 'Quitó documento', String(data[i][3]) + (NOMBRE_ESP_[String(data[i][1])] ? ' · ' + NOMBRE_ESP_[String(data[i][1])] : '') + (String(data[i][2]) === 'GENERAL' ? '' : ' · ' + String(data[i][2]).replace('-', ' ')));
      return { ok: true };
    }
  }
  throw new Error('Archivo no encontrado');
}

/** Carpeta "2026 T3" dentro de la carpeta donde está el Sheet. */
function carpetaTri_(tri, crear) {
  const m = /^(\d{4})-T([1-4])$/.exec(String(tri || ''));
  if (!m) throw new Error('Trimestre inválido');
  const nombre = m[1] + ' T' + m[2];
  const padre = base_();
  const it = padre.getFoldersByName(nombre);
  if (it.hasNext()) return it.next();
  return crear ? padre.createFolder(nombre) : null;
}

/** Carpeta raíz de los archivos del panel: la del Sheet para ti; Subpaneles/<nombre> para cada cliente. */
function base_() {
  const raiz = DriveApp.getFileById(SHEET_ID).getParents().next();
  if (!_P) return raiz;
  const p = panel_(_P);
  return subcarpeta_(subcarpeta_(raiz, 'Subpaneles'), (p ? p.nombre : _P).replace(/[\\/:*?"<>|]/g, '_') + ' (' + _P + ')');
}

/* =====================================================================
   SUBPANELES · clientes con licencia mensual
   Los creas tú desde Ajustes. La licencia vive en el programa de Licencias:
   este script no sale a internet; el navegador hace de mensajero y todo va
   firmado (HMAC) con la clave LIC_KEY, que se vincula una sola vez.
   ===================================================================== */
function paneles_() { return filas_('Subpaneles', H_PAN); }
function panel_(id) { return paneles_().find(p => String(p.id) === String(id)) || null; }
function guardaPanel_(p) {
  const sh = hoja_('Subpaneles', H_PAN), data = sh.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) if (String(data[i][0]) === String(p.id)) { sh.getRange(i + 1, 1, 1, H_PAN.length).setValues([H_PAN.map(h => p[h] === undefined ? '' : p[h])]); return; }
  sh.appendRow(H_PAN.map(h => p[h] === undefined ? '' : p[h]));
}
function panPub_(p) {
  const v = p.licencia ? CacheService.getScriptCache().get('lic_' + p.licencia) : null, o = v ? JSON.parse(v) : {};
  const tareas = filas_('Tareas', H_TAREAS).filter(t => String(t.panel || '') === String(p.id)).length;
  const docs = filas_('Archivos', H_ARCH).filter(a => String(a.panel || '') === String(p.id)).length;
  return { id: String(p.id), nombre: p.nombre, email: p.email || '', telefono: String(p.telefono || ''), clave: String(p.clave || ''), gestor: p.emailGestor || '',
           licencia: String(p.licencia || ''), tipo: p.tipo || '', precio: String(p.precio || ''), descuento: String(p.descuento || ''), estado: p.estado || 'activo',
           creado: p.creado instanceof Date ? p.creado.toISOString() : String(p.creado || ''), licEstado: o.estado || p.licEst || '', vence: o.vence || p.vence || '', tareas: tareas, docs: docs,
           clase: p.clase || '', padre: String(p.padre || ''), creditos: Number(p.creditos || 0), codCred: String(p.codCred || ''), faltaDesde: fIso_(p.faltaDesde),
           clientes: esGestor_(p) ? clientesDe_(p.id).length : 0 };
}
function panLista_() { return { ok: true, paneles: paneles_().map(panPub_), vinculada: !!licKey_() }; }
function panCrear_(r) { return panNuevo_(r, r.clase === 'gestor' ? { clase: 'gestor' } : {}); }
function panNuevo_(r, extra) {
  const nombre = String(r.nombre || '').trim().replace(/\s+/g, ' ').slice(0, 50);
  if (nombre.length < 2) throw new Error('Escribe el nombre del cliente o de la empresa');
  const clave = String(r.clave || '').trim(), mail = mail_(r.email);
  claveSegura_(clave, 'La contraseña del cliente');
  if (mailUsado_(mail, 'admin', '__nuevo')) throw new Error('Ese correo ya lo usa otra cuenta');
  let base = nombre.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '').slice(0, 16) || 'panel', id = base, n = 2;
  while (panel_(id)) id = base + (n++);
  const p = { id: id, nombre: nombre, email: mail, telefono: String(r.telefono || '').trim(), clave: clave, emailGestor: '', claveGestor: '', licencia: '',
              tipo: r.tipo === 'vitalicia' ? 'vitalicia' : 'mensual', precio: String(r.precio || ''), descuento: String(r.descuento || ''), estado: 'activo', creado: new Date() };
  Object.assign(p, extra || {});
  if (p.clase === 'gestor') { p.tipo = ''; p.precio = ''; p.descuento = ''; p.creditos = 0; p.codCred = codCredNuevo_(); }
  if (p.padre) { p.tipo = ''; p.precio = ''; p.descuento = ''; }
  guardaPanel_(p);
  log_(r, 'Subpaneles', (p.padre ? 'Creó el cliente ' : p.clase === 'gestor' ? 'Creó el panel de gestor ' : 'Creó el subpanel ') + nombre);
  if (r.avisar && p.clase === 'gestor') correo_(mail, 'Tu panel de gestor de Trimestres IVA ya está listo', 'Hola, ya tienes tu panel de gestor <b>' + String(nombre).replace(/[<>&]/g, '') + '</b>. Desde él puedes crear los paneles de tus clientes para que te preparen su documentación trimestral.<br><br>Correo: <b>' + mail + '</b><br>Contraseña: <b style="font-family:monospace;font-size:17px">' + clave + '</b><br><br>Cada cliente consume <b>1 crédito al mes</b> (1 crédito = 1 €). Compra créditos desde <b>Mis clientes</b> y escribe en el motivo del pago tu código <b>' + p.codCred + '</b>: se cargarán solos en unos minutos.');
  else if (r.avisar && p.padre) correo_(mail, 'Tu panel de Trimestres IVA ya está listo', 'Hola, tu gestor ha creado tu panel de <b>' + String(nombre).replace(/[<>&]/g, '') + '</b> para que reúnas la documentación de tus trimestres de IVA.<br><br>Correo: <b>' + mail + '</b><br>Contraseña: <b style="font-family:monospace;font-size:17px">' + clave + '</b><br><br>Puedes cambiarla en <b>Ajustes</b>.');
  else if (r.avisar) correo_(mail, 'Tu panel de Trimestres IVA ya está listo', 'Hola, ya tienes tu panel de <b>' + String(nombre).replace(/[<>&]/g, '') + '</b> para reunir la documentación de tus trimestres de IVA y compartirla con tu gestor.<br><br>Correo: <b>' + mail + '</b><br>Contraseña: <b style="font-family:monospace;font-size:17px">' + clave + '</b><br><br>Puedes cambiarla en <b>Ajustes</b>, y desde ahí también darle acceso a tu gestor.' + (p.tipo === 'vitalicia' ? '' : '<br><br>Tienes <b>' + PRUEBA_DIAS + ' días de prueba gratis</b>.'));
  return { ok: true, item: panPub_(p) };
}
function panEditar_(r) {
  const p = panel_(r.id); if (!p) throw new Error('Subpanel no encontrado');
  return panCambia_(p, r);
}
function panCambia_(p, r) {
  if (r.nombre !== undefined) { const n = String(r.nombre).trim().replace(/\s+/g, ' ').slice(0, 50); if (n.length < 2) throw new Error('Escribe el nombre'); p.nombre = n; }
  if (r.email !== undefined) { const m = mail_(r.email); if (mailUsado_(m, 'admin', p.id)) throw new Error('Ese correo ya lo usa otra cuenta'); p.email = m; }
  if (r.telefono !== undefined) p.telefono = String(r.telefono).trim();
  if (r.clave !== undefined && String(r.clave).trim() !== String(p.clave)) {
    const c = String(r.clave).trim(); claveSegura_(c, 'La contraseña del cliente');
    p.clave = c; borraSesionesDe_('admin', p.id, '');
  }
  guardaPanel_(p);
  return { ok: true, item: panPub_(p) };
}
function panEstado_(r) {
  const p = panel_(r.id); if (!p) throw new Error('Subpanel no encontrado');
  if (['activo', 'suspendido'].indexOf(r.estado) < 0) throw new Error('Estado no válido');
  p.estado = r.estado; guardaPanel_(p);
  if (r.estado === 'suspendido') { borraSesionesDe_('admin', p.id, ''); borraSesionesDe_('gestor', p.id, ''); }
  log_(r, 'Subpaneles', (r.estado === 'suspendido' ? 'Suspendió' : 'Reactivó') + ' el subpanel ' + p.nombre);
  return { ok: true, item: panPub_(p) };
}

/* ---------------- licencia de los subpaneles ---------------- */
function licKey_() { return PropertiesService.getScriptProperties().getProperty('LIC_KEY') || ''; }
function hmac_(k, t) { return Utilities.computeHmacSha256Signature(String(t), String(k), Utilities.Charset.UTF_8).map(b => ('0' + (b & 255).toString(16)).slice(-2)).join(''); }
const LIC_MAL = { vencida: 1, bloqueada: 1, inexistente: 1 };
/** Sin un estado de licencia reciente y firmado, un subpanel no recibe nada. Devuelve el error a mandar o null. */
function licExige_(p) {
  if (!p.licencia || !licKey_()) return null;
  const v = CacheService.getScriptCache().get('lic_' + p.licencia);
  if (v) { const o = JSON.parse(v); if (o.exp > Date.now()) return o.mal ? { ok: false, error: 'LIC', codigo: String(p.licencia), mal: true } : null; }
  return { ok: false, error: 'LIC', codigo: String(p.licencia) };
}
/** El navegador trae el estado firmado por el programa de Licencias. */
function licEstado_(r) {
  const k = licKey_(), e = r.est || {};
  const b = ['estado', e.codigo, e.estado, e.vence || '', e.tipo || '', e.exp].join('|');
  if (!k || !e.firma || hmac_(k, b) !== String(e.firma)) throw new Error('Estado de licencia no válido');
  if (Number(e.exp) < Date.now()) throw new Error('Estado de licencia caducado');
  const mal = !!LIC_MAL[e.estado];
  CacheService.getScriptCache().put('lic_' + e.codigo, JSON.stringify({ exp: mal ? Date.now() + 60000 : Number(e.exp), mal: mal, estado: e.estado, vence: e.vence || '', tipo: e.tipo || '' }), mal ? 60 : 21600);
  const pp = paneles_().find(p => String(p.licencia || '') === String(e.codigo));
  if (pp) { pp.vence = String(e.vence || ''); pp.licEst = String(e.estado || ''); guardaPanel_(pp); }
  return { ok: true, mal: mal };
}
function licInfo_(p) {
  if (!p || !p.licencia) return null;
  const v = CacheService.getScriptCache().get('lic_' + p.licencia), o = v ? JSON.parse(v) : {};
  return { codigo: String(p.licencia), vence: o.vence || '', estado: o.estado || '', tipo: o.tipo || (p.tipo === 'vitalicia' ? 'vitalicia' : 'mensual') };
}
/** Vínculo con el programa de Licencias: la clave se genera aquí y solo viaja una vez. */
function licVincula_(r) {
  const P = PropertiesService.getScriptProperties();
  if (r.hecho) { P.setProperty('LIC_KEY', String(P.getProperty('LIC_KEY_N') || '')); P.deleteProperty('LIC_KEY_N'); return { ok: true }; }
  const k = (Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  P.setProperty('LIC_KEY_N', k);
  return { ok: true, clave: k };
}
/** Orden firmada para crear o cambiar la licencia de un subpanel (la lleva el navegador a Licencias). */
function panLicPide_(r) {
  const p = panel_(r.id), k = licKey_(); if (!p) throw new Error('Subpanel no encontrado');
  if (!k) throw new Error('SIN_VINCULO');
  const tipo = r.tipo === 'vitalicia' ? 'vitalicia' : 'mensual';
  const o = { ts: Date.now(), subpanel: String(p.id), codigo: String(p.licencia || ''), cliente: p.nombre, email: p.email || '', telefono: String(p.telefono || ''), tipo: tipo };
  if (tipo === 'mensual') { o.precio = Number(String(r.precio === undefined ? p.precio : r.precio).replace(',', '.')) || 0; o.descuento = Number(String(r.descuento === undefined ? (p.descuento || 0) : r.descuento).replace(',', '.')) || 0; }
  if (!p.licencia) o.prueba = PRUEBA_DIAS;
  const body = JSON.stringify(o);
  return { ok: true, body: body, firma: hmac_(k, body) };
}
function panLicPon_(r) {
  const p = panel_(r.id), k = licKey_(), x = r.res || {}; if (!p) throw new Error('Subpanel no encontrado');
  if (!k || hmac_(k, ['crear', x.codigo, String(p.id), x.ts].join('|')) !== String(x.firma)) throw new Error('La respuesta de Licencias no es válida');
  const nueva = !p.licencia;
  p.licencia = String(x.codigo);
  if (r.tipo) p.tipo = r.tipo === 'vitalicia' ? 'vitalicia' : 'mensual';
  if (r.precio !== undefined && r.precio !== '') p.precio = String(r.precio);
  if (r.descuento !== undefined) p.descuento = String(r.descuento || '');
  guardaPanel_(p);
  CacheService.getScriptCache().remove('lic_' + p.licencia);
  log_(r, 'Subpaneles', (nueva ? 'Creó la licencia ' : 'Cambió la licencia ') + p.licencia + ' de ' + p.nombre);
  return { ok: true, item: panPub_(p) };
}

/** Eliminación definitiva de un subpanel: sus filas, sesiones, carpeta de Drive y registro. La confirma el navegador. */
function panBorra_(r) {
  const p = panel_(r.id); if (!p) throw new Error('Subpanel no encontrado');
  // Con r.auto, el navegador ya ha consultado Licencias y ha dejado el vencimiento al día: exige 90 días.
  if (r.auto) {
    const ok = esGestor_(p) ? !!(p.faltaDesde && Date.now() - new Date(p.faltaDesde).getTime() >= (CARENCIA_DIAS + BORRAR_DIAS) * DIA)
                            : !!(p.vence && Date.now() - new Date(p.vence).getTime() >= BORRAR_DIAS * DIA);
    if (!ok) throw new Error(esGestor_(p) ? 'Ese gestor todavía no lleva 90 días sin recargar' : 'La licencia todavía no lleva 90 días vencida');
  }
  const nombre = p.nombre;
  borraPanel_(p);
  log_(r, 'Subpaneles', 'Eliminó el subpanel ' + nombre + ' y todos sus datos');
  return { ok: true };
}
function borraPanel_(p) {
  const id = String(p.id);
  if (esGestor_(p)) clientesDe_(id).forEach(borraPanel_);
  if (esGestor_(p)) borraFilasPanel_('Creditos', H_CRED, id);
  borraFilasPanel_('Tareas', H_TAREAS, id);
  borraFilasPanel_('Archivos', H_ARCH, id);
  borraFilasPanel_('Accesos', H_ACC, id);
  borraSesionesDe_('admin', id, '');
  borraSesionesDe_('gestor', id, '');
  try {
    const raiz = DriveApp.getFileById(SHEET_ID).getParents().next(), sub = raiz.getFoldersByName('Subpaneles');
    if (sub.hasNext()) {
      const it = sub.next().getFoldersByName(String(p.nombre).replace(/[\\/:*?"<>|]/g, '_') + ' (' + id + ')');
      if (it.hasNext()) it.next().setTrashed(true);
    }
  } catch (e) {}
  borraFilasPanel_('Subpaneles', H_PAN, id, 'id');
  if (p.licencia) CacheService.getScriptCache().remove('lic_' + p.licencia);
}
function borraFilasPanel_(nombre, cab, id, col) {
  const sh = hoja_(nombre, cab), d = sh.getDataRange().getValues(), c = cab.indexOf(col || 'panel');
  for (let i = d.length - 1; i >= 1; i--) if (String(d[i][c] || '') === String(id)) sh.deleteRow(i + 1);
}
/** Disparador diario: NO borra. Avisa por correo de los subpaneles con 90 días de licencia vencida;
 *  el borrado lo confirma el navegador consultando la app de Licencias. */
function limpiaSubpaneles_() {
  const hoy = Date.now();
  paneles_().filter(esGestor_).forEach(g => {
    if (!g.faltaDesde || String(g.aviso) === '2') return;
    if (hoy - new Date(g.faltaDesde).getTime() >= CARENCIA_DIAS * DIA) {
      g.aviso = '2'; guardaPanel_(g);
      correo_(g.email, 'Tus clientes no pueden entrar: recarga créditos', 'Hola, han pasado los ' + CARENCIA_DIAS + ' días de margen y tu saldo no cubre la cuota de este mes, así que <b>tus clientes ya no pueden entrar en sus paneles</b>. Sus documentos siguen guardados.<br><br>' + credTexto_(g) + '<br><br>En cuanto recargues, sus paneles vuelven a funcionar solos.');
    }
  });
  const gs = paneles_().filter(g => esGestor_(g) && g.faltaDesde && hoy - new Date(g.faltaDesde).getTime() >= (CARENCIA_DIAS + BORRAR_DIAS) * DIA);
  if (gs.length) correo_(Session.getEffectiveUser().getEmail(), 'Gestores pendientes de revisar', 'Estos gestores llevan 90 días sin recargar créditos:<ul>' + gs.map(g => '<li>' + String(g.nombre).replace(/[<>&]/g, '') + ' (' + clientesDe_(g.id).length + ' clientes)</li>').join('') + '</ul>Entra en tu panel para decidir si los eliminas.');
  const lista = paneles_().filter(p => p.licencia && p.tipo !== 'vitalicia' && p.vence && hoy - new Date(p.vence).getTime() >= 90 * 86400000);
  if (!lista.length) return;
  const nombres = lista.map(p => '<li>' + String(p.nombre).replace(/[<>&]/g, '') + ' (' + p.licencia + ')</li>').join('');
  correo_(Session.getEffectiveUser().getEmail(), 'Subpaneles pendientes de revisar',
    'Estos subpaneles llevan 90 días o más con la licencia vencida:<ul>' + nombres + '</ul>Entra en <b>Ajustes</b> para comprobarlo con el programa de Licencias y eliminarlos si procede.');
}
/** Ejecutar una vez a mano desde el editor: programa la limpieza diaria. */
function instalaLimpieza() {
  ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === 'limpiaSubpaneles_') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('limpiaSubpaneles_').timeBased().everyDays(1).atHour(3).create();
  ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === 'cobraCreditos_') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('cobraCreditos_').timeBased().onMonthDay(1).atHour(1).create();
}

/* =====================================================================
   PANELES DE GESTOR · funcionan con créditos prepagados (1 crédito = 1 € = 1 cliente un mes)
   - Crear un cliente gasta 1 crédito (paga el mes en curso).
   - El día 1 de cada mes se descuenta 1 crédito por cliente. Si no llega: 3 días de margen,
     cartel y correo; después sus clientes se bloquean (su panel sigue funcionando).
   - Los créditos se compran con myPOS: el programa de Licencias lee el pago y lo manda aquí firmado.
   ===================================================================== */
function esGestor_(p) { return !!(p && p.clase === 'gestor'); }
function clientesDe_(gid) { return paneles_().filter(p => String(p.padre || '') === String(gid)); }
function fIso_(v) { if (!v) return ''; const d = v instanceof Date ? v : new Date(v); return isNaN(d) ? '' : d.toISOString(); }
function gesBloqueado_(g) { return g.estado === 'suspendido' || !!(g.faltaDesde && Date.now() - new Date(g.faltaDesde).getTime() >= CARENCIA_DIAS * DIA); }
function codCredNuevo_() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', usados = paneles_().map(p => String(p.codCred || ''));
  let c; do { c = 'TRI-'; for (let i = 0; i < 6; i++) c += a.charAt(Math.floor(Math.random() * a.length)); } while (usados.indexOf(c) >= 0);
  return c;
}
function mesNombre_(d) { return MESES[d.getMonth()].toLowerCase() + ' ' + d.getFullYear(); }
/** Estado de un gestor tal y como lo ve la app. */
function gesInfo_(g) {
  const n = clientesDe_(g.id).length, cr = Number(g.creditos || 0), fd = fIso_(g.faltaDesde);
  return { creditos: cr, clientes: n, codCred: String(g.codCred || ''), faltaDesde: fd, falta: fd ? Math.max(0, n - cr) : 0,
           bloqueo: fd ? new Date(new Date(fd).getTime() + CARENCIA_DIAS * DIA).toISOString() : '', bloqueado: gesBloqueado_(g), tag: MYPOS_TAG };
}
function panInfo_(p) {
  if (!p) return {};
  return { clase: p.clase || '', padre: String(p.padre || ''), ges: esGestor_(p) ? gesInfo_(p) : null };
}
function credTexto_(g) {
  const i = gesInfo_(g);
  return 'Tienes <b>' + i.clientes + ' cliente' + (i.clientes === 1 ? '' : 's') + '</b> y <b>' + i.creditos + ' crédito' + (i.creditos === 1 ? '' : 's') + '</b>. Te falta' + (i.falta === 1 ? '' : 'n') + ' <b>' + Math.max(1, i.falta) + '</b>.<br>Compra créditos desde <b>Mis clientes</b> (1 crédito = 1 €) y escribe en el motivo del pago tu código <b>' + i.codCred + '</b>.';
}
/** Suma (o resta) créditos y lo apunta en la pestaña «Creditos». */
function credMov_(g, n, motivo, pago) {
  g.creditos = Number(g.creditos || 0) + n; guardaPanel_(g);
  hoja_('Creditos', H_CRED).appendRow([new Date(), String(g.id), n, String(motivo || '').slice(0, 200), String(pago || ''), g.creditos]);
}
/** Si debía la cuota del mes y ya le llega, la cobra y desbloquea a sus clientes. */
function cobraPendiente_(g) {
  if (!g.faltaDesde) return false;
  const n = clientesDe_(g.id).length;
  if (Number(g.creditos || 0) < n) return false;
  g.faltaDesde = ''; g.aviso = '';
  if (n) credMov_(g, -n, 'Cuota de ' + mesNombre_(new Date()) + ' · ' + n + ' cliente' + (n === 1 ? '' : 's')); else guardaPanel_(g);
  return true;
}
/** Disparador del día 1 de cada mes. */
function cobraCreditos_() {
  const lk = LockService.getScriptLock(); lk.waitLock(30000);
  try {
    paneles_().filter(esGestor_).forEach(g => {
      if (g.estado === 'suspendido' || g.faltaDesde) return;   // si ya debía, sigue debiendo una sola cuota
      const n = clientesDe_(g.id).length; if (!n) return;
      if (Number(g.creditos || 0) >= n) { credMov_(g, -n, 'Cuota de ' + mesNombre_(new Date()) + ' · ' + n + ' cliente' + (n === 1 ? '' : 's')); return; }
      g.faltaDesde = new Date().toISOString(); g.aviso = '1'; guardaPanel_(g);
      const lim = new Date(Date.now() + CARENCIA_DIAS * DIA);
      correo_(g.email, 'Te faltan créditos para la cuota de este mes', 'Hola, hoy se renovaba la cuota de tus clientes y <b>tu saldo no llega</b>.<br><br>' + credTexto_(g) + '<br><br>Tienes <b>' + CARENCIA_DIAS + ' días</b>, hasta el <b>' + Utilities.formatDate(lim, Session.getScriptTimeZone(), 'dd/MM/yyyy') + '</b>, para recargar. Si no, tus clientes no podrán entrar en sus paneles hasta que recargues.');
    });
  } finally { lk.releaseLock(); }
}
/** Pago de créditos que manda el programa de Licencias (firmado con la clave del vínculo). */
function credPago_(r) {
  const k = licKey_(), cod = String(r.codigo || '').toUpperCase(), imp = Number(r.importe), pago = String(r.pago || ''), ts = Number(r.ts);
  if (!k || !r.firma || hmac_(k, ['cred', cod, String(r.importe), pago, String(r.ts)].join('|')) !== String(r.firma)) throw new Error('Firma no válida');
  if (!(Math.abs(Date.now() - ts) < 3600000)) throw new Error('Petición caducada');
  if (!pago) throw new Error('Falta el pago');
  const g = paneles_().find(p => esGestor_(p) && String(p.codCred || '').toUpperCase() === cod);
  if (!g) return { encontrado: false };
  if (filas_('Creditos', H_CRED).some(x => String(x.pago) === pago)) return { encontrado: true, ya: true, gestor: g.nombre };
  const n = Math.floor(imp + 1e-9); if (!(n >= 1)) throw new Error('Importe no válido');
  credMov_(g, n, 'Compra por myPOS · ' + imp + ' €', pago);
  const desbloquea = cobraPendiente_(g);
  correo_(g.email, 'Hemos recibido tu pago: +' + n + ' créditos', 'Hola, ya tienes <b>' + n + ' crédito' + (n === 1 ? '' : 's') + '</b> más. Tu saldo es de <b>' + Number(g.creditos || 0) + '</b>.' + (desbloquea ? '<br><br>Hemos cobrado la cuota pendiente y <b>tus clientes ya pueden volver a entrar</b>.' : ''));
  _P = String(g.id); log_({ _rol: 'admin' }, 'Créditos', 'Compró ' + n + ' créditos por myPOS'); _P = '';
  return { encontrado: true, creditos: n, gestor: g.nombre };
}
/** Tú, desde Ajustes: sumar o quitar créditos a mano (p. ej. si te paga en efectivo). */
function panCreditos_(r) {
  const g = panel_(r.id); if (!esGestor_(g)) throw new Error('Ese panel no es de gestor');
  const n = Math.round(Number(r.n)); if (!n) throw new Error('Pon cuántos créditos');
  if (Number(g.creditos || 0) + n < 0) throw new Error('El saldo no puede quedar en negativo');
  credMov_(g, n, String(r.motivo || (n > 0 ? 'Recarga manual' : 'Ajuste manual')));
  if (n > 0) cobraPendiente_(g);
  log_(r, 'Subpaneles', (n > 0 ? 'Sumó ' : 'Quitó ') + Math.abs(n) + ' créditos a ' + g.nombre);
  return { ok: true, item: panPub_(g) };
}
/* ---- lo que hace el gestor en su panel ---- */
function gesYo_() { const g = panel_(_P); if (!esGestor_(g)) throw new Error('No disponible en este panel'); return g; }
function miCliente_(id) { const c = panel_(id); if (!c || String(c.padre) !== String(_P)) throw new Error('Cliente no encontrado'); return c; }
function gesLista_(r) {
  const g = gesYo_();
  const movs = filas_('Creditos', H_CRED).filter(x => String(x.panel) === String(g.id)).slice(-40).reverse()
    .map(x => ({ fecha: fIso_(x.fecha), creditos: Number(x.creditos || 0), motivo: x.motivo, saldo: Number(x.saldo || 0) }));
  // Resumen de cada cliente para el panel del gestor: trimestre que se le indica (el actual)
  const tri = /^\d{4}-T[1-4]$/.test(String(r && r.tri || '')) ? String(r.tri) : '';
  const tareas = filas_('Tareas', H_TAREAS), archivos = filas_('Archivos', H_ARCH), acc = hoja_('Accesos', H_ACC);
  const na = acc.getLastRow() - 1, accs = na > 0 ? acc.getRange(2, 1, na, H_ACC.length).getValues() : [];
  const clientes = clientesDe_(g.id).map(c => {
    const o = panPub_(c), id = String(c.id);
    const ts = tareas.filter(t => String(t.panel || '') === id && t.trimestre === tri);
    o.triTotal = ts.length; o.triHechas = ts.filter(t => t.hecho).length; o.triRevisar = ts.filter(t => t.hecho && !t.gestor).length;
    o.triDocs = archivos.filter(a => String(a.panel || '') === id && (a.trimestre === tri || a.trimestre === 'GENERAL')).length;
    let ult = ''; for (let i = accs.length - 1; i >= 0; i--) if (String(accs[i][5] || '') === id && accs[i][1] !== 'Tu gestor' && accs[i][1] !== 'Soporte FuturMovil') { ult = fIso_(accs[i][0]); break; }
    o.ultimo = ult;
    return o;
  });
  return { ok: true, ges: gesInfo_(g), clientes: clientes, movs: movs, tri: tri };
}
function gesCrear_(r) {
  const g = gesYo_();
  if (g.faltaDesde) throw new Error('Tienes la cuota de este mes pendiente. Recarga créditos para crear clientes');
  if (Number(g.creditos || 0) < 1) throw new Error('No te quedan créditos. Compra créditos para crear un cliente');
  const res = panNuevo_(r, { padre: String(g.id), clase: 'cliente' });
  credMov_(g, -1, 'Alta de ' + res.item.nombre + ' · ' + mesNombre_(new Date()));
  return { ok: true, item: res.item, ges: gesInfo_(panel_(g.id)) };
}
function gesEditar_(r) { gesYo_(); const c = miCliente_(r.id); delete r.nombre_; return panCambia_(c, r); }
function gesBorra_(r) {
  gesYo_(); const c = miCliente_(r.id), nombre = c.nombre;
  borraPanel_(c);
  log_(r, 'Subpaneles', 'Eliminó el cliente ' + nombre + ' y todos sus datos');
  return { ok: true, ges: gesInfo_(panel_(_P)) };
}
function gesComprar_(r) {
  const g = gesYo_(), n = Math.round(Number(r.n));
  if (!(n >= 1 && n <= 1000)) throw new Error('Elige entre 1 y 1000 créditos');
  return { ok: true, n: n, importe: n, url: 'https://mypos.com/@' + MYPOS_TAG + '/' + n, codigo: String(g.codCred || '') };
}

/* ---------- Utilidades ---------- */
/** Filas de una pestaña que son del panel de la petición. */
function mias_(nombre, cab) { return filas_(nombre, cab).filter(o => String(o.panel || '') === _P); }
function ss_() { return SpreadsheetApp.openById(SHEET_ID); }

function hoja_(nombre, cab) {
  const ss = ss_();
  let sh = ss.getSheetByName(nombre);
  if (!sh) {
    sh = ss.insertSheet(nombre);
    sh.getRange(1, 1, 1, cab.length).setValues([cab]).setFontWeight('bold').setBackground('#1e1b4b').setFontColor('#ffffff');
    sh.setFrozenRows(1);
    sh.getRange('A:C').setNumberFormat('@');
  }
  // Columnas nuevas (p. ej. gestor): añade la cabecera si falta
  const ult = sh.getLastColumn();
  if (ult < cab.length) {
    sh.getRange(1, ult + 1, 1, cab.length - ult).setValues([cab.slice(ult)]).setFontWeight('bold').setBackground('#1e1b4b').setFontColor('#ffffff');
  }
  return sh;
}

function filas_(nombre, cab) {
  const sh = hoja_(nombre, cab);
  const data = sh.getDataRange().getValues();
  const res = [];
  for (let i = 1; i < data.length; i++) {
    if (!data[i][0]) continue;
    const o = {};
    cab.forEach((h, j) => o[h] = data[i][j] === undefined ? '' : data[i][j]);
    res.push(limpia_(o));
  }
  return res;
}

function limpia_(o) {
  const r = {};
  Object.keys(o).forEach(k => {
    let v = o[k];
    if (v instanceof Date) v = v.toISOString();
    if (k === 'id' || k === 'tareaId') v = String(v);
    if (k === 'hecho' || k === 'gestor') v = v === true || v === 'TRUE' || v === 'true';
    if (k === 'orden' || k === 'size') v = Number(v) || 0;
    r[k] = v;
  });
  return r;
}

// Siempre empieza por letra: un id solo de cifras (p. ej. 12345678 o 1e234567) la hoja lo convertía en número
function uid_() { return 't' + Utilities.getUuid().replace(/-/g, '').slice(0, 9); }

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- Instalación (ejecutar una vez desde el editor) ---------- */
function setup() {
  const ss = ss_();
  let c = ss.getSheetByName('clave');
  if (!c) { c = ss.insertSheet('clave'); c.getRange('B1').setValue('← Escribe en la columna A las claves válidas (una por celda)'); }
  hoja_('Tareas', H_TAREAS);
  hoja_('Archivos', H_ARCH);
  const h1 = ss.getSheetByName('Hoja 1');
  if (h1 && h1.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(h1);

  // Tareas iniciales del 3er trimestre 2026
  const tri = '2026-T3';
  if (!filas_('Tareas', H_TAREAS).some(t => t.trimestre === tri)) {
    const sh = hoja_('Tareas', H_TAREAS);
    [
      ['🏠', 'Facturas del alquiler del bajo', 'Las 3 mensualidades del trimestre'],
      ['📱', 'Facturas comisiones Simyo', ''],
      ['📡', 'Facturas comisiones O2', ''],
      ['🛒', 'Facturas de Disashop', ''],
      ['👤', 'Facturas cliente Wilmer', ''],
      ['👤', 'Facturas cliente Johanna', '']
    ].forEach((x, i) => sh.appendRow([uid_(), tri, x[1], x[2], x[0], false, '', i + 1, new Date()]));
  }
  carpetaTri_(tri, true);
  Logger.log('Listo. Carpeta: ' + carpetaTri_(tri, false).getUrl());
}

/** Repara ids que la hoja convirtió en número (ejecutar una vez). */
function repararIds() {
  const st = hoja_('Tareas', H_TAREAS), sa = hoja_('Archivos', H_ARCH);
  st.getRange('A:C').setNumberFormat('@'); sa.getRange('A:C').setNumberFormat('@');
  const dt = st.getDataRange().getValues(), da = sa.getDataRange().getValues();
  const mapa = {};
  let n = 0;
  for (let i = 1; i < dt.length; i++) {
    if (dt[i][0] !== '' && typeof dt[i][0] !== 'string') {
      const nuevo = uid_(); mapa[String(dt[i][0])] = nuevo;
      st.getRange(i + 1, 1).setValue(nuevo); n++;
    }
  }
  for (let i = 1; i < da.length; i++) {
    const k = String(da[i][1]);
    if (mapa[k]) sa.getRange(i + 1, 2).setValue(mapa[k]);
    if (da[i][0] !== '' && typeof da[i][0] !== 'string') sa.getRange(i + 1, 1).setValue(uid_());
  }
  Logger.log('Ids reparados: ' + n);
}
