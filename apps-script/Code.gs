/**
 * Papa Libro — backend en Google Apps Script.
 * Se despliega desde la cuenta de Google donde deben quedar los archivos (janokp@gmail.com).
 *
 * Propiedades del script (Configuración del proyecto > Propiedades del script):
 *   GEMINI_API_KEY  (obligatoria para transcribir) clave de https://aistudio.google.com/apikey
 *   GEMINI_MODEL    (opcional) por defecto "gemini-flash-latest"
 *   CLAVE           (opcional) si existe, la app debe enviar esta clave (va en el enlace ?k=...)
 *   FOLDER_ID       (opcional) carpeta de Drive destino; si no, se crea "Papa Libro"
 */

var NOMBRE_CARPETA = 'Papa Libro';
var MAX_BYTES = 30 * 1024 * 1024;
var USUARIO_ = 'Papa';   // cada usuario (?u= en el enlace) tiene su subcarpeta, numeración e índice

function usar_(u) {
  u = String(u || '').replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9 _-]/g, '').trim().slice(0, 30);
  USUARIO_ = u || 'Papa';
}
/** Compara claves sin espacios ni puntos al final (WhatsApp suele cortar el punto del enlace). */
function normClave_(k) { return String(k || '').trim().replace(/[.\s]+$/, ''); }
function clave_(k) { return k + '_' + USUARIO_; }

function props_() { return PropertiesService.getScriptProperties(); }

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return json_({ ok: true, app: 'papa-libro' });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var d = JSON.parse(e.postData.contents);
    var clave = props_().getProperty('CLAVE');
    if (clave && normClave_(d.clave) !== normClave_(clave)) return json_({ ok: false, error: 'Clave incorrecta' });
    usar_(d.usuario);
    if (d.tipo === 'foto') return json_(guardarFoto_(d));
    if (d.tipo === 'lista') return json_(listar_());
    if (d.tipo === 'ver') return json_(ver_(d.numero));
    if (d.tipo === 'oir') return json_(oir_(d.numero));

    var titulo = limpiar_(d.titulo, 120) || 'Sin título';
    var lugar = limpiar_(d.lugar, 120);
    var edad = limpiar_(String(d.edad || ''), 10);
    var anio = limpiar_(d.anio, 40);
    var etapa = limpiar_(d.etapa, 30);
    var personas = limpiar_(d.personas, 300);
    var continua = d.continua === true;
    var continuaDe = Number(d.continuaDe) || null;
    var duracion = Number(d.duracion) || 0;

    if (d.tipo === 'texto') {
      var escrito = String(d.texto || '').replace(/\r/g, '').trim().slice(0, 100000);
      if (!escrito) return json_({ ok: false, error: 'El texto está vacío' });
      lock.waitLock(20000);
      var nt = Number(props_().getProperty(clave_('CONTADOR')) || '0') + 1;
      props_().setProperty(clave_('CONTADOR'), String(nt));
      lock.releaseLock();
      var baseT = ('00' + nt).slice(-3) + ' - ' + titulo.replace(/[\\\/:*?"<>|]/g, '');
      var metaT = {
        usuario: USUARIO_, numero: nt, base: baseT, titulo: titulo, lugar: lugar, edad: edad,
        anio: anio, etapa: etapa, personas: personas, continua: continua, continuaDe: continuaDe,
        duracion: 0, escrito: true, fecha: new Date().toISOString()
      };
      anotarIndice_(metaT, '');
      var urlT = crearWord_(metaT, escrito);
      marcarIndice_(nt, urlT, 'Escrito', escrito);
      return json_({ ok: true, numero: nt, nombre: baseT });
    }

    if (!d.audio) return json_({ ok: false, error: 'No llegó el audio' });

    var bytes = Utilities.base64Decode(d.audio);
    if (bytes.length > MAX_BYTES) return json_({ ok: false, error: 'Audio demasiado grande' });

    lock.waitLock(20000);
    var n = Number(props_().getProperty(clave_('CONTADOR')) || '0') + 1;
    props_().setProperty(clave_('CONTADOR'), String(n));
    lock.releaseLock();

    var base = ('00' + n).slice(-3) + ' - ' + titulo.replace(/[\\\/:*?"<>|]/g, '');
    var carpeta = carpeta_();
    var mp3 = carpeta.createFile(Utilities.newBlob(bytes, 'audio/mpeg', base + '.mp3'));

    var meta = {
      usuario: USUARIO_, numero: n, audioId: mp3.getId(), base: base, titulo: titulo, lugar: lugar, edad: edad,
      anio: anio, etapa: etapa, personas: personas, continua: continua, continuaDe: continuaDe,
      duracion: duracion, fecha: new Date().toISOString(), intentos: 0
    };
    anotarIndice_(meta, mp3.getUrl());
    props_().setProperty('pend_' + mp3.getId(), JSON.stringify(meta));
    programar_(20);

    return json_({ ok: true, numero: n, nombre: base });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function guardarFoto_(d) {
  if (!d.imagen || !d.nombre) return { ok: false, error: 'Falta la foto' };
  var bytes = Utilities.base64Decode(d.imagen);
  if (bytes.length > 10 * 1024 * 1024) return { ok: false, error: 'Foto demasiado grande' };
  var nombre = String(d.nombre).replace(/[\\\/:*?"<>|]/g, '').slice(0, 140);
  var carpeta = carpeta_();
  var k = 1;
  while (carpeta.getFilesByName(nombre + ' - foto ' + k + '.jpg').hasNext()) k++;
  var f = carpeta.createFile(Utilities.newBlob(bytes, 'image/jpeg', nombre + ' - foto ' + k + '.jpg'));
  var fila = filaIndice_(Number(d.numero));
  if (fila) {
    var c = indice_().getRange(fila, 15);
    c.setValue((c.getValue() ? c.getValue() + '\n' : '') + f.getUrl());
  }
  return { ok: true, foto: k };
}

/** Hoja de cálculo "Índice del libro" con una fila por recuerdo, para ordenar el libro. */
var CABECERA = ['Nº', 'Título', 'Edad', 'Año / década', 'Lugar', 'Tema', 'Personas', 'Continúa en otro', 'Continuación del nº',
  'Fecha de grabación', 'Duración (min)', 'Audio', 'Word', 'Estado', 'Fotos', 'Texto'];

function indice_() {
  var id = props_().getProperty(clave_('INDICE_ID'));
  if (id) { try { return SpreadsheetApp.openById(id).getSheets()[0]; } catch (e) {} }
  var ss = SpreadsheetApp.create('Índice del libro - ' + USUARIO_);
  DriveApp.getFileById(ss.getId()).moveTo(carpeta_());
  var h = ss.getSheets()[0];
  h.appendRow(CABECERA);
  h.setFrozenRows(1);
  h.getRange(1, 1, 1, CABECERA.length).setFontWeight('bold');
  props_().setProperty(clave_('INDICE_ID'), ss.getId());
  return h;
}

function anotarIndice_(m, urlAudio) {
  indice_().appendRow([m.numero, m.titulo, m.edad, m.anio, m.lugar, m.etapa, m.personas,
    m.continua ? 'Sí' : '', m.continuaDe || '', new Date(m.fecha), Math.round(m.duracion / 6) / 10,
    urlAudio, '', 'Transcribiendo…', '']);
}

function filaIndice_(numero) {
  var h = indice_(), n = h.getLastRow();
  if (n < 2 || !numero) return null;
  var col = h.getRange(2, 1, n - 1, 1).getValues();
  for (var i = 0; i < col.length; i++) if (Number(col[i][0]) === numero) return i + 2;
  return null;
}

function marcarIndice_(numero, urlWord, estado, texto) {
  var fila = filaIndice_(numero);
  if (!fila) return;
  var h = indice_();
  if (urlWord) h.getRange(fila, 13).setValue(urlWord);
  h.getRange(fila, 14).setValue(estado);
  if (texto) {
    if (!h.getRange(1, 16).getValue()) h.getRange(1, 16).setValue('Texto').setFontWeight('bold');
    h.getRange(fila, 16).setValue(String(texto).slice(0, 49000));
  }
}

/** Últimos recuerdos (para añadir fotos más tarde). */
function listar_() {
  var h = indice_(), n = h.getLastRow();
  if (n < 2) return { ok: true, recuerdos: [] };
  var filas = h.getRange(2, 1, n - 1, 14).getValues();
  var out = filas.filter(function (f) { return f[0]; }).map(function (f) {
    var num = Number(f[0]), tit = String(f[1]);
    var fecha = f[9] instanceof Date ? Utilities.formatDate(f[9], Session.getScriptTimeZone(), 'dd/MM/yyyy') : '';
    return { numero: num, titulo: tit, anio: String(f[3]), lugar: String(f[4]), etapa: String(f[5]),
      fecha: fecha, duracion: Number(f[10]) || 0, estado: String(f[13]),
      nombre: ('00' + num).slice(-3) + ' - ' + tit.replace(/[\\\/:*?"<>|]/g, '') };
  }).reverse().slice(0, 300);
  return { ok: true, recuerdos: out };
}

/** Texto de un recuerdo: de la hoja (columna Texto) o, si no está, del Word. */
function ver_(numero) {
  var fila = filaIndice_(Number(numero));
  if (!fila) return { ok: false, error: 'No encuentro ese recuerdo' };
  var h = indice_();
  var v = h.getRange(fila, 1, 1, 16).getValues()[0];
  var texto = String(v[15] || '');
  if (!texto && v[12]) {
    try { // recupera el texto del Word convirtiéndolo un momento a Google Doc
      var id = String(v[12]).match(/[-\w]{25,}/)[0];
      var blob = DriveApp.getFileById(id).getBlob();
      var tmp = Drive_convertir_(blob);
      texto = DocumentApp.openById(tmp).getBody().getText();
      DriveApp.getFileById(tmp).setTrashed(true);
      var lineas = texto.split('\n'); // quita título y cabecera
      var corte = 0;
      lineas.forEach(function (l, i) { if (/(Grabado|Escrito) el/.test(l)) corte = i + 1; });
      texto = lineas.slice(corte).join('\n').trim();
      h.getRange(fila, 16).setValue(texto.slice(0, 49000));
    } catch (e) { texto = ''; }
  }
  return { ok: true, numero: Number(v[0]), titulo: String(v[1]), anio: String(v[3]), lugar: String(v[4]),
    etapa: String(v[5]), estado: String(v[13]), texto: texto };
}

function Drive_convertir_(blob) {
  var meta = { name: 'tmp-papa-libro', mimeType: 'application/vnd.google-apps.document' };
  var limite = '-------papalibro';
  var cuerpo = Utilities.newBlob('--' + limite + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify(meta) + '\r\n--' + limite + '\r\nContent-Type: ' + blob.getContentType() + '\r\n\r\n').getBytes()
    .concat(blob.getBytes()).concat(Utilities.newBlob('\r\n--' + limite + '--').getBytes());
  var r = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
    method: 'post', contentType: 'multipart/related; boundary=' + limite, payload: cuerpo,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true
  });
  return JSON.parse(r.getContentText()).id;
}

/** Audio de un recuerdo en base64 (para escucharlo en la app). */
function oir_(numero) {
  var pref = ('00' + Number(numero)).slice(-3) + ' - ';
  var it = carpeta_().getFiles();
  while (it.hasNext()) {
    var f = it.next();
    if (f.getName().indexOf(pref) === 0 && /\.mp3$/i.test(f.getName())) {
      return { ok: true, audio: Utilities.base64Encode(f.getBlob().getBytes()) };
    }
  }
  return { ok: false, error: 'No encuentro el audio' };
}

function limpiar_(s, max) {
  return String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function raiz_() {
  var id = props_().getProperty('FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  var it = DriveApp.getFoldersByName(NOMBRE_CARPETA);
  var f = it.hasNext() ? it.next() : DriveApp.createFolder(NOMBRE_CARPETA);
  props_().setProperty('FOLDER_ID', f.getId());
  return f;
}

/** Subcarpeta del usuario actual dentro de "Papa Libro". */
function carpeta_() {
  var id = props_().getProperty(clave_('CARPETA_ID'));
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  var raiz = raiz_(), it = raiz.getFoldersByName(USUARIO_);
  var f = it.hasNext() ? it.next() : raiz.createFolder(USUARIO_);
  props_().setProperty(clave_('CARPETA_ID'), f.getId());
  return f;
}

/** Programa una ejecución única de procesarPendientes dentro de `seg` segundos. */
function programar_(seg) {
  var ya = ScriptApp.getProjectTriggers().some(function (t) {
    return t.getHandlerFunction() === 'procesarPendientes' && !esHorario_(t);
  });
  if (!ya) ScriptApp.newTrigger('procesarPendientes').timeBased().after(seg * 1000).create();
}

function esHorario_(t) {
  return props_().getProperty('TRIGGER_HORARIO') === t.getUniqueId();
}

/** Transcribe los audios pendientes y crea el Word de cada uno. */
function procesarPendientes() {
  // Borra los disparadores de una sola vez ya usados (deja el horario de respaldo).
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'procesarPendientes' && !esHorario_(t)) ScriptApp.deleteTrigger(t);
  });

  var todas = props_().getProperties();
  var inicio = Date.now();
  Object.keys(todas).forEach(function (k) {
    if (k.indexOf('pend_') !== 0) return;
    if (Date.now() - inicio > 4 * 60 * 1000) return; // margen para el límite de 6 min
    var meta = JSON.parse(todas[k]);
    usar_(meta.usuario);
    try {
      var audio = DriveApp.getFileById(meta.audioId);
      var texto = transcribir_(audio.getBlob());
      var url = crearWord_(meta, texto);
      marcarIndice_(meta.numero, url, 'Transcrito', texto);
      props_().deleteProperty(k);
    } catch (err) {
      meta.intentos++;
      meta.ultimoError = String(err && err.message || err).slice(0, 300);
      if (meta.intentos >= 5) {
        var u = crearWord_(meta, '[No se pudo transcribir automáticamente: ' + meta.ultimoError +
          ']\n\nEl audio está guardado en la misma carpeta.');
        marcarIndice_(meta.numero, u, 'Error de transcripción: ' + meta.ultimoError);
        props_().deleteProperty(k);
      } else {
        props_().setProperty(k, JSON.stringify(meta));
      }
    }
  });
}

function transcribir_(blob) {
  var key = props_().getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('Falta GEMINI_API_KEY en las propiedades del script');
  var modelo = props_().getProperty('GEMINI_MODEL') || 'gemini-flash-latest';
  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + modelo + ':generateContent';
  var cuerpo = {
    contents: [{
      parts: [
        { text: 'Transcribe literalmente este audio en español. Es una persona mayor contando un recuerdo de su vida. ' +
                'Respeta sus palabras y expresiones; corrige solo la puntuación. Separa en párrafos cuando cambie de idea. ' +
                'No resumas, no añadas títulos ni comentarios. Si algo es inaudible escribe [inaudible].' },
        { inline_data: { mime_type: 'audio/mp3', data: Utilities.base64Encode(blob.getBytes()) } }
      ]
    }],
    generationConfig: { temperature: 0 }
  };
  var r = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(cuerpo),
    headers: { 'x-goog-api-key': key }, muteHttpExceptions: true
  });
  if (r.getResponseCode() !== 200) throw new Error('Gemini ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 200));
  var j = JSON.parse(r.getContentText());
  var partes = (((j.candidates || [])[0] || {}).content || {}).parts || [];
  var texto = partes.map(function (p) { return p.text || ''; }).join('').trim();
  if (!texto) throw new Error('Transcripción vacía');
  return texto;
}

function crearWord_(meta, texto) {
  var carpeta = carpeta_();
  var doc = DocumentApp.create(meta.base);
  var body = doc.getBody();
  body.appendParagraph(meta.titulo).setHeading(DocumentApp.ParagraphHeading.TITLE);
  var fecha = Utilities.formatDate(new Date(meta.fecha), Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm');
  var min = Math.floor(meta.duracion / 60), s = Math.round(meta.duracion % 60);
  var datos = [];
  if (meta.edad) datos.push('Edad: ' + meta.edad + ' años');
  if (meta.anio) datos.push('Año: ' + meta.anio);
  if (meta.lugar) datos.push('Lugar: ' + meta.lugar);
  if (meta.etapa) datos.push('Tema: ' + meta.etapa);
  body.appendParagraph(datos.join('  ·  ')).setItalic(true);
  if (meta.personas) body.appendParagraph('Personas: ' + meta.personas).setItalic(true);
  var extra = meta.escrito ? ['Escrito el ' + fecha] : ['Grabado el ' + fecha, 'Duración: ' + min + ' min ' + s + ' s'];
  if (meta.continuaDe) extra.push('Continuación del recuerdo nº ' + meta.continuaDe);
  if (meta.continua) extra.push('La historia continúa en otro recuerdo');
  body.appendParagraph(extra.join('  ·  ')).setItalic(true);
  body.appendParagraph('');
  texto.split(/\n\s*\n|\n/).forEach(function (p) {
    if (p.trim()) body.appendParagraph(p.trim()).setItalic(false);
  });
  var primero = body.getChild(0);
  if (primero.getType() === DocumentApp.ElementType.PARAGRAPH && !primero.asParagraph().getText()) {
    body.removeChild(primero);
  }
  doc.saveAndClose();

  var url = 'https://www.googleapis.com/drive/v3/files/' + doc.getId() +
    '/export?mimeType=application%2Fvnd.openxmlformats-officedocument.wordprocessingml.document';
  var r = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('Export Word ' + r.getResponseCode());
  var word = carpeta.createFile(r.getBlob().setName(meta.base + '.docx'));
  DriveApp.getFileById(doc.getId()).setTrashed(true);
  return word.getUrl();
}

/**
 * Ejecutar UNA vez a mano tras pegar el código: pide los permisos,
 * crea la carpeta y un disparador horario de respaldo.
 */
function instalar() {
  var f = raiz_();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'procesarPendientes') ScriptApp.deleteTrigger(t);
  });
  var t = ScriptApp.newTrigger('procesarPendientes').timeBased().everyHours(1).create();
  props_().setProperty('TRIGGER_HORARIO', t.getUniqueId());
  UrlFetchApp.fetch('https://www.google.com', { muteHttpExceptions: true }); // fuerza el permiso de conexión externa
  Logger.log('Carpeta lista: ' + f.getUrl());
  Logger.log('Gemini configurado: ' + (props_().getProperty('GEMINI_API_KEY') ? 'sí' : 'NO — añade GEMINI_API_KEY'));
}

/** Comprobación rápida de la clave y el modelo de Gemini (ejecutar a mano). */
function probarGemini() {
  var key = props_().getProperty('GEMINI_API_KEY');
  var modelo = props_().getProperty('GEMINI_MODEL') || 'gemini-flash-latest';
  var r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + modelo + ':generateContent', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { 'x-goog-api-key': key },
    payload: JSON.stringify({ contents: [{ parts: [{ text: 'Responde solo: OK' }] }] })
  });
  Logger.log(modelo + ' → HTTP ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 300));
}
