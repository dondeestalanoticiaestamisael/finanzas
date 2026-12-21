/*
 * app.js - Finanzas de Misael (Vue 3, Options API).
 *
 * Estado en memoria (se guarda en Supabase a traves de datos.js):
 *   movs        movimientos: ingreso o gasto, pendiente o hecho
 *   cuentas     donde esta la plata (efectivo, banco, Nequi) con saldo inicial
 *   clientes    quien le paga (para la cartera de cobros)
 *   recurrentes plantillas que crean un movimiento cada mes
 * Cada cambio se envia a la nube unos instantes despues (ver guardar()).
 */
{
  const { createApp } = Vue;
  const A = window.Asistente;
  const CATEGORIAS = A.CATEGORIAS;

  /* ---------- utilidades ---------- */
  const formatoPlata = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
  const aFecha = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
  // Identificadores UUID, los mismos que usa la base de datos.
  const nuevoId = () => (crypto.randomUUID ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)));
  const copia = x => JSON.parse(JSON.stringify(x));
  const claveMes = (y, m) => y + '-' + String(m + 1).padStart(2, '0'); // m de 0 a 11
  const diasDelMes = (y, m) => new Date(y, m + 1, 0).getDate();
  const mayusInicial = t => t.charAt(0).toUpperCase() + t.slice(1);
  const trimestral = esTrim => (esTrim ? 'trimestral' : 'mensual');

  const formVacio = (hoyISO, cuenta) => ({ id: null, tipo: 'Ingreso', concepto: '', monto: '', fecha: hoyISO, categoria: CATEGORIAS.Ingreso[0], estado: 'Pendiente', cuenta, cliente: '', nota: '', recordar: true, repetir: false, recurrenteId: '' });

  const app = createApp({
    data() {
      const hoy = new Date();
      const hoyISO = A.aISO(hoy);
      return {
        hoyISO,
        anio: hoy.getFullYear(), mes: hoy.getMonth(),
        movs: [], cuentas: [], clientes: [], recurrentes: [],
        ocultar: false,
        // Sesion y nube
        fase: 'cargando',            // cargando | entrar | lista
        sesion: null,
        acceso: { correo: '', contrasena: '', ver: false, error: '', enviando: false },
        nube: 'ok',                  // ok | guardando | error
        errorNube: '',
        vista: 'inicio',
        secciones: [
          { id: 'inicio', nombre: 'Inicio', icono: 'M3 11l9-7 9 7M5 10v10h5v-6h4v6h5V10' },
          { id: 'calendario', nombre: 'Calendario', icono: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5' },
          { id: 'movimientos', nombre: 'Movimientos', icono: 'M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4' },
          { id: 'cobros', nombre: 'Cobros', icono: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6' },
          { id: 'informes', nombre: 'Informes', icono: 'M4 20h16M7 16v-5M12 16V6M17 16v-8' },
          { id: 'ajustes', nombre: 'Ajustes', icono: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4v6M9 14v6' }
        ],
        diaSel: null,
        categorias: CATEGORIAS,
        form: formVacio(hoyISO, ''),
        errorForm: '', avisoForm: '', tocado: { concepto: false, monto: false }, errorBorrador: '', confirmar: false,
        texto: '',
        borrador: null, esperando: null,
        chat: [{ de: 'asis', texto: 'Hola. Cuéntame qué recibiste o qué tienes que pagar, o pregúntame algo como "¿cuánto me deben?". Hoy es ' + hoy.toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' }) + '.' }],
        ejemplos: [
          'Hoy recibí el pago de una presentación en Puerto Gaitán',
          'Me pagan el 25 de diciembre dos millones',
          '¿Cuánto me deben?',
          '¿Qué pago esta semana?',
          '¿Cuánto gasté en gasolina este mes?'
        ],
        toast: null,
        periodoInforme: 'mes',
        avisoPdf: '',
        nuevaCuenta: { nombre: '', saldoInicial: '' },
        nuevoCliente: { nombre: '' },
        copiado: ''
      };
    },

    computed: {
      // Errores del formulario manual. Se muestran solo despues de salir del campo o al intentar guardar.
      erroresForm() {
        const e = {};
        if (!String(this.form.concepto || '').trim()) e.concepto = 'Escribe qué es, por ejemplo "Arriendo del local".';
        const crudo = String(this.form.monto || '').trim();
        if (!A.leerSoloMonto(crudo)) e.monto = crudo ? 'No entendí el monto. Escríbelo como 2.000.000 o 2 millones.' : 'Escribe cuánto es.';
        if (!this.form.fecha) e.fecha = 'Elige la fecha.';
        return e;
      },
      // Muestra como quedara el monto escrito en palabras o con puntos.
      montoLeido() { const m = A.leerSoloMonto(String(this.form.monto || '')); return m ? formatoPlata.format(m) : ''; },
      montoBorrador() { const b = this.borrador; const m = b ? A.leerSoloMonto(String(b.monto || '')) : 0; return m ? formatoPlata.format(m) : ''; },
      hoyLargo() { return aFecha(this.hoyISO).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); },
      nombreMes() { return mayusInicial(new Date(this.anio, this.mes, 1).toLocaleDateString('es-CO', { month: 'long', year: 'numeric' })); },
      nombreMesHoy() { return aFecha(this.hoyISO).toLocaleDateString('es-CO', { month: 'long' }); },
      prefijoMes() { return claveMes(this.anio, this.mes); },
      delMes() { return this.movs.filter(m => m.fecha.startsWith(this.prefijoMes)).sort((a, b) => a.fecha.localeCompare(b.fecha)); },
      listaVisible() { return this.diaSel ? this.delMes.filter(m => m.fecha === this.diaSel) : this.delMes; },

      /* Saldo de cada cuenta: saldo inicial (a la fecha "desde") + recibido - pagado despues. */
      saldos() {
        return this.cuentas.map(c => {
          const mov = this.movs.filter(m => m.cuenta === c.id && m.estado === 'Hecho' && m.fecha >= (c.desde || ''));
          const saldo = (Number(c.saldoInicial) || 0)
            + mov.filter(m => m.tipo === 'Ingreso').reduce((t, m) => t + m.monto, 0)
            - mov.filter(m => m.tipo === 'Gasto').reduce((t, m) => t + m.monto, 0);
          return { ...c, saldo };
        });
      },

      /* Fichas del Inicio: siempre 6, estado a hoy. */
      tablero() {
        const suma = f => this.movs.filter(f).reduce((t, m) => t + m.monto, 0);
        const cuenta = f => this.movs.filter(f).length;
        const mesHoy = this.hoyISO.slice(0, 7);
        const cobrar = m => m.tipo === 'Ingreso' && m.estado === 'Pendiente';
        const pagar = m => m.tipo === 'Gasto' && m.estado === 'Pendiente';
        const atrasado = m => cobrar(m) && m.fecha < this.hoyISO;
        const vencido = m => pagar(m) && m.fecha < this.hoyISO;
        const saldo = this.saldos.reduce((t, c) => t + c.saldo, 0);
        return {
          saldo,
          porCobrar: suma(cobrar), nCobrar: cuenta(cobrar),
          porPagar: suma(pagar), nPagar: cuenta(pagar),
          vencidos: suma(vencido), nVencidos: cuenta(vencido),
          atrasados: suma(atrasado), nAtrasados: cuenta(atrasado),
          gastadoMes: suma(m => m.tipo === 'Gasto' && m.estado === 'Hecho' && m.fecha.startsWith(mesHoy)),
          recibidoMes: suma(m => m.tipo === 'Ingreso' && m.estado === 'Hecho' && m.fecha.startsWith(mesHoy)),
          proyectado: saldo + suma(cobrar) - suma(pagar)
        };
      },
      proximos() { return this.movs.filter(m => m.estado === 'Pendiente').sort((a, b) => a.fecha.localeCompare(b.fecha)).slice(0, 8); },

      /* Recordatorios: lo pendiente de hoy y manana marcado para recordar. */
      recordatorios() {
        const manana = A.aISO(new Date(aFecha(this.hoyISO).getTime() + 864e5));
        return this.movs.filter(m => m.estado === 'Pendiente' && m.recordar && (m.fecha === this.hoyISO || m.fecha === manana))
          .sort((a, b) => a.fecha.localeCompare(b.fecha));
      },

      celdas() {
        const vacias = (new Date(this.anio, this.mes, 1).getDay() + 6) % 7;
        const out = [];
        for (let i = 0; i < vacias; i++) out.push({ clave: 'v' + i, dia: null, iso: null, movs: [] });
        for (let d = 1; d <= diasDelMes(this.anio, this.mes); d++) {
          const iso = A.aISO(new Date(this.anio, this.mes, d));
          out.push({ clave: iso, dia: d, iso, movs: this.delMes.filter(m => m.fecha === iso) });
        }
        return out;
      },
      resumen() {
        const s = (tipo, estado) => this.delMes.filter(m => m.tipo === tipo && m.estado === estado).reduce((t, m) => t + m.monto, 0);
        return { recibido: s('Ingreso', 'Hecho'), pagado: s('Gasto', 'Hecho'), porRecibir: s('Ingreso', 'Pendiente'), porPagar: s('Gasto', 'Pendiente') };
      },
      gastosPorCat() { return this.porCategoria('Gasto', this.delMes); },
      ingresosPorFuente() { return this.porCategoria('Ingreso', this.delMes.filter(m => m.estado === 'Hecho')); },
      ingresosAnio() {
        const anio = String(this.anio);
        return this.porCategoria('Ingreso', this.movs.filter(m => m.estado === 'Hecho' && m.fecha.startsWith(anio)));
      },
      /* Ultimos 6 meses (hasta el mes visible): ingresos y gastos hechos. */
      tendencia() {
        const out = [];
        for (let i = 5; i >= 0; i--) {
          const f = new Date(this.anio, this.mes - i, 1);
          const k = claveMes(f.getFullYear(), f.getMonth());
          const del = this.movs.filter(m => m.estado === 'Hecho' && m.fecha.startsWith(k));
          out.push({
            k, nombre: mayusInicial(f.toLocaleDateString('es-CO', { month: 'short' }).replace('.', '')),
            ing: del.filter(m => m.tipo === 'Ingreso').reduce((t, m) => t + m.monto, 0),
            gas: del.filter(m => m.tipo === 'Gasto').reduce((t, m) => t + m.monto, 0)
          });
        }
        const max = Math.max(1, ...out.map(o => Math.max(o.ing, o.gas)));
        return out.map(o => ({ ...o, pIng: Math.round(o.ing / max * 100), pGas: Math.round(o.gas / max * 100) }));
      },

      /* Informe mensual o trimestral del mes que se esta viendo. */
      reporte() {
        const trimestre = this.periodoInforme === 'trimestre';
        const inicio = trimestre ? Math.floor(this.mes / 3) * 3 : this.mes;
        const n = trimestre ? 3 : 1;
        const claves = [];
        for (let i = 0; i < n; i++) claves.push(claveMes(this.anio, inicio + i));
        const movs = this.movs.filter(m => claves.some(k => m.fecha.startsWith(k))).sort((a, b) => a.fecha.localeCompare(b.fecha));
        const hechos = movs.filter(m => m.estado === 'Hecho');
        const suma = l => l.reduce((t, m) => t + m.monto, 0);
        const recibido = suma(hechos.filter(m => m.tipo === 'Ingreso'));
        const gastado = suma(hechos.filter(m => m.tipo === 'Gasto'));
        const conParte = (lista, total) => this.porCategoria(lista[0] ? lista[0].tipo : 'Ingreso', lista)
          .map(c => ({ ...c, part: total ? Math.round(c.total / total * 100) : 0 }));
        const nombreM = k => { const [y, m] = k.split('-').map(Number); return mayusInicial(new Date(y, m - 1, 1).toLocaleDateString('es-CO', { month: 'long' })); };
        const cobros = {};
        movs.filter(m => m.tipo === 'Ingreso' && m.estado === 'Pendiente').forEach(m => { const c = m.cliente || 'Sin cliente'; cobros[c] = (cobros[c] || 0) + m.monto; });
        const trim = Math.floor(this.mes / 3) + 1;
        return {
          tipo: trimestral(trimestre),
          titulo: trimestre ? 'Trimestre ' + trim + ' de ' + this.anio + ' (' + claves.map(nombreM).join(', ').toLowerCase() + ')' : this.nombreMes,
          recibido, gastado, balance: recibido - gastado,
          porCobrar: suma(movs.filter(m => m.tipo === 'Ingreso' && m.estado === 'Pendiente')),
          porPagar: suma(movs.filter(m => m.tipo === 'Gasto' && m.estado === 'Pendiente')),
          ingresos: conParte(hechos.filter(m => m.tipo === 'Ingreso'), recibido),
          gastos: conParte(hechos.filter(m => m.tipo === 'Gasto'), gastado),
          cobros: Object.entries(cobros).map(([cliente, total]) => ({ cliente, total })).sort((a, b) => b.total - a.total),
          meses: claves.map(k => {
            const h = hechos.filter(m => m.fecha.startsWith(k));
            return { k, nombre: nombreM(k), ing: suma(h.filter(m => m.tipo === 'Ingreso')), gas: suma(h.filter(m => m.tipo === 'Gasto')) };
          }),
          movs
        };
      },

      /* Archivo de informes: un renglon por cada mes con movimientos, hasta el mes actual,
         del mas reciente al mas viejo, agrupado por ano. Cada ano lista sus trimestres con datos. */
      archivoInformes() {
        const actual = this.hoyISO.slice(0, 7);
        const claves = new Set([actual]);
        this.movs.forEach(m => { const k = m.fecha.slice(0, 7); if (k <= actual) claves.add(k); });
        const suma = (k, tipo) => this.movs.filter(m => m.estado === 'Hecho' && m.tipo === tipo && m.fecha.startsWith(k)).reduce((t, m) => t + m.monto, 0);
        const anios = {};
        [...claves].sort().reverse().forEach(k => {
          const [y, m] = k.split('-').map(Number);
          const a = anios[y] = anios[y] || { anio: y, meses: [], trimestres: new Set() };
          a.meses.push({
            k, nombre: mayusInicial(new Date(y, m - 1, 1).toLocaleDateString('es-CO', { month: 'long' })),
            recibido: suma(k, 'Ingreso'), gastado: suma(k, 'Gasto'),
            cantidad: this.movs.filter(x => x.fecha.startsWith(k)).length
          });
          a.trimestres.add(Math.floor((m - 1) / 3) + 1);
        });
        return Object.values(anios).sort((a, b) => b.anio - a.anio)
          .map(a => ({ ...a, trimestres: [...a.trimestres].sort() }));
      },

      /* Cartera: lo que le deben, agrupado por cliente. */
      cartera() {
        const g = {};
        this.movs.filter(m => m.tipo === 'Ingreso' && m.estado === 'Pendiente').forEach(m => {
          const k = m.cliente || 'Sin cliente';
          g[k] = g[k] || { cliente: k, total: 0, atrasado: 0, movs: [] };
          g[k].total += m.monto; g[k].movs.push(m);
          if (m.fecha < this.hoyISO) g[k].atrasado += m.monto;
        });
        return Object.values(g).sort((a, b) => b.atrasado - a.atrasado || b.total - a.total)
          .map(c => ({ ...c, movs: c.movs.sort((a, b) => a.fecha.localeCompare(b.fecha)) }));
      }
    },

    watch: {
      movs: { deep: true, handler() { this.guardar(); } },
      cuentas: { deep: true, handler() { this.guardar(); } },
      clientes: { deep: true, handler() { this.guardar(); } },
      recurrentes: { deep: true, handler() { this.guardar(); } },
      ocultar() { this.guardar(); },
      'form.tipo'(t) { if (!CATEGORIAS[t].includes(this.form.categoria)) this.form.categoria = CATEGORIAS[t][0]; },
      prefijoMes() { this.asegurarRecurrentes(this.anio, this.mes); }
    },

    methods: {
      /* ----- persistencia ----- */
      estado() { return { movs: this.movs, cuentas: this.cuentas, clientes: this.clientes, recurrentes: this.recurrentes, ocultar: this.ocultar }; },
      // Espera un momento despues del ultimo cambio y envia solo lo que cambio.
      guardar() {
        if (this.fase !== 'lista' || this._cargandoDatos) return;
        clearTimeout(this._tg);
        this.nube = 'guardando';
        this._tg = setTimeout(this.enviarANube, 700);
      },
      async enviarANube() {
        if (this._enviando) { this._otraVez = true; return; }
        this._enviando = true;
        const actual = copia(this.estado());
        try {
          await Datos.sincronizar(actual, this._guardado);
          this._guardado = actual;
          this.nube = 'ok'; this.errorNube = '';
        } catch (e) {
          this.nube = 'error';
          this.errorNube = navigator.onLine === false ? 'Sin internet. Se guardará cuando vuelva la conexión.' : 'No se pudo guardar. Se reintentará en unos segundos.';
          // Si otro dispositivo ya creo lo mismo (dato repetido), se recarga desde la nube.
          if (e.code === '23505') { await this.cargarDatos(); }
          else { clearTimeout(this._tr); this._tr = setTimeout(this.enviarANube, 15000); }
        } finally {
          this._enviando = false;
          if (this._otraVez) { this._otraVez = false; this.enviarANube(); }
        }
      },
      async cargarDatos() {
        this._cargandoDatos = true;
        const d = await Datos.cargarTodo();
        this.movs = d.movs; this.cuentas = d.cuentas; this.clientes = d.clientes; this.recurrentes = d.recurrentes; this.ocultar = d.ocultar;
        this._guardado = copia(this.estado());
        await this.$nextTick();
        this._cargandoDatos = false;
        // Primera vez: una cuenta de efectivo en cero para poder empezar (se edita en Ajustes).
        if (!this.cuentas.length) this.cuentas.push({ id: nuevoId(), nombre: 'Efectivo', saldoInicial: 0, desde: this.hoyISO });
        if (!this.form.cuenta) this.form.cuenta = this.cuentas[0].id;
        const hoy = new Date();
        this.asegurarRecurrentes(hoy.getFullYear(), hoy.getMonth());
        if (this.anio !== hoy.getFullYear() || this.mes !== hoy.getMonth()) this.asegurarRecurrentes(this.anio, this.mes);
      },

      /* ----- inicio y cierre de sesion ----- */
      async entrar() {
        const a = this.acceso;
        a.error = '';
        if (!a.correo.trim() || !a.contrasena) { a.error = 'Escribe el correo y la contraseña.'; return; }
        a.enviando = true;
        try {
          this.sesion = await Datos.entrar(a.correo, a.contrasena);
          a.contrasena = '';
          await this.abrir();
        } catch (e) { a.error = e.message; }
        finally { a.enviando = false; }
      },
      async abrir() {
        this.fase = 'cargando';
        try {
          await this.cargarDatos(); this.fase = 'lista';
          // Guarda lo creado al cargar (cuenta inicial o movimientos que se repiten cada mes).
          this.guardar();
          this.$nextTick(() => this.leerHash());
        }
        catch (e) { this.fase = 'entrar'; this.acceso.error = 'No se pudieron cargar los datos. Revisa la conexión e inténtalo de nuevo.'; }
      },
      async salir() {
        clearTimeout(this._tg);
        if (this.nube === 'guardando') await this.enviarANube();
        await Datos.salir();
        this.sesion = null; this.fase = 'entrar';
        this.movs = []; this.cuentas = []; this.clientes = []; this.recurrentes = [];
        this._guardado = null;
      },

      /* ----- formato ----- */
      mayus(t) { return mayusInicial(t); },
      fijarSaldoInicial(id, valor) { const c = this.cuentas.find(x => x.id === id); if (c) c.saldoInicial = A.leerSoloMonto(String(valor)) || Number(valor) || 0; },
      saldoInicialDe(id) { return (this.cuentas.find(x => x.id === id) || {}).saldoInicial; },
      plata(n) { return this.ocultar ? '$ *****' : formatoPlata.format(n || 0); },
      corta(n) {
        if (this.ocultar) return '***';
        if (n >= 1e6) return (Math.round(n / 1e5) / 10).toString().replace('.', ',') + ' M';
        if (n >= 1e3) return Math.round(n / 1e3) + ' mil';
        return String(n);
      },
      fechaLarga(iso) { return aFecha(iso).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' }); },
      fechaCorta(iso) { return aFecha(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' }); },
      atrasado(m) { return m.estado === 'Pendiente' && m.fecha < this.hoyISO; },
      textoEstado(m) {
        if (this.atrasado(m)) return m.tipo === 'Ingreso' ? 'Cobro atrasado' : 'Pago vencido';
        if (m.estado === 'Hecho') return m.tipo === 'Ingreso' ? 'Recibido' : 'Pagado';
        return m.tipo === 'Ingreso' ? 'Por recibir' : 'Por pagar';
      },
      claseChip(m) {
        if (this.atrasado(m)) return m.tipo === 'Ingreso' ? 'atr' : 'venc';
        return (m.tipo === 'Ingreso' ? 'ing-' : 'gas-') + (m.estado === 'Hecho' ? 'h' : 'p');
      },
      nombreCuenta(id) { return (this.cuentas.find(c => c.id === id) || {}).nombre || 'Sin cuenta'; },
      etiquetaDia(c) {
        const base = this.fechaLarga(c.iso);
        if (!c.movs.length) return base + ', sin movimientos';
        return base + ', ' + c.movs.map(m => m.concepto + ' ' + this.plata(m.monto) + ' ' + this.textoEstado(m)).join('; ');
      },
      cuandoFalta(iso) {
        const dias = Math.round((aFecha(iso) - aFecha(this.hoyISO)) / 864e5);
        if (dias === 0) return 'Hoy';
        if (dias === 1) return 'Mañana';
        if (dias === -1) return 'Ayer';
        if (dias < 0) return 'Hace ' + (-dias) + ' días (' + this.fechaCorta(iso) + ')';
        return 'En ' + dias + ' días (' + this.fechaCorta(iso) + ')';
      },
      porCategoria(tipo, lista) {
        const t = {};
        lista.filter(m => m.tipo === tipo).forEach(m => { t[m.categoria] = (t[m.categoria] || 0) + m.monto; });
        const max = Math.max(1, ...Object.values(t));
        return Object.entries(t).sort((a, b) => b[1] - a[1]).map(([cat, total]) => ({ cat, total, pct: Math.round(total / max * 100) }));
      },
      // El informe siempre muestra cifras reales, aunque la pantalla las oculte.
      plataPdf(n) { return formatoPlata.format(n || 0); },
      descargarPdf() {
        // En la pagina real esto abre "Guardar como PDF" del navegador con el formato del informe.
        // Dentro del visor de Claude la impresion esta bloqueada, por eso se avisa.
        // Abre la ventana de imprimir del navegador; ahi se elige "Guardar como PDF".
        this.avisoPdf = 'En la ventana que se abre, elige "Guardar como PDF" como destino.';
        // El titulo de la pagina se usa como nombre del archivo PDF.
        const antes = document.title;
        document.title = 'Informe ' + this.reporte.tipo + ' Misael Fierro - ' + this.reporte.titulo;
        try { window.print(); } catch (e) { /* algunos navegadores lo bloquean */ }
        document.title = antes;
      },
      // Pone el informe en el mes (o trimestre) pedido desde el archivo.
      elegirInforme(clave, periodo) {
        const [y, m] = clave.split('-').map(Number);
        this.anio = y; this.mes = m - 1; this.diaSel = null;
        this.periodoInforme = periodo;
      },
      verInforme(clave, periodo) {
        this.elegirInforme(clave, periodo);
        this.$nextTick(() => {
          const h = document.getElementById('t-pdf');
          if (h) { h.setAttribute('tabindex', '-1'); h.scrollIntoView({ block: 'start' }); h.focus({ preventScroll: true }); }
        });
      },
      pdfDe(clave, periodo) {
        this.elegirInforme(clave, periodo);
        this.$nextTick(this.descargarPdf);
      },

      /* ----- secciones y calendario ----- */
      leerHash() {
        const h = location.hash.slice(1);
        const antes = this.vista;
        this.vista = this.secciones.some(s => s.id === h) ? h : 'inicio';
        if (this._listo && (antes !== this.vista || this._foco)) this.$nextTick(this.enfocarVista);
      },
      // Cambia de seccion por la direccion (#...), para que el boton Atras funcione.
      irA(id, foco) {
        this._foco = foco || null;
        if (location.hash.slice(1) === id) this.$nextTick(this.enfocarVista); else location.hash = id;
      },
      // Al cambiar de seccion: arriba de la pagina y el foco en el titulo (o en el campo pedido).
      enfocarVista() {
        const campo = this._foco && document.getElementById(this._foco);
        this._foco = null;
        if (campo) { campo.focus(); return; }
        window.scrollTo(0, 0);
        const t = document.querySelector('[data-vista="' + this.vista + '"] h2');
        if (t) { t.setAttribute('tabindex', '-1'); t.focus({ preventScroll: true }); }
      },
      moverMes(d) {
        const f = new Date(this.anio, this.mes + d, 1);
        this.anio = f.getFullYear(); this.mes = f.getMonth(); this.diaSel = null;
      },
      irAFecha(iso) { const f = aFecha(iso); this.anio = f.getFullYear(); this.mes = f.getMonth(); },
      elegirDia(iso) { this.diaSel = this.diaSel === iso ? null : iso; },
      nuevoEnDia(iso) {
        this.limpiarForm(); this.form.fecha = iso;
        this.irA('movimientos', 'f-concepto');
      },

      /* ----- recurrentes ----- */
      /* Crea los movimientos del mes que falten, desde el mes de inicio de cada plantilla. */
      asegurarRecurrentes(y, m) {
        const k = claveMes(y, m);
        const nuevos = [];
        this.recurrentes.forEach(r => {
          if (!r.activo || k < r.desde || (r.omitir || []).includes(k)) return;
          if (this.movs.some(x => x.recurrenteId === r.id && x.fecha.startsWith(k))) return;
          const dia = Math.min(r.dia, diasDelMes(y, m));
          nuevos.push({ id: nuevoId(), tipo: r.tipo, concepto: r.concepto, categoria: r.categoria, monto: r.monto, fecha: A.aISO(new Date(y, m, dia)), estado: 'Pendiente', cuenta: r.cuenta, cliente: r.cliente || '', nota: '', recordar: true, recurrenteId: r.id });
        });
        if (nuevos.length) this.movs.push(...nuevos);
      },
      quitarRecurrente(r) {
        this.conDeshacer('Se quitó la repetición de "' + r.concepto + '".', () => {
          this.recurrentes = this.recurrentes.filter(x => x.id !== r.id);
          // Se quitan los pendientes desde hoy de esa plantilla; lo hecho se conserva.
          this.movs = this.movs.filter(m => !(m.recurrenteId === r.id && m.estado === 'Pendiente' && m.fecha >= this.hoyISO));
        });
      },

      /* ----- avisos y deshacer ----- */
      avisar(texto) {
        clearTimeout(this._tt);
        this.toast = { texto, deshacer: null };
        this._tt = setTimeout(() => { this.toast = null; }, 7000);
      },
      // Guarda el estado anterior, ejecuta la accion y ofrece deshacerla por 7 segundos.
      conDeshacer(texto, accion) {
        const antes = JSON.stringify(this.estado());
        accion();
        clearTimeout(this._tt);
        this.toast = { texto, deshacer: antes };
        this._tt = setTimeout(() => { this.toast = null; }, 7000);
      },
      cerrarAviso() { clearTimeout(this._tt); this.toast = null; },
      pausarAviso() { clearTimeout(this._tt); },
      reanudarAviso() { clearTimeout(this._tt); this._tt = setTimeout(() => { this.toast = null; }, 4000); },
      deshacer() {
        if (!this.toast || !this.toast.deshacer) return;
        const e = JSON.parse(this.toast.deshacer);
        this.movs = e.movs; this.recurrentes = e.recurrentes; this.clientes = e.clientes; this.cuentas = e.cuentas;
        this.toast = null;
      },

      /* ----- movimientos ----- */
      alternar(m) {
        const nuevo = m.estado === 'Hecho' ? 'pendiente' : (m.tipo === 'Ingreso' ? 'recibido' : 'pagado');
        this.conDeshacer('"' + m.concepto + '" quedó ' + nuevo + '.', () => { m.estado = m.estado === 'Hecho' ? 'Pendiente' : 'Hecho'; });
      },
      editar(m) {
        this.form = { ...formVacio(this.hoyISO, ''), ...m, monto: String(m.monto), repetir: false };
        this.avisoForm = ''; this.errorForm = ''; this.confirmar = false;
        this.tocado = { concepto: false, monto: false };
        this.irA('movimientos', 'f-concepto');
      },
      borrarDesdeForm() {
        if (!this.confirmar) { this.confirmar = true; return; }
        const m = this.movs.find(x => x.id === this.form.id);
        if (m) {
          this.conDeshacer('Se borró "' + m.concepto + '".', () => {
            if (m.recurrenteId) {
              const r = this.recurrentes.find(x => x.id === m.recurrenteId);
              if (r) r.omitir = [...(r.omitir || []), m.fecha.slice(0, 7)];
            }
            this.movs = this.movs.filter(x => x.id !== m.id);
          });
        }
        this.limpiarForm();
      },
      limpiarForm() { this.form = formVacio(this.hoyISO, this.cuentas[0]?.id || ''); this.tocado = { concepto: false, monto: false }; this.errorForm = ''; this.avisoForm = ''; this.confirmar = false; },
      guardarManual() {
        // Al intentar guardar se muestran todos los errores y el foco va al primer campo con problema.
        this.tocado = { concepto: true, monto: true };
        const malos = ['concepto', 'monto', 'fecha'].filter(k => this.erroresForm[k]);
        if (malos.length) { this.errorForm = ''; document.getElementById('f-' + malos[0])?.focus(); return; }
        this.errorForm = '';
        const monto = A.leerSoloMonto(String(this.form.monto));
        const { repetir, ...resto } = this.form;
        const mov = { ...resto, concepto: String(resto.concepto).trim(), monto, id: this.form.id || nuevoId() };
        this.conDeshacer((this.form.id ? 'Cambios guardados en "' : 'Guardado "') + mov.concepto + '".', () => {
          if (repetir && !mov.recurrenteId) {
            const f = aFecha(mov.fecha);
            const r = { id: nuevoId(), tipo: mov.tipo, concepto: mov.concepto, categoria: mov.categoria, monto, dia: f.getDate(), cuenta: mov.cuenta, cliente: mov.cliente, desde: claveMes(f.getFullYear(), f.getMonth()), omitir: [], activo: true };
            this.recurrentes.push(r);
            mov.recurrenteId = r.id;
          }
          if (mov.cliente && !this.clientes.some(c => c.nombre === mov.cliente)) this.clientes.push({ id: nuevoId(), nombre: mov.cliente });
          const i = this.movs.findIndex(x => x.id === mov.id);
          if (i >= 0) this.movs.splice(i, 1, mov); else this.movs.push(mov);
        });
        this.irAFecha(mov.fecha);
        this.limpiarForm();
        this.avisoForm = 'Guardado: ' + mov.concepto + ', ' + this.fechaLarga(mov.fecha) + (repetir ? '. Se repetirá cada mes.' : '.');
      },
      /* ----- ajustes ----- */
      agregarCuenta() {
        const n = this.nuevaCuenta.nombre.trim();
        if (!n) return;
        this.cuentas.push({ id: nuevoId(), nombre: n, saldoInicial: A.leerSoloMonto(String(this.nuevaCuenta.saldoInicial)) || 0, desde: this.hoyISO });
        this.nuevaCuenta = { nombre: '', saldoInicial: '' };
      },
      quitarCuenta(c) {
        if (this.movs.some(m => m.cuenta === c.id)) return this.avisar('No se puede quitar "' + c.nombre + '" porque tiene movimientos.');
        this.conDeshacer('Se quitó la cuenta "' + c.nombre + '".', () => { this.cuentas = this.cuentas.filter(x => x.id !== c.id); });
      },
      agregarCliente() {
        const n = this.nuevoCliente.nombre.trim();
        if (!n) return;
        if (!this.clientes.some(c => c.nombre.toLowerCase() === n.toLowerCase())) this.clientes.push({ id: nuevoId(), nombre: n });
        this.nuevoCliente = { nombre: '' };
      },
      quitarCliente(c) { this.conDeshacer('Se quitó el cliente "' + c.nombre + '".', () => { this.clientes = this.clientes.filter(x => x.id !== c.id); }); },
      /* ----- exportar ----- */
      async copiarExcel() {
        const filas = [['Fecha', 'Tipo', 'Concepto', 'Categoría', 'Cuenta', 'Cliente', 'Estado', 'Monto']]
          .concat(this.delMes.map(m => [m.fecha, m.tipo, m.concepto, m.categoria, this.nombreCuenta(m.cuenta), m.cliente || '', this.textoEstado(m), m.tipo === 'Gasto' ? -m.monto : m.monto]));
        const tsv = filas.map(f => f.map(v => String(v).replace(/[\t\n]/g, ' ')).join('\t')).join('\n');
        try { await navigator.clipboard.writeText(tsv); this.copiado = 'Copiado. Pégalo en Excel o Google Sheets.'; }
        catch (e) {
          // Si el navegador no deja copiar, se descarga el archivo para abrirlo en Excel.
          const blob = new Blob(['\ufeff' + tsv.replace(/\t/g, ';')], { type: 'text/csv;charset=utf-8' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob); a.download = 'movimientos-' + this.prefijoMes + '.csv';
          document.body.appendChild(a); a.click(); a.remove();
          this.copiado = 'Se descargó el archivo. Ábrelo con Excel.';
        }
      },

      /* ----- asistente ----- */
      decir(texto) {
        this.chat.push({ de: 'asis', texto });
        this.$nextTick(() => { const c = this.$refs.chat; if (c) c.scrollTop = c.scrollHeight; });
      },
      listo(b) { return b && b.tipo && A.leerSoloMonto(String(b.monto || '')) > 0; },

      /* Busca movimientos por las palabras de la pregunta y responde con fecha, monto y estado. */
      buscarMovimientos(texto) {
        const t = A.normalizar(texto);
        const tipo = /recibi|me pagaron|me pago|cobre|ingreso|gane/.test(t) ? 'Ingreso' : /pague|gaste|compre|gasto/.test(t) ? 'Gasto' : '';
        const vacias = new Set(('cuando en que fecha dia fue busca buscar me te le lo la las los el de del al a por para con y o un una unos unas ' +
          'recibi pague pagaron pago pagar cobre gaste compre gane plata dinero platica ingreso gasto mi mis su sus ese esa este esta hice hizo ultima ultimo vez').split(' '));
        // Raiz de 5 letras: "presentar" encuentra "presentacion", "gaitan" encuentra "Gaitán".
        const raices = t.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !vacias.has(w)).map(w => w.slice(0, 5));
        if (!raices.length) return 'Dime qué buscas, por ejemplo: "¿cuándo recibí lo de la presentación en Puerto Gaitán?".';
        const texto_ = m => A.normalizar([m.concepto, m.categoria, m.cliente, m.nota].join(' '));
        const puntaje = m => { const x = texto_(m); return raices.filter(r => x.includes(r)).length; };
        const candidatos = this.movs.filter(m => !tipo || m.tipo === tipo).map(m => ({ m, p: puntaje(m) })).filter(o => o.p > 0);
        if (!candidatos.length) return 'No encontré movimientos con "' + raices.join(' ') + '". Prueba con otras palabras, por ejemplo el lugar o el cliente.';
        const mejor = Math.max(...candidatos.map(o => o.p));
        const lista = candidatos.filter(o => o.p === mejor).map(o => o.m).sort((a, b) => b.fecha.localeCompare(a.fecha));
        const linea = m => this.mayus(this.fechaLarga(m.fecha)) + (m.fecha.slice(0, 4) !== this.hoyISO.slice(0, 4) ? ' de ' + m.fecha.slice(0, 4) : '') +
          ': ' + m.concepto + ', ' + formatoPlata.format(m.monto) + ' (' + this.textoEstado(m).toLowerCase() + ', ' + this.nombreCuenta(m.cuenta) + ')';
        if (lista.length === 1) return 'Fue el ' + linea(lista[0]).replace(/^./, c => c.toLowerCase()) + '.';
        return 'Encontré ' + lista.length + ' movimientos. Los más recientes: ' + lista.slice(0, 5).map(linea).join('; ') + '.';
      },

      /* Responde preguntas con reglas locales. Devuelve true si respondio. */
      responder(texto) {
        const t = A.normalizar(texto);
        const esPregunta = /\?/.test(texto) || /^(cuando|cuanto|cuantos|que|quien|quienes|cual|cuales|como voy|tengo|en que fecha|busca|buscar)\b/.test(t);
        if (!esPregunta) return false;
        const P = n => formatoPlata.format(n);
        const hoy = aFecha(this.hoyISO);
        const dif = m => (aFecha(m.fecha) - hoy) / 864e5;
        const periodo = /semana/.test(t) ? 'semana' : /\bhoy\b/.test(t) ? 'hoy' : /\bano\b/.test(t) ? 'ano' : 'mes';
        const enPeriodo = m => periodo === 'hoy' ? m.fecha === this.hoyISO
          : periodo === 'semana' ? dif(m) >= -7 && dif(m) <= 0
          : periodo === 'ano' ? m.fecha.startsWith(this.hoyISO.slice(0, 4)) : m.fecha.startsWith(this.hoyISO.slice(0, 7));
        const nomPeriodo = { hoy: 'hoy', semana: 'en los últimos 7 días', ano: 'este año', mes: 'este mes' }[periodo];

        // "Cuando recibi lo de la presentacion en Puerto Gaitan?" -> busca el movimiento y dice la fecha.
        if (/^(cuando|en que fecha|que dia|busca|buscar)\b|\bcuando (fue|me|recibi|pague|pagaron|cobre)/.test(t)) {
          this.decir(this.buscarMovimientos(texto));
          return true;
        }
        if (/me deben|me debe|por cobrar|falta (que|por) (me )?pag/.test(t)) {
          const c = this.cartera;
          if (!c.length) { this.decir('Nadie te debe nada en este momento.'); return true; }
          const total = c.reduce((s, x) => s + x.total, 0);
          this.decir('Te deben ' + P(total) + '. ' + c.slice(0, 4).map(x => x.cliente + ': ' + P(x.total) + (x.atrasado ? ' (' + P(x.atrasado) + ' atrasado)' : '')).join('; ') + '. El detalle está en Cobros.');
          return true;
        }
        if (/(que|cuanto) (pago|debo|tengo que pagar)|pagos pendientes|por pagar/.test(t)) {
          const semana = /semana/.test(t);
          const lista = this.movs.filter(m => m.tipo === 'Gasto' && m.estado === 'Pendiente' && (!semana || dif(m) <= 7))
            .sort((a, b) => a.fecha.localeCompare(b.fecha));
          if (!lista.length) { this.decir(semana ? 'Esta semana no tienes pagos pendientes.' : 'No tienes pagos pendientes.'); return true; }
          const total = lista.reduce((s, m) => s + m.monto, 0);
          this.decir((semana ? 'Hasta dentro de 7 días tienes que pagar ' : 'Tienes por pagar ') + P(total) + ': ' + lista.slice(0, 5).map(m => m.concepto + ' ' + P(m.monto) + ' (' + this.cuandoFalta(m.fecha).toLowerCase() + ')').join('; ') + '.');
          return true;
        }
        if (/gaste|he gastado|gastos/.test(t)) {
          const cat = A.categoriaPara(texto, 'Gasto');
          const filtro = cat.startsWith('Otros') ? () => true : m => m.categoria === cat;
          const total = this.movs.filter(m => m.tipo === 'Gasto' && m.estado === 'Hecho' && enPeriodo(m) && filtro(m)).reduce((s, m) => s + m.monto, 0);
          this.decir('Gastaste ' + P(total) + ' ' + nomPeriodo + (cat.startsWith('Otros') ? '' : ' en ' + cat) + '.');
          return true;
        }
        if (/recibi|he recibido|me (han )?pagado|ingresos|gane/.test(t)) {
          const cat = A.categoriaPara(texto, 'Ingreso');
          const filtro = cat.startsWith('Otros') ? () => true : m => m.categoria === cat;
          const total = this.movs.filter(m => m.tipo === 'Ingreso' && m.estado === 'Hecho' && enPeriodo(m) && filtro(m)).reduce((s, m) => s + m.monto, 0);
          this.decir('Recibiste ' + P(total) + ' ' + nomPeriodo + (cat.startsWith('Otros') ? '' : ' en ' + cat) + '.');
          return true;
        }
        if (/cuanto tengo|saldo|como voy|plata tengo/.test(t)) {
          this.decir('Tienes ' + P(this.tablero.saldo) + ': ' + this.saldos.map(c => c.nombre + ' ' + P(c.saldo)).join(', ') + '. Si todo se cumple, cerrarías con ' + P(this.tablero.proyectado) + '.');
          return true;
        }
        return false;
      },

      /* Detecta cliente y cuenta conocidos en el texto. */
      completarDesdeTexto(r, texto) {
        const t = A.normalizar(texto);
        const cli = this.clientes.find(c => t.includes(A.normalizar(c.nombre)));
        r.cliente = cli ? cli.nombre : '';
        const cue = this.cuentas.find(c => t.includes(A.normalizar(c.nombre)));
        // Palabras sueltas (banco, transferencia...) apuntan a la cuenta cuyo nombre las contiene.
        const porPalabra = clave => this.cuentas.find(c => A.normalizar(c.nombre).includes(clave));
        const pista = /efectivo/.test(t) ? porPalabra('efectivo') : /nequi/.test(t) ? porPalabra('nequi') : /daviplata/.test(t) ? porPalabra('daviplata')
          : /banco|transferencia|consign/.test(t) ? (porPalabra('banco') || this.cuentas.find(c => !/efectivo|nequi|daviplata/.test(A.normalizar(c.nombre)))) : null;
        const id = (cue || pista || this.cuentas[0] || {}).id || '';
        r.cuenta = id;
        r.recordar = r.estado === 'Pendiente';
        // El cliente y la cuenta ya quedan en sus campos: se quitan del concepto.
        let c = r.concepto;
        if (cli) c = c.replace(new RegExp(cli.nombre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), ' ');
        c = c.replace(/\b(en|por|a|al|desde)\s+(efectivo|nequi|el banco|banco|transferencia|daviplata)\b/gi, ' ');
        if (cue) c = c.replace(new RegExp('\\b(en|por|a|al|desde)\\s+' + cue.nombre + '\\b', 'i'), ' ');
        c = c.replace(/\s+/g, ' ').trim().replace(/(\s+(de|del|la|el|en|por|a|al|para|con|y))+$/i, '').trim();
        if (c) r.concepto = c.charAt(0).toUpperCase() + c.slice(1);
        return r;
      },

      enviar() {
        const texto = this.texto.trim();
        if (!texto) return;
        this.chat.push({ de: 'yo', texto });
        this.texto = '';

        if (this.borrador && this.esperando === 'monto') {
          const monto = A.leerSoloMonto(texto);
          if (monto) { this.borrador.monto = monto; this.esperando = null; return this.resumirBorrador(); }
        }
        if (this.borrador && this.esperando === 'tipo') {
          const t = A.normalizar(texto);
          if (/ingres|recib|entr|cobr/.test(t)) return this.cambiarTipoBorrador('Ingreso');
          if (/gast|pag|sal/.test(t)) return this.cambiarTipoBorrador('Gasto');
        }
        if (this.responder(texto)) return;

        const r = A.interpretar(texto, new Date());
        if (!r.tipo && !r.monto) {
          this.borrador = null; this.esperando = null;
          return this.decir('No lo entendí. Prueba con "recibí 500 mil de publicidad", "debo pagar el arriendo el 5" o pregúntame "¿cuánto me deben?".');
        }
        if (!r.concepto) r.concepto = r.categoria && !r.categoria.startsWith('Otros') ? r.categoria : (r.tipo === 'Gasto' ? 'Gasto' : 'Pago');
        r.original = texto;
        this.errorBorrador = ''; this.borrador = this.completarDesdeTexto(r, texto);
        this.irAFecha(r.fecha);
        this.resumirBorrador();
      },
      resumirBorrador() {
        const b = this.borrador;
        if (!b.tipo) { this.esperando = 'tipo'; return this.decir('¿Es un ingreso o un gasto? Puedes responder o elegirlo en la tarjeta.'); }
        if (!b.monto) { this.esperando = 'monto'; return this.decir('Anotado: ' + b.concepto + ', ' + this.fechaLarga(b.fecha) + '. ¿Cuánto fue?'); }
        const cuando = b.fecha === this.hoyISO ? 'hoy' : 'el ' + this.fechaLarga(b.fecha);
        const accion = b.tipo === 'Ingreso' ? (b.estado === 'Hecho' ? 'Recibiste ' : 'Vas a recibir ') : (b.estado === 'Hecho' ? 'Pagaste ' : 'Tienes que pagar ');
        this.decir(accion + formatoPlata.format(A.leerSoloMonto(String(b.monto))) + ' ' + cuando + ' por "' + b.concepto + '". Si algo está mal, cámbialo en la tarjeta y toca Guardar.');
      },
      cambiarTipoBorrador(t) {
        this.borrador.tipo = t;
        this.borrador.categoria = A.categoriaPara(this.borrador.original || '', t);
        if (this.esperando === 'tipo') { this.esperando = null; this.resumirBorrador(); }
      },
      guardarBorrador() {
        const b = this.borrador;
        // El boton no se desactiva: si falta algo se dice que y se lleva al campo.
        if (!b.tipo) { this.errorBorrador = 'Elige si es ingreso o gasto.'; return; }
        if (!this.listo(b)) { this.errorBorrador = 'Falta el monto. Escríbelo como 2.000.000 o 2 millones.'; this.$nextTick(() => document.getElementById('b-monto')?.focus()); return; }
        this.errorBorrador = '';
        const monto = A.leerSoloMonto(String(b.monto));
        const cat = CATEGORIAS[b.tipo].includes(b.categoria) ? b.categoria : CATEGORIAS[b.tipo][CATEGORIAS[b.tipo].length - 1];
        this.conDeshacer('Guardado "' + b.concepto + '".', () => {
          this.movs.push({ id: nuevoId(), tipo: b.tipo, concepto: b.concepto, categoria: cat, monto, fecha: b.fecha, estado: b.estado, cuenta: b.cuenta, cliente: (b.cliente || '').trim(), nota: '', recordar: !!b.recordar, recurrenteId: '' });
          if (b.cliente && !this.clientes.some(c => c.nombre === b.cliente.trim())) this.clientes.push({ id: nuevoId(), nombre: b.cliente.trim() });
        });
        this.irAFecha(b.fecha);
        this.decir('Guardado. Ya aparece en el calendario el ' + this.fechaLarga(b.fecha) + ' y en las fichas de arriba.');
        this.borrador = null; this.esperando = null;
      }
    },

    async mounted() {
      this.leerHash();
      this._listo = true;
      window.addEventListener('hashchange', this.leerHash);
      // Escape cierra el aviso de abajo.
      window.addEventListener('keydown', e => { if (e.key === 'Escape' && this.toast) this.cerrarAviso(); });
      // Reintento al volver la conexion y aviso si se cierra con cambios sin guardar.
      window.addEventListener('online', () => { if (this.nube === 'error') this.enviarANube(); });
      window.addEventListener('beforeunload', e => { if (this.nube !== 'ok') { e.preventDefault(); e.returnValue = ''; } });
      Datos.alCambiarSesion((evento) => {
        if (evento === 'SIGNED_OUT' && this.fase === 'lista') { this.sesion = null; this.fase = 'entrar'; }
      });
      this.sesion = await Datos.sesionActual();
      if (this.sesion) await this.abrir(); else this.fase = 'entrar';
    }
  });

  app.mount('#app');
  // Ya arranco: se quita el aviso de carga inicial.
  window.__montada = true;
  const arranque = document.getElementById('arranque');
  if (arranque) arranque.remove();
}
