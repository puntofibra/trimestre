/**
 * TRIMESTRES IVA — FuturMovil
 * Backend API (Apps Script) para https://puntofibra.github.io/trimestre/
 * Hoja: trimestre  ·  Pestañas: clave, Tareas, Archivos
 * Contraseñas: pestaña "Ajustes" (Mi contraseña / Contraseña del gestor). Si "Mi contraseña"
 * está vacía, valen como mías las claves de la columna A de la pestaña "clave" (modo antiguo).
 * Registro de entradas y cambios: pestaña "Accesos".
 * Implementar como App web → Ejecutar como: Yo · Acceso: Cualquier usuario.
 */

const SHEET_ID = '1lQwinJ1teQQx1Hf3VveZiaagdeJ40w-q9TiP1nXdViE';
const H_TAREAS = ['id', 'trimestre', 'titulo', 'notas', 'icono', 'hecho', 'fechaHecho', 'orden', 'creado', 'gestor', 'fechaGestor'];
const H_ARCH = ['id', 'tareaId', 'trimestre', 'nombre', 'fileId', 'url', 'mime', 'size', 'fecha'];
const H_ACC = ['fecha', 'quien', 'accion', 'detalle', 'dispositivo'];
const AJ_ADMIN = 'Mi contraseña', AJ_GESTOR = 'Contraseña del gestor';

/* ---------- Entrada ---------- */
function doGet(e) {
  return out_({ ok: true, app: 'trimestre', hora: new Date().toISOString() });
}

function doPost(e) {
  let req = {};
  try { req = JSON.parse(e.postData.contents || '{}'); } catch (err) { return out_({ ok: false, error: 'JSON inválido' }); }
  try {
    const rol = rol_(req.pass);
    if (!rol) return out_({ ok: false, error: 'CLAVE', msg: 'Clave incorrecta' });
    req._rol = rol;
    const fn = ACCIONES[req.accion];
    if (!fn) return out_({ ok: false, error: 'Acción desconocida: ' + req.accion });
    // El gestor solo puede ver, descargar, subir documentos y marcar "Descargado por el gestor"
    if (rol === 'gestor' && GESTOR_PUEDE.indexOf(req.accion) < 0) return out_({ ok: false, error: 'Con el acceso de gestor no se puede hacer esto' });
    const lectura = ['datos', 'ajustesVer'].indexOf(req.accion) >= 0;
    if (lectura) return out_(fn(req));
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try { return out_(fn(req)); } finally { lock.releaseLock(); }
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message || err) });
  }
}

const GESTOR_PUEDE = ['login', 'datos', 'subir', 'gestor', 'descargar'];

const ACCIONES = {
  descargar: descargar_,
  login: (r) => { if (r.registrar) log_(r, 'Entrada', ''); return { ok: true, rol: r._rol }; },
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
/** 'admin', 'gestor' o null. */
function rol_(pass) {
  pass = String(pass || '').trim();
  if (!pass) return null;
  const aj = ajustes_();
  if (aj.admin) { if (pass === aj.admin) return 'admin'; }
  else if (clavesAntiguas_().indexOf(pass) >= 0) return 'admin';
  if (aj.gestor && pass === aj.gestor) return 'gestor';
  return null;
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
    sh.getRange(1, 1, 3, 2).setValues([['Ajuste', 'Valor'], [AJ_ADMIN, ''], [AJ_GESTOR, '']]);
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
  return { admin: get(AJ_ADMIN), gestor: get(AJ_GESTOR) };
}

function setAjuste_(k, v) {
  const sh = hojaAjustes_();
  const vals = sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), 1).getDisplayValues();
  const i = vals.findIndex(r => String(r[0]).trim() === k);
  if (i >= 0) sh.getRange(i + 1, 2).setValue(v);
  else sh.appendRow([k, v]);
}

function ajustesVer_(r) {
  const aj = ajustes_();
  const sh = hoja_('Accesos', H_ACC);
  const n = sh.getLastRow() - 1;
  const desde = Math.max(2, sh.getLastRow() - 299);
  const filas = n > 0 ? sh.getRange(desde, 1, sh.getLastRow() - desde + 1, H_ACC.length).getValues() : [];
  const registro = filas.reverse().map(f => ({ fecha: f[0] instanceof Date ? f[0].toISOString() : String(f[0]), quien: f[1], accion: f[2], detalle: f[3], dispositivo: f[4] }));
  return { ok: true, admin: aj.admin || r.pass, gestor: aj.gestor, registro: registro };
}

function ajustesGuardar_(r) {
  const admin = String(r.admin || '').trim(), gestor = String(r.gestor || '').trim();
  if (admin.length < 4) throw new Error('Tu contraseña debe tener al menos 4 caracteres');
  if (gestor && gestor.length < 4) throw new Error('La contraseña del gestor debe tener al menos 4 caracteres');
  if (gestor && gestor === admin) throw new Error('Las dos contraseñas tienen que ser distintas');
  const aj = ajustes_();
  if (admin !== (aj.admin || r.pass)) { setAjuste_(AJ_ADMIN, admin); log_(r, 'Ajustes', 'Cambió su contraseña'); }
  else if (!aj.admin) setAjuste_(AJ_ADMIN, admin);
  if (gestor !== aj.gestor) { setAjuste_(AJ_GESTOR, gestor); log_(r, 'Ajustes', gestor ? 'Cambió la contraseña del gestor' : 'Quitó la contraseña del gestor'); }
  return { ok: true };
}

/** Apunta en la pestaña "Accesos" quién hizo qué. */
function log_(r, accion, detalle) {
  try {
    hoja_('Accesos', H_ACC).appendRow([new Date(), r._rol === 'gestor' ? 'Gestor' : 'Yo', accion, String(detalle || '').slice(0, 300), String(r.disp || '').slice(0, 80)]);
  } catch (e) {}
}

const NOMBRE_ESP_ = { __just: 'Justificantes', __nom1: 'Nóminas', __nom2: 'Nóminas', __nom3: 'Nóminas', __emp: 'Documentación de la empresa' };

/* ---------- Lectura ---------- */
function datos_(r) {
  const tri = r.tri;
  const tareas = filas_('Tareas', H_TAREAS);
  const archivos = filas_('Archivos', H_ARCH);
  const resumen = {};
  tareas.forEach(t => {
    const k = t.trimestre;
    resumen[k] = resumen[k] || { total: 0, hechas: 0 };
    resumen[k].total++;
    if (t.hecho) resumen[k].hechas++;
  });
  const carpeta = tri ? carpetaTri_(tri, false) : null;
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
  const max = filas_('Tareas', H_TAREAS).filter(t => t.trimestre === r.tri).reduce((m, t) => Math.max(m, t.orden), 0);
  const t = { id: uid_(), trimestre: r.tri, titulo: titulo, notas: String(r.notas || ''), icono: r.icono || '📄', hecho: false, fechaHecho: '', orden: max + 1, creado: new Date(), gestor: false, fechaGestor: '' };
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
    if (pos[String(data[i][0])]) sh.getRange(i + 1, col + 1).setValue(pos[String(data[i][0])]);
  }
  return { ok: true };
}

function del_(r) {
  const sh = hoja_('Tareas', H_TAREAS);
  const data = sh.getDataRange().getValues();
  for (let i = data.length - 1; i >= 1; i--) {
    if (String(data[i][0]) === String(r.id)) { sh.deleteRow(i + 1); break; }
  }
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
  const todas = filas_('Tareas', H_TAREAS);
  const yaHay = todas.filter(t => t.trimestre === r.to).map(t => t.titulo.toLowerCase());
  const origen = todas.filter(t => t.trimestre === r.from).sort((a, b) => a.orden - b.orden);
  const sh = hoja_('Tareas', H_TAREAS);
  let orden = todas.filter(t => t.trimestre === r.to).reduce((m, t) => Math.max(m, t.orden), 0);
  let n = 0;
  origen.forEach(o => {
    if (yaHay.indexOf(o.titulo.toLowerCase()) >= 0) return;
    orden++; n++;
    sh.appendRow([uid_(), r.to, o.titulo, o.notas, o.icono, false, '', orden, new Date(), false, '']);
  });
  return { ok: true, copiadas: n };
}

function actualiza_(id, fn) {
  const sh = hoja_('Tareas', H_TAREAS);
  const data = sh.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(id)) {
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
  const donde = NOMBRE_ESP_[a.tareaId] || ((filas_('Tareas', H_TAREAS).find(t => t.id === a.tareaId) || {}).titulo || 'Tarea');
  log_(r, 'Subió documento', a.nombre + ' · ' + donde + (a.trimestre === 'GENERAL' ? '' : ' · ' + a.trimestre.replace('-', ' ')));
  return res;
}

function subirReal_(r) {
  if (String(r.tareaId) === EMP) return subirEmp_(r);
  if (String(r.tareaId) === JUST || NOMS.indexOf(String(r.tareaId)) >= 0) return subirJust_(r);
  const tarea = filas_('Tareas', H_TAREAS).find(t => t.id === String(r.tareaId));
  if (!tarea) throw new Error('Tarea no encontrada');
  const carpeta = carpetaTri_(tarea.trimestre, true);
  const bytes = Utilities.base64Decode(r.data);
  const nombre = (tarea.titulo + ' - ' + r.nombre).replace(/[\\/:*?"<>|]/g, '_');
  const blob = Utilities.newBlob(bytes, r.mime || 'application/octet-stream', nombre);
  const f = carpeta.createFile(blob);
  f.setDescription('Trimestre ' + tarea.trimestre + ' · ' + tarea.titulo);
  const a = { id: uid_(), tareaId: tarea.id, trimestre: tarea.trimestre, nombre: r.nombre, fileId: f.getId(), url: f.getUrl(), mime: r.mime || '', size: bytes.length, fecha: new Date() };
  hoja_('Archivos', H_ARCH).appendRow(H_ARCH.map(h => a[h]));
  return { ok: true, archivo: limpia_(a), carpeta: carpeta.getUrl() };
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
  const a = { id: uid_(), tareaId: id, trimestre: tri, nombre: r.nombre, fileId: f.getId(), url: f.getUrl(), mime: r.mime || '', size: bytes.length, fecha: new Date() };
  hoja_('Archivos', H_ARCH).appendRow(H_ARCH.map(h => a[h]));
  return { ok: true, archivo: limpia_(a), carpeta: carpetaTri_(tri, true).getUrl() };
}

function subirEmp_(r) {
  const carpeta = carpetaEmp_();
  const bytes = Utilities.base64Decode(r.data);
  const nombre = String(r.nombre).replace(/[\\/:*?"<>|]/g, '_');
  const f = carpeta.createFile(Utilities.newBlob(bytes, r.mime || 'application/octet-stream', nombre));
  f.setDescription('Documentación de la empresa');
  const a = { id: uid_(), tareaId: EMP, trimestre: 'GENERAL', nombre: r.nombre, fileId: f.getId(), url: f.getUrl(), mime: r.mime || '', size: bytes.length, fecha: new Date() };
  hoja_('Archivos', H_ARCH).appendRow(H_ARCH.map(h => a[h]));
  return { ok: true, archivo: limpia_(a), carpeta: r.tri ? carpetaTri_(r.tri, true).getUrl() : '' };
}

/** Carpeta "Documentación de la empresa" junto a las de los trimestres. */
function carpetaEmp_() {
  return subcarpeta_(DriveApp.getFileById(SHEET_ID).getParents().next(), 'Documentación de la empresa');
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
  const fila = filas_('Archivos', H_ARCH).find(a => a.id === String(r.id));
  if (!fila) throw new Error('Documento no encontrado');
  const blob = DriveApp.getFileById(fila.fileId).getBlob();
  if (r._rol === 'gestor') log_(r, 'Descargó documento', fila.nombre + (NOMBRE_ESP_[fila.tareaId] ? ' · ' + NOMBRE_ESP_[fila.tareaId] : '') + (fila.trimestre === 'GENERAL' ? '' : ' · ' + String(fila.trimestre).replace('-', ' ')));
  return { ok: true, nombre: fila.nombre, mime: blob.getContentType() || fila.mime || 'application/octet-stream', data: Utilities.base64Encode(blob.getBytes()) };
}

function borrarArchivo_(r) {
  const sh = hoja_('Archivos', H_ARCH);
  const data = sh.getDataRange().getValues();
  for (let i = data.length - 1; i >= 1; i--) {
    if (String(data[i][0]) === String(r.id)) {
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
  const padre = DriveApp.getFileById(SHEET_ID).getParents().next();
  const it = padre.getFoldersByName(nombre);
  if (it.hasNext()) return it.next();
  return crear ? padre.createFolder(nombre) : null;
}

/* ---------- Utilidades ---------- */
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
