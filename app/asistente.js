/*
 * asistente.js
 * Interprete local (sin IA externa) de frases en espanol sobre dinero.
 * Recibe un texto y la fecha de hoy y devuelve un borrador de movimiento:
 *   { tipo, estado, fecha, monto, concepto, categoria, faltan: [] }
 * No guarda nada: la interfaz muestra el borrador y el usuario confirma.
 *
 * Funciona en el navegador (window.Asistente) y en Node (module.exports)
 * para poder probarlo con casos de ejemplo.
 */
(function (global) {
  'use strict';

  /* ---------- utilidades ---------- */

  // Quita tildes y pasa a minusculas para comparar sin errores de escritura.
  function normalizar(texto) {
    return texto.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function crearFecha(anio, mes, dia) {
    return new Date(anio, mes, dia); // fecha local, sin hora
  }

  function sumarDias(fecha, n) {
    return crearFecha(fecha.getFullYear(), fecha.getMonth(), fecha.getDate() + n);
  }

  // Fecha local en formato AAAA-MM-DD (nunca toISOString, que usa UTC).
  function aISO(fecha) {
    const m = String(fecha.getMonth() + 1).padStart(2, '0');
    const d = String(fecha.getDate()).padStart(2, '0');
    return fecha.getFullYear() + '-' + m + '-' + d;
  }

  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
    'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const DIAS_SEMANA = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];

  /* ---------- numeros escritos en palabras ---------- */

  const UNIDADES = {
    un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7,
    ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14,
    quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
    veinte: 20, veintiun: 21, veintiuno: 21, veintidos: 22, veintitres: 23,
    veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27,
    veintiocho: 28, veintinueve: 29, treinta: 30, cuarenta: 40, cincuenta: 50,
    sesenta: 60, setenta: 70, ochenta: 80, noventa: 90, cien: 100, ciento: 100,
    doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300,
    cuatrocientos: 400, cuatrocientas: 400, quinientos: 500, quinientas: 500,
    seiscientos: 600, seiscientas: 600, setecientos: 700, setecientas: 700,
    ochocientos: 800, ochocientas: 800, novecientos: 900, novecientas: 900
  };
  const MULTIPLICADORES = { mil: 1e3, millon: 1e6, millones: 1e6, palo: 1e6, palos: 1e6, lucas: 1e3, luca: 1e3 };

  // Convierte un numero con separadores ("2.000.000", "1,5") en valor.
  function leerCifra(txt) {
    if (/^\d{1,3}([.,]\d{3})+$/.test(txt)) return Number(txt.replace(/[.,]/g, ''));
    return Number(txt.replace(',', '.'));
  }

  /*
   * Busca el monto en el texto normalizado. Acepta:
   *   "2.000.000", "$350.000", "2 millones", "1,5 millones", "500 mil",
   *   "dos millones", "dos millones quinientos mil", "un millon", "800 lucas".
   * Devuelve { valor, inicio, fin } o null.
   */
  function buscarMonto(t) {
    const tokens = [];
    const re = /\$?\s?\d+(?:[.,]\d+)*|[a-z]+/g;
    let m;
    while ((m = re.exec(t)) !== null) tokens.push({ txt: m[0].replace(/[$\s]/g, ''), ini: m.index, fin: m.index + m[0].length });

    let mejor = null;
    for (let i = 0; i < tokens.length; i++) {
      let total = 0, actual = 0, usados = 0, j = i, tieneMult = false, tieneNumero = false;
      while (j < tokens.length) {
        const tk = tokens[j].txt;
        if (/^\d/.test(tk)) {
          if (tieneNumero && !tieneMult) break; // dos cifras seguidas: no es un monto
          actual += leerCifra(tk); tieneNumero = true;
        } else if (tk in UNIDADES) {
          actual += UNIDADES[tk]; tieneNumero = true;
        } else if (tk in MULTIPLICADORES && tieneNumero) {
          const mult = MULTIPLICADORES[tk];
          if (mult === 1e6) { total += (actual || 1) * mult; actual = 0; }
          else { total += (actual || 1) * mult; actual = 0; }
          tieneMult = true;
        } else if (tk === 'y' && tieneNumero) {
          // "treinta y cinco": se ignora la conjuncion
        } else break;
        usados++; j++;
      }
      const valor = total + actual;
      // Un monto debe tener multiplicador o ser una cifra de 4+ digitos (evita confundir el "25" de una fecha).
      const cifraLarga = /^\d/.test(tokens[i].txt) && leerCifra(tokens[i].txt) >= 1000;
      if (usados && valor > 0 && (tieneMult || cifraLarga)) {
        const cand = { valor: Math.round(valor), inicio: tokens[i].ini, fin: tokens[i + usados - 1].fin };
        if (!mejor || cand.valor > mejor.valor) mejor = cand;
        i += usados - 1;
      }
    }
    return mejor;
  }

  /* ---------- fechas ---------- */

  /*
   * Busca la fecha en el texto normalizado, relativa a "hoy".
   * Devuelve { fecha: Date, inicio, fin, explicita } ; si no hay, usa hoy.
   */
  function buscarFecha(t, hoy, esFuturo) {
    let m;
    if ((m = /pasado\s+manana/.exec(t))) return { fecha: sumarDias(hoy, 2), inicio: m.index, fin: m.index + m[0].length, explicita: true };
    if ((m = /\bmanana\b/.exec(t))) return { fecha: sumarDias(hoy, 1), inicio: m.index, fin: m.index + m[0].length, explicita: true };
    if ((m = /\banteayer\b/.exec(t))) return { fecha: sumarDias(hoy, -2), inicio: m.index, fin: m.index + m[0].length, explicita: true };
    if ((m = /\bayer\b/.exec(t))) return { fecha: sumarDias(hoy, -1), inicio: m.index, fin: m.index + m[0].length, explicita: true };

    // "25 de diciembre", "el 3 de enero de 2027"
    const reMes = new RegExp('(?:el\\s+)?(\\d{1,2})\\s+de\\s+(' + MESES.join('|') + ')(?:\\s+(?:de|del)\\s+(\\d{4}))?');
    if ((m = reMes.exec(t))) {
      const dia = Number(m[1]), mes = MESES.indexOf(m[2]);
      let anio = m[3] ? Number(m[3]) : hoy.getFullYear();
      let f = crearFecha(anio, mes, dia);
      // Sin ano explicito y ya paso hace mas de 2 meses: se entiende el ano siguiente.
      if (!m[3] && f < sumarDias(hoy, -60)) f = crearFecha(anio + 1, mes, dia);
      return { fecha: f, inicio: m.index, fin: m.index + m[0].length, explicita: true };
    }

    // "25/12" o "25/12/2026"
    if ((m = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(t))) {
      let anio = m[3] ? Number(m[3].length === 2 ? '20' + m[3] : m[3]) : hoy.getFullYear();
      return { fecha: crearFecha(anio, Number(m[2]) - 1, Number(m[1])), inicio: m.index, fin: m.index + m[0].length, explicita: true };
    }

    // "el viernes", "este lunes", "el proximo martes"
    const reDia = new RegExp('(?:el|este|el\\s+proximo|proximo)\\s+(' + DIAS_SEMANA.join('|') + ')');
    if ((m = reDia.exec(t))) {
      const objetivo = DIAS_SEMANA.indexOf(m[1]);
      let dif = (objetivo - hoy.getDay() + 7) % 7;
      if (!esFuturo && dif !== 0) dif -= 7; // "el lunes me pagaron": el lunes pasado
      if (esFuturo && dif === 0) dif = 7;
      return { fecha: sumarDias(hoy, dif), inicio: m.index, fin: m.index + m[0].length, explicita: true };
    }

    // "el 25" (dia del mes actual; si ya paso y es futuro, el mes siguiente)
    if ((m = /\b(?:el|para el|hasta el)\s+(\d{1,2})\b(?!\s*(?:mil|millon|millones|lucas|palos))/.exec(t))) {
      const dia = Number(m[1]);
      if (dia >= 1 && dia <= 31) {
        let f = crearFecha(hoy.getFullYear(), hoy.getMonth(), dia);
        if (esFuturo && f < hoy) f = crearFecha(hoy.getFullYear(), hoy.getMonth() + 1, dia);
        return { fecha: f, inicio: m.index, fin: m.index + m[0].length, explicita: true };
      }
    }

    if ((m = /\bhoy\b/.exec(t))) return { fecha: hoy, inicio: m.index, fin: m.index + m[0].length, explicita: true };
    return { fecha: hoy, inicio: -1, fin: -1, explicita: false };
  }

  /* ---------- tipo y estado ---------- */

  const INGRESO_PASADO = /\b(recibi|me (?:pagaron|consignaron|depositaron|giraron|transfirieron|abonaron)|cobre|me entro|entraron|ingresaron|gane)\b/;
  const INGRESO_FUTURO = /\b(me (?:pagan|van a pagar|consignan|deben|depositan)|voy a recibir|recibo|cobro|me llega|llega el pago)\b/;
  const GASTO_PASADO = /\b(pague|gaste|compre|aboné|abone|transferi|consigne|me cobraron|se fue)\b/;
  const GASTO_FUTURO = /\b(debo pagar|tengo que pagar|hay que pagar|voy a pagar|pago el|vence|se vence|toca pagar|cuota)\b/;

  /* ---------- categorias ---------- */

  /*
   * Lista unica de categorias (la usa tambien la interfaz).
   * Cada regla dice que palabras (texto sin tildes) la identifican.
   * El orden importa: gana la primera regla que coincide con el tipo.
   */
  const REGLAS_CATEGORIA = [
    // Ingresos
    { tipo: 'Ingreso', categoria: 'Salario noticiero', re: /salario|sueldo|nomina|quincena|noticiero/ },
    { tipo: 'Ingreso', categoria: 'Participación en radio', re: /participacion|utilidades|dividendo|socio|emisora|radio/ },
    { tipo: 'Ingreso', categoria: 'Cuñas radiales', re: /cuna|jingle/ },
    { tipo: 'Ingreso', categoria: 'Publicidad y pautas', re: /publicidad|pauta|anuncio|aviso|comercial|mencion|banner|publicacion|post/ },
    { tipo: 'Ingreso', categoria: 'Patrocinios', re: /patrocin|auspicio/ },
    { tipo: 'Ingreso', categoria: 'Eventos', re: /evento|feria|festival|concierto|cabalgata|fiesta|reinado|coleo/ },
    { tipo: 'Ingreso', categoria: 'Presentaciones', re: /presentacion|presentar|animacion|animar|conduccion|maestro de ceremonia|locucion|perifoneo/ },
    { tipo: 'Ingreso', categoria: 'Arriendos recibidos', re: /arriendo|alquiler|renta|canon/ },
    { tipo: 'Ingreso', categoria: 'Honorarios y asesorías', re: /honorario|asesoria|consultoria|capacitacion|taller|clase|conferencia/ },
    { tipo: 'Ingreso', categoria: 'Ventas', re: /venta|vendi/ },
    { tipo: 'Ingreso', categoria: 'Rendimientos e intereses', re: /interes|rendimiento|cdt/ },
    { tipo: 'Ingreso', categoria: 'Préstamos recibidos', re: /prestamo|me prestaron|me devolvieron|devolucion|reintegro/ },
    // Gastos
    { tipo: 'Gasto', categoria: 'Vivienda', re: /arriendo|alquiler|administracion|hipoteca|predial/ },
    { tipo: 'Gasto', categoria: 'Servicios públicos', re: /\bluz\b|agua|\bgas\b|energia|acueducto|aseo|servicios/ },
    { tipo: 'Gasto', categoria: 'Internet y telefonía', re: /internet|celular|plan|telefono|television|cable|streaming|netflix/ },
    { tipo: 'Gasto', categoria: 'Vehículo', re: /gasolina|tanqueo|acpm|taller|mecanico|llanta|aceite|soat|tecnomecanica|parqueadero|peaje|lavado/ },
    { tipo: 'Gasto', categoria: 'Transporte', re: /taxi|bus|pasaje|vuelo|tiquete|uber|mototaxi/ },
    { tipo: 'Gasto', categoria: 'Alimentación', re: /mercado|almuerzo|comida|restaurante|desayuno|cena|domicilio/ },
    { tipo: 'Gasto', categoria: 'Salud', re: /medic|droga|farmacia|eps|cita|odontolog|examen|clinica/ },
    { tipo: 'Gasto', categoria: 'Educación', re: /colegio|universidad|matricula|curso|pension escolar|utiles/ },
    { tipo: 'Gasto', categoria: 'Familia', re: /hijo|hija|mama|papa|esposa|familia|mesada|cuota alimentaria/ },
    { tipo: 'Gasto', categoria: 'Personal del medio', re: /periodista|camarografo|editor|community|pago a|nomina de|colaborador|personal/ },
    { tipo: 'Gasto', categoria: 'Equipos y producción', re: /camara|microfono|equipo|computador|portatil|dron|luces|software|licencia|hosting|dominio/ },
    { tipo: 'Gasto', categoria: 'Impuestos', re: /impuesto|dian|retencion|iva|ica|renta/ },
    { tipo: 'Gasto', categoria: 'Seguros', re: /seguro|poliza/ },
    { tipo: 'Gasto', categoria: 'Deudas y créditos', re: /tarjeta|credito|prestamo|cuota|abono/ },
    { tipo: 'Gasto', categoria: 'Ahorro e inversión', re: /ahorro|ahorre|inversion|invert|cdt/ },
    { tipo: 'Gasto', categoria: 'Ropa y cuidado personal', re: /ropa|zapatos|vestido|peluqueria|barberia|camisa/ },
    { tipo: 'Gasto', categoria: 'Entretenimiento', re: /cine|salida|paseo|viaje|vacaciones|rumba|regalo/ },
    { tipo: 'Gasto', categoria: 'Donaciones', re: /donacion|done|ayuda|ofrenda|diezmo/ }
  ];

  const CATEGORIAS = {
    Ingreso: REGLAS_CATEGORIA.filter(r => r.tipo === 'Ingreso').map(r => r.categoria).concat('Otros ingresos'),
    Gasto: REGLAS_CATEGORIA.filter(r => r.tipo === 'Gasto').map(r => r.categoria).concat('Otros gastos')
  };

  /* ---------- concepto ---------- */

  // Palabras que no aportan al concepto cuando estan al inicio o al final.
  const RUIDO = new Set(('hoy ayer manana anteayer recibi me nos pagaron pagan van a pagar pague gaste compre ' +
    'el la los las lo un una unos unas de del por para pago pagos consignaron depositaron giraron transfirieron ' +
    'debo tengo que voy cobre cobro pesos y en mi se fue vence toca hay recibo llega este proximo le al').split(' '));

  // Arma un concepto legible quitando verbos, fecha y monto del texto original.
  function armarConcepto(original, quitar) {
    let txt = original;
    // Quita de atras hacia adelante los tramos de fecha y monto.
    quitar.filter(r => r && r.inicio >= 0).sort((a, b) => b.inicio - a.inicio)
      .forEach(r => { txt = txt.slice(0, r.inicio) + ' ' + txt.slice(r.fin); });
    const palabras = txt.replace(/[.,;:!?$]/g, ' ').split(/\s+/).filter(Boolean);
    const esRuido = p => RUIDO.has(normalizar(p));
    // Quita el ruido solo al principio y al final; en medio se respeta
    // ("Presentacion en Puerto Gaitan" conserva el "en").
    while (palabras.length && esRuido(palabras[0])) palabras.shift();
    while (palabras.length && esRuido(palabras[palabras.length - 1])) palabras.pop();
    const c = palabras.join(' ');
    return c ? c.charAt(0).toUpperCase() + c.slice(1) : '';
  }

  /* ---------- funcion principal ---------- */

  /**
   * Interpreta una frase.
   * @param {string} texto  Frase escrita por el usuario.
   * @param {Date}   hoy    Fecha de referencia (la del dispositivo).
   * @returns {{tipo:string, estado:string, fecha:string, monto:number|null,
   *            concepto:string, categoria:string, faltan:string[], fechaExplicita:boolean}}
   */
  function interpretar(texto, hoy) {
    hoy = crearFecha(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
    const t = normalizar(texto);

    let tipo = null, verboFuturo = false, verboPasado = false;
    if (INGRESO_FUTURO.test(t)) { tipo = 'Ingreso'; verboFuturo = true; }
    else if (INGRESO_PASADO.test(t)) { tipo = 'Ingreso'; verboPasado = true; }
    else if (GASTO_FUTURO.test(t)) { tipo = 'Gasto'; verboFuturo = true; }
    else if (GASTO_PASADO.test(t)) { tipo = 'Gasto'; verboPasado = true; }

    // Como "normalizar" no cambia la longitud del texto (solo quita tildes
    // combinadas tras NFD), se calcula sobre una version alineada.
    const alineado = texto.normalize('NFC').split('').map(ch => normalizar(ch) || ch).join('');
    const tAl = alineado.toLowerCase();

    // Primero la fecha; luego se tapa su tramo para que el "28" de
    // "el 28, ciento veinte mil" no se sume al monto.
    const fecha = buscarFecha(tAl, hoy, verboFuturo);
    const sinFecha = fecha.inicio >= 0
      ? tAl.slice(0, fecha.inicio) + ' '.repeat(fecha.fin - fecha.inicio) + tAl.slice(fecha.fin)
      : tAl;
    const monto = buscarMonto(sinFecha);

    // Categoria por palabras clave; si no hay tipo, la categoria lo sugiere.
    let categoria = '';
    if (tipo) {
      const r = REGLAS_CATEGORIA.find(x => x.tipo === tipo && x.re.test(t));
      if (r) categoria = r.categoria;
    } else {
      // Sin verbo claro: si las palabras solo apuntan a un tipo, se deduce;
      // si apuntan a los dos (ej. "arriendo"), el asistente pregunta.
      const ing = REGLAS_CATEGORIA.find(x => x.tipo === 'Ingreso' && x.re.test(t));
      const gas = REGLAS_CATEGORIA.find(x => x.tipo === 'Gasto' && x.re.test(t));
      if (ing && !gas) { tipo = 'Ingreso'; categoria = ing.categoria; }
      else if (gas && !ing) { tipo = 'Gasto'; categoria = gas.categoria; }
    }
    if (!categoria && tipo) categoria = tipo === 'Ingreso' ? 'Otros ingresos' : 'Otros gastos';

    // Estado: pendiente si es futuro o si la fecha aun no llega.
    let estado = 'Hecho';
    if (verboFuturo || fecha.fecha > hoy) estado = 'Pendiente';
    if (verboPasado && fecha.fecha <= hoy) estado = 'Hecho';

    const faltan = [];
    if (!tipo) faltan.push('tipo');
    if (!monto) faltan.push('monto');

    return {
      tipo: tipo || '',
      estado,
      fecha: aISO(fecha.fecha),
      fechaExplicita: fecha.explicita,
      monto: monto ? monto.valor : null,
      concepto: armarConcepto(texto.normalize('NFC'), [monto, fecha]),
      categoria,
      faltan
    };
  }

  /** Lee solo un monto (para responder "cuanto fue?"). */
  function leerSoloMonto(texto) {
    const t = normalizar(texto).trim();
    const m = buscarMonto(t);
    if (m) return m.valor;
    if (/^\$?\s?\d+(?:[.,]\d+)*$/.test(t)) return leerCifra(t.replace(/[$\s]/g, ''));
    return null;
  }

  /** Categoria para un tipo dado, usada cuando el usuario aclara el tipo. */
  function categoriaPara(texto, tipo) {
    const t = normalizar(texto);
    const r = REGLAS_CATEGORIA.find(x => x.tipo === tipo && x.re.test(t));
    return r ? r.categoria : (tipo === 'Ingreso' ? 'Otros ingresos' : 'Otros gastos');
  }

  const api = { interpretar, leerSoloMonto, categoriaPara, aISO, normalizar, CATEGORIAS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Asistente = api;
})(typeof window !== 'undefined' ? window : globalThis);
