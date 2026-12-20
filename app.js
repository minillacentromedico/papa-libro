(function () {
  'use strict';
  var CFG = window.PAPA_LIBRO || {};
  // La dirección del servidor puede venir en el enlace (?s=ID de la implementación de Apps Script)
  // y se guarda en el móvil; así no tiene que estar escrita en el repositorio.
  (function () {
    var qs = new URLSearchParams(location.search), sid = qs.get('s');
    if (sid && /^[\w-]{20,}$/.test(sid)) localStorage.setItem('papalibro_s', sid);
    var guardado = localStorage.getItem('papalibro_s');
    if (guardado) CFG.URL_SERVIDOR = 'https://script.google.com/macros/s/' + guardado + '/exec';
  })();
  var MAX_SEG = (CFG.MAX_MINUTOS || 15) * 60;
  var RATE = 16000, KBPS = 32;
  var $ = function (id) { return document.getElementById(id); };

  // Clave opcional: llega en el enlace (?k=...) y se recuerda en el móvil.
  var q = new URLSearchParams(location.search);
  if (q.get('k')) localStorage.setItem('papalibro_k', q.get('k'));
  if (q.get('u')) localStorage.setItem('papalibro_u', q.get('u'));
  if (q.get('k') || q.get('u') || q.get('s')) history.replaceState(null, '', location.pathname);
  var CLAVE = localStorage.getItem('papalibro_k') || '';
  var USUARIO = localStorage.getItem('papalibro_u') || 'Papa';

  // ---------- Navegación ----------
  function ir(id) {
    document.querySelectorAll('.paso').forEach(function (s) { s.classList.toggle('activo', s.id === id); });
    window.scrollTo(0, 0);
    if (id === 'p-grabar') pintarResumen($('resumen'));
    var inp = document.querySelector('#' + id + ' input');
    if (inp) setTimeout(function () { inp.focus(); }, 50);
  }
  document.querySelectorAll('[data-sig]').forEach(function (b) {
    b.addEventListener('click', function () {
      var req = b.getAttribute('data-req');
      if (req && !$(req).value.trim()) { $(req).focus(); return; }
      var vaciar = b.getAttribute('data-vaciar');
      if (vaciar) { $(vaciar).value = ''; marcarDecada(null); }
      ir(b.getAttribute('data-sig'));
    });
  });
  ['anio', 'lugar', 'titulo'].forEach(function (id) {
    $(id).addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { var b = document.querySelector('#p-' + id + ' .grande'); if (b) b.click(); }
    });
  });

  // Décadas a un toque
  for (var dec = 1930; dec <= 2020; dec += 10) {
    (function (dec) {
      var b = document.createElement('button');
      b.textContent = 'Años ' + String(dec).slice(2);
      b.addEventListener('click', function () { $('anio').value = 'Años ' + String(dec).slice(2) + ' (' + dec + 's)'; marcarDecada(b); });
      $('decadas').appendChild(b);
    })(dec);
  }
  function marcarDecada(sel) { document.querySelectorAll('#decadas button').forEach(function (x) { x.classList.toggle('sel', x === sel); }); }
  $('anio').addEventListener('input', function () { marcarDecada(null); });

  // Etapa a un toque: avanza sola
  document.querySelectorAll('#etapas button').forEach(function (b) {
    b.addEventListener('click', function () {
      $('etapa').value = b.getAttribute('data-etapa');
      document.querySelectorAll('#etapas button').forEach(function (x) { x.classList.toggle('sel', x === b); });
      setTimeout(function () { ir('p-titulo'); }, 200);
    });
  });

  var continuaDe = null, ultimo = null;

  function datos() {
    return {
      edad: '', anio: $('anio').value.trim(), lugar: $('lugar').value.trim(),
      etapa: $('etapa').value, personas: '', titulo: $('titulo').value.trim()
    };
  }
  function pintarResumen(el) {
    var d = datos();
    el.textContent = '';
    var filas = [['Título', d.titulo]];
    if (d.anio) filas.push(['Año', d.anio]);
    filas.push(['Lugar', d.lugar]);
    if (d.etapa) filas.push(['Tema', d.etapa]);
    filas.forEach(function (p) {
      var linea = document.createElement('div');
      var b = document.createElement('b'); b.textContent = p[0] + ': ';
      linea.appendChild(b); linea.appendChild(document.createTextNode(p[1]));
      el.appendChild(linea);
    });
  }

  // ---------- Dictado de campos (si el navegador lo permite) ----------
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  document.querySelectorAll('.dictar').forEach(function (b) {
    if (!SR) { b.hidden = true; return; }
    b.addEventListener('click', function () {
      var campo = $(b.getAttribute('data-para'));
      var r = new SR(); r.lang = 'es-ES'; r.interimResults = false; r.maxAlternatives = 1;
      b.classList.add('oyendo');
      r.onresult = function (e) {
        var t = e.results[0][0].transcript.trim();
        if (campo.id === 'anio') { var m2 = t.match(/\d{4}/); t = m2 ? m2[0] : t; }
        else t = t.charAt(0).toUpperCase() + t.slice(1);
        campo.value = t;
      };
      r.onend = r.onerror = function () { b.classList.remove('oyendo'); };
      try { r.start(); } catch (e) { b.classList.remove('oyendo'); }
    });
  });

  // ---------- Grabación (MP3 16 kHz mono, codificado en el propio móvil) ----------
  var ctx, stream, nodo, fuente, enc, trozos = [], segs = 0, estado = 'parado', reloj, wake, mp3Blob, resto = new Float32Array(0);

  function fmt(s) { s = Math.floor(s); return ('0' + Math.floor(s / 60)).slice(-2) + ':' + ('0' + (s % 60)).slice(-2); }
  function pintarTiempo() {
    $('tiempo').textContent = fmt(segs);
    var r = MAX_SEG - segs;
    $('restante').textContent = r <= 60 ? 'Queda menos de 1 minuto' : 'Quedan ' + Math.ceil(r / 60) + ' minutos';
  }

  function diezmar(input, inRate) {
    // Une con lo sobrante del bloque anterior y baja a 16 kHz promediando.
    var buf = new Float32Array(resto.length + input.length);
    buf.set(resto); buf.set(input, resto.length);
    var ratio = inRate / RATE, nOut = Math.floor(buf.length / ratio), out = new Int16Array(nOut);
    for (var i = 0; i < nOut; i++) {
      var a = Math.floor(i * ratio), b = Math.floor((i + 1) * ratio), s = 0;
      for (var j = a; j < b; j++) s += buf[j];
      s = s / (b - a || 1);
      s = Math.max(-1, Math.min(1, s));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    resto = buf.slice(Math.floor(nOut * ratio));
    return out;
  }

  async function empezar() {
    $('err-grabar').textContent = '';
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      $('err-grabar').textContent = 'No puedo usar el micrófono. Pulsa “Permitir” cuando el teléfono lo pregunte, o revisa los permisos del navegador.';
      return;
    }
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    await ctx.resume();
    fuente = ctx.createMediaStreamSource(stream);
    nodo = ctx.createScriptProcessor(4096, 1, 1);
    enc = new lamejs.Mp3Encoder(1, RATE, KBPS);
    trozos = []; segs = 0; resto = new Float32Array(0);
    nodo.onaudioprocess = function (e) {
      if (estado !== 'grabando') return;
      var entrada = e.inputBuffer.getChannelData(0);
      var pcm = diezmar(entrada, ctx.sampleRate);
      for (var i = 0; i < pcm.length; i += 1152) {
        var mp3 = enc.encodeBuffer(pcm.subarray(i, i + 1152));
        if (mp3.length) trozos.push(new Uint8Array(mp3));
      }
      segs += entrada.length / ctx.sampleRate;
      if (segs >= MAX_SEG) terminar();
    };
    fuente.connect(nodo); nodo.connect(ctx.destination);
    estado = 'grabando';
    reloj = setInterval(pintarTiempo, 250);
    pedirWake();
    $('mic').className = 'mic grabando'; $('mic').innerHTML = 'Grabando…';
    $('controles').hidden = false; $('volver-grabar').hidden = true; $('aviso-grabar').hidden = false;
  }

  function pausar() {
    if (estado === 'grabando') { estado = 'pausa'; $('pausa').textContent = 'Continuar'; $('mic').className = 'mic pausa'; $('mic').innerHTML = 'En pausa'; }
    else if (estado === 'pausa') { estado = 'grabando'; $('pausa').textContent = 'Pausa'; $('mic').className = 'mic grabando'; $('mic').innerHTML = 'Grabando…'; }
  }

  function terminar() {
    if (estado === 'parado') return;
    estado = 'parado';
    clearInterval(reloj); pintarTiempo();
    var fin = enc.flush(); if (fin.length) trozos.push(new Uint8Array(fin));
    try { fuente.disconnect(); nodo.disconnect(); } catch (e) {}
    stream.getTracks().forEach(function (t) { t.stop(); });
    ctx.close();
    soltarWake();
    if (segs < 3) { reiniciarGrabador(); $('err-grabar').textContent = 'La grabación ha sido demasiado corta. Prueba otra vez.'; return; }
    mp3Blob = new Blob(trozos, { type: 'audio/mpeg' });
    $('reproductor').src = URL.createObjectURL(mp3Blob);
    pintarResumen($('resumen2'));
    var linea = document.createElement('div'); var b = document.createElement('b');
    b.textContent = 'Duración: '; linea.appendChild(b); linea.appendChild(document.createTextNode(fmt(segs)));
    $('resumen2').appendChild(linea);
    ir('p-revisar');
  }

  function reiniciarGrabador() {
    $('mic').className = 'mic'; $('mic').innerHTML = 'Pulsa<br>para empezar<br>a contar';
    $('controles').hidden = true; $('volver-grabar').hidden = false; $('pausa').textContent = 'Pausa';
    segs = 0; pintarTiempo();
  }

  async function pedirWake() { try { if ('wakeLock' in navigator) wake = await navigator.wakeLock.request('screen'); } catch (e) {} }
  function soltarWake() { try { if (wake) wake.release(); } catch (e) {} wake = null; }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && estado !== 'parado') pedirWake(); });

  $('mic').addEventListener('click', function () { if (estado === 'parado') empezar(); else pausar(); });
  $('pausa').addEventListener('click', pausar);
  $('terminar').addEventListener('click', terminar);
  $('repetir').addEventListener('click', function () { mp3Blob = null; reiniciarGrabador(); ir('p-grabar'); });
  window.addEventListener('beforeunload', function (e) { if (estado !== 'parado' || mp3Blob) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- Envío ----------
  function enviar() {
    $('err-enviar').textContent = ''; $('reintentar').hidden = true; $('progreso').style.width = '5%';
    ir('p-enviando');
    var fr = new FileReader();
    fr.onload = function () {
      var d = datos();
      var cuerpo = {
        tipo: 'audio', clave: CLAVE, edad: d.edad, anio: d.anio, lugar: d.lugar, etapa: d.etapa,
        personas: d.personas, titulo: d.titulo, duracion: Math.round(segs),
        continua: $('continua').checked, continuaDe: continuaDe,
        audio: String(fr.result).split(',')[1]
      };
      post(cuerpo, function (p) { $('progreso').style.width = (5 + 85 * p) + '%'; }, function (r) {
        if (r.ok) {
          $('progreso').style.width = '100%';
          ultimo = { numero: r.numero, nombre: r.nombre, titulo: d.titulo, fotos: 0 };
          $('hecho-nombre').textContent = 'Recuerdo nº ' + r.numero + ': ' + d.titulo;
          $('hecho-word').textContent = 'La transcripción en Word aparecerá en unos minutos.';
          $('foto-estado').textContent = '';
          mp3Blob = null;
          ir('p-hecho');
        } else fallo(r.error);
      });
    };
    fr.readAsDataURL(mp3Blob);
  }
  // Envío con fetch "simple" (sin cabeceras ni eventos de subida) para que el navegador
  // no haga una petición previa OPTIONS, que Apps Script no admite.
  function post(obj, onProg, onFin) {
    obj.usuario = USUARIO;
    var cuerpo = JSON.stringify(obj), p = 0.05, t = null;
    if (onProg) {
      var paso = 1.5 / Math.max(3, cuerpo.length / 150000); // barra estimada según tamaño
      t = setInterval(function () { p = Math.min(0.95, p + paso * (1 - p) * 0.3); onProg(p); }, 400);
    }
    fetch(CFG.URL_SERVIDOR, { method: 'POST', body: cuerpo, redirect: 'follow' })
      .then(function (r) { return r.text(); })
      .then(function (txt) {
        if (t) clearInterval(t);
        var r; try { r = JSON.parse(txt); } catch (e) { r = { ok: false, error: 'Respuesta no válida del servidor' }; }
        onFin(r);
      })
      .catch(function () { if (t) clearInterval(t); onFin({ ok: false, error: 'No hay conexión a internet' }); });
  }


  // Seguir la misma historia: mismos datos, nueva grabación enlazada
  $('seguir').addEventListener('click', function () {
    if (!ultimo) return;
    continuaDe = ultimo.numero;
    var base = ultimo.titulo.replace(/ \(continuación.*\)$/, '');
    $('titulo').value = base + ' (continuación)';
    $('continua').checked = false;
    reiniciarGrabador(); irAContar();
  });

  // Fotos opcionales (en Android el selector incluye Google Fotos). Se reducen en el móvil.
  function fotoEstado(t) { $('foto-estado').textContent = t; $('foto-estado2').textContent = t; }
  function reducir(f, cb) {
    var img = new Image();
    img.onload = function () {
      var max = 1600, w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, max / Math.max(w, h));
      var c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      cb(c.toDataURL('image/jpeg', 0.85).split(',')[1]);
    };
    img.onerror = function () { URL.revokeObjectURL(img.src); cb(null); };
    img.src = URL.createObjectURL(f);
  }
  $('foto').addEventListener('change', function () {
    var lista = Array.prototype.slice.call(this.files || []); this.value = '';
    if (!lista.length || !ultimo) return;
    var destino = ultimo, hechas = 0, fallos = 0;
    (function siguiente(i) {
      if (i >= lista.length) {
        fotoEstado(hechas ? (hechas === 1 ? '1 foto guardada' : hechas + ' fotos guardadas') + ' en «' + destino.titulo + '».' + (fallos ? ' ' + fallos + ' no se pudieron guardar.' : '') : 'No se pudo guardar ninguna foto.');
        return;
      }
      fotoEstado('Enviando foto ' + (i + 1) + ' de ' + lista.length + '…');
      reducir(lista[i], function (b64) {
        if (!b64) { fallos++; return siguiente(i + 1); }
        post({ tipo: 'foto', clave: CLAVE, numero: destino.numero, nombre: destino.nombre, imagen: b64 }, null, function (r) {
          if (r.ok) hechas++; else fallos++;
          siguiente(i + 1);
        });
      });
    })(0);
  });

  // Consultar los capítulos ya grabados
  var capActual = null;
  $('ir-libro').addEventListener('click', function () {
    ir('p-libro');
    var cont = $('lista-libro'); cont.innerHTML = '<p class="nota">Cargando…</p>';
    post({ tipo: 'lista', clave: CLAVE }, null, function (r) {
      cont.textContent = '';
      if (!r.ok) { var e = document.createElement('p'); e.className = 'error'; e.textContent = 'No se pudo cargar: ' + (r.error || 'error'); cont.appendChild(e); return; }
      if (!r.recuerdos.length) { cont.innerHTML = '<p class="nota">Todavía no hay recuerdos grabados.</p>'; return; }
      r.recuerdos.slice().reverse().forEach(function (x) {
        var b = document.createElement('button');
        b.textContent = x.numero + '. ' + x.titulo;
        var sm = document.createElement('small');
        sm.textContent = [x.anio, x.lugar, x.etapa].filter(Boolean).join(' · ');
        b.appendChild(sm);
        b.addEventListener('click', function () { abrirCapitulo(x); });
        cont.appendChild(b);
      });
    });
  });

  function abrirCapitulo(x) {
    capActual = x;
    $('cap-titulo').textContent = x.titulo;
    $('cap-datos').textContent = ['Recuerdo nº ' + x.numero, x.anio, x.lugar, x.etapa, x.fecha ? 'grabado el ' + x.fecha : ''].filter(Boolean).join(' · ');
    $('cap-audio').hidden = true; $('cap-audio').removeAttribute('src');
    $('cap-oir').hidden = x.estado === 'Escrito'; $('cap-oir').disabled = false; $('cap-oir').textContent = '▶ Escuchar';
    var t = $('cap-texto'); t.innerHTML = '<p class="nota">Cargando el texto…</p>';
    ir('p-capitulo');
    post({ tipo: 'ver', clave: CLAVE, numero: x.numero }, null, function (r) {
      if (capActual !== x) return;
      t.textContent = '';
      if (!r.ok) { t.innerHTML = '<p class="error"></p>'; t.firstChild.textContent = r.error || 'No se pudo cargar el texto.'; return; }
      if (!r.texto) {
        var n = document.createElement('p'); n.className = 'nota';
        n.textContent = /Transcribiendo/.test(r.estado) ? 'La transcripción todavía se está preparando. Vuelve en unos minutos.' : 'Este recuerdo no tiene texto.';
        t.appendChild(n); return;
      }
      r.texto.split(/\n+/).forEach(function (par) {
        if (!par.trim()) return;
        var p = document.createElement('p'); p.textContent = par.trim(); t.appendChild(p);
      });
    });
  }

  $('cap-oir').addEventListener('click', function () {
    var x = capActual; if (!x) return;
    var b = $('cap-oir'); b.disabled = true; b.textContent = 'Cargando el audio…';
    post({ tipo: 'oir', clave: CLAVE, numero: x.numero }, null, function (r) {
      if (capActual !== x) return;
      if (!r.ok) { b.disabled = false; b.textContent = '▶ Escuchar (reintentar)'; return; }
      var bytes = atob(r.audio), arr = new Uint8Array(bytes.length);
      for (var i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
      var a = $('cap-audio');
      a.src = URL.createObjectURL(new Blob([arr], { type: 'audio/mpeg' }));
      a.hidden = false; b.hidden = true;
      a.play().catch(function () {});
    });
  });

  // Añadir fotos más tarde a un recuerdo ya grabado
  $('ir-fotos').addEventListener('click', function () {
    ir('p-fotos'); fotoEstado('');
    var cont = $('lista-recuerdos'); cont.innerHTML = '<p class="nota">Cargando…</p>';
    post({ tipo: 'lista', clave: CLAVE }, null, function (r) {
      cont.textContent = '';
      if (!r.ok) { cont.innerHTML = '<p class="error"></p>'; cont.firstChild.textContent = 'No se pudo cargar la lista: ' + (r.error || 'error'); return; }
      if (!r.recuerdos.length) { cont.innerHTML = '<p class="nota">Todavía no hay recuerdos grabados.</p>'; return; }
      r.recuerdos.forEach(function (x) {
        var b = document.createElement('button');
        b.textContent = x.numero + '. ' + x.titulo;
        var sm = document.createElement('small'); sm.textContent = [x.anio, x.lugar].filter(Boolean).join(' · ');
        b.appendChild(sm);
        b.addEventListener('click', function () { ultimo = { numero: x.numero, nombre: x.nombre, titulo: x.titulo }; $('foto').click(); });
        cont.appendChild(b);
      });
    });
  });

  // Recuerdo escrito o pegado en lugar de grabado
  var modoTexto = false;
  // Al empezar se elige cómo contar el recuerdo
  var modo = 'hablar';
  $('modo-hablar').addEventListener('click', function () { modo = 'hablar'; ir('p-anio'); });
  $('modo-escribir').addEventListener('click', function () { modo = 'escribir'; ir('p-anio'); });
  function irAContar() {
    if (modo === 'escribir') { pintarResumen($('resumen3')); ir('p-escribir'); }
    else ir('p-grabar');
  }
  $('titulo-sig').addEventListener('click', function () {
    if (!$('titulo').value.trim()) { $('titulo').focus(); return; }
    irAContar();
  });
  function enviarTexto() {
    var txt = $('texto-escrito').value.trim();
    if (!txt) { $('texto-escrito').focus(); return; }
    modoTexto = true;
    $('err-enviar').textContent = ''; $('reintentar').hidden = true; $('pedir-clave').hidden = true; $('progreso').style.width = '5%';
    ir('p-enviando');
    var d = datos();
    post({ tipo: 'texto', clave: CLAVE, edad: d.edad, anio: d.anio, lugar: d.lugar, etapa: d.etapa, personas: d.personas,
      titulo: d.titulo, continua: $('continua2').checked, continuaDe: continuaDe, texto: txt },
      function (p) { $('progreso').style.width = (5 + 85 * p) + '%'; },
      function (r) {
        if (r.ok) {
          $('progreso').style.width = '100%';
          ultimo = { numero: r.numero, nombre: r.nombre, titulo: d.titulo, fotos: 0 };
          $('hecho-nombre').textContent = 'Recuerdo nº ' + r.numero + ': ' + d.titulo;
          $('hecho-word').textContent = 'El Word ya está guardado en el Drive.';
          $('foto-estado').textContent = '';
          $('texto-escrito').value = ''; $('continua2').checked = false;
          ir('p-hecho');
        } else fallo(r.error);
      });
  }
  $('enviar-texto').addEventListener('click', enviarTexto);

  function fallo(msg) {
    var esClave = msg === 'Clave incorrecta';
    $('pedir-clave').hidden = !esClave;
    if (esClave) {
      $('err-enviar').textContent = 'La clave de este móvil no es correcta. Escríbela abajo y pulsa “Intentar otra vez”. La grabación no se ha perdido.';
      $('reintentar').hidden = false;
      return;
    }
    $('err-enviar').textContent = 'No se ha podido guardar: ' + (msg || 'error desconocido') + '. La grabación sigue en el teléfono; puedes intentarlo otra vez.';
    $('reintentar').hidden = false;
  }
  $('enviar').addEventListener('click', function () { modoTexto = false; enviar(); });
  $('reintentar').addEventListener('click', function () {
    if (!$('pedir-clave').hidden) {
      var k = $('clave-manual').value.trim();
      if (!k) { $('clave-manual').focus(); return; }
      CLAVE = k; localStorage.setItem('papalibro_k', k);
    }
    if (modoTexto) enviarTexto(); else enviar();
  });
  $('otro').addEventListener('click', function () {
    ['anio', 'lugar', 'etapa', 'titulo'].forEach(function (id) { $(id).value = ''; });
    marcarDecada(null);
    document.querySelectorAll('#etapas button').forEach(function (x) { x.classList.remove('sel'); });
    $('continua').checked = false; continuaDe = null; ultimo = null;
    reiniciarGrabador(); ir('p-inicio');
  });

  if (USUARIO !== 'Papa') document.querySelector('header').textContent = 'Mi libro de recuerdos · ' + USUARIO;
  if (!CFG.URL_SERVIDOR || CFG.URL_SERVIDOR.indexOf('http') !== 0) {
    var aviso = document.createElement('p'); aviso.className = 'error';
    aviso.textContent = 'Abre la app con el enlace completo que te enviaron (falta la dirección del servidor).';
    document.querySelector('main').insertBefore(aviso, document.querySelector('main').children[1]);
  }
})();
