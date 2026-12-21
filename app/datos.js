/*
 * datos.js - Conexion con Supabase (inicio de sesion y guardado en la nube).
 *
 * La app trabaja con arreglos en memoria (movs, cuentas, clientes, recurrentes).
 * Este archivo:
 *   - inicia y cierra sesion con correo y contrasena,
 *   - carga todo lo del usuario al entrar,
 *   - guarda los cambios comparando el estado actual con el ultimo guardado
 *     (solo envia lo que cambio y borra lo que ya no esta).
 *
 * La clave de este archivo es la publica (publishable): sirve en el navegador.
 * Los datos quedan protegidos por las reglas RLS de la base (cada usuario
 * solo ve lo suyo); sin iniciar sesion no se puede leer nada.
 */
(function () {
  const SUPABASE_URL = 'https://togoshdcbwjjmisoagae.supabase.co';
  const SUPABASE_CLAVE_PUBLICA = 'sb_publishable_MVbZxwyOn5yY5i1qkGhZDw_kuv52UbI';

  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_CLAVE_PUBLICA, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'finanzas-misael-sesion' }
  });

  /* ---------- Conversion entre la app (camelCase) y la base (snake_case) ---------- */
  const num = v => Number(v) || 0;
  const TABLAS = {
    cuentas: {
      aApp: r => ({ id: r.id, nombre: r.nombre, saldoInicial: num(r.saldo_inicial), desde: r.desde }),
      aBase: c => ({ id: c.id, nombre: c.nombre, saldo_inicial: num(c.saldoInicial), desde: c.desde })
    },
    clientes: {
      aApp: r => ({ id: r.id, nombre: r.nombre }),
      aBase: c => ({ id: c.id, nombre: c.nombre })
    },
    recurrentes: {
      aApp: r => ({ id: r.id, tipo: r.tipo, concepto: r.concepto, categoria: r.categoria, monto: num(r.monto), dia: r.dia,
        cuenta: r.cuenta || '', cliente: r.cliente || '', desde: r.desde, omitir: r.omitir || [], activo: r.activo }),
      aBase: r => ({ id: r.id, tipo: r.tipo, concepto: r.concepto, categoria: r.categoria, monto: num(r.monto), dia: r.dia,
        cuenta: r.cuenta || null, cliente: r.cliente || '', desde: r.desde, omitir: r.omitir || [], activo: !!r.activo })
    },
    movimientos: {
      aApp: r => ({ id: r.id, tipo: r.tipo, concepto: r.concepto, categoria: r.categoria, monto: num(r.monto), fecha: r.fecha,
        estado: r.estado, cuenta: r.cuenta || '', cliente: r.cliente || '', nota: r.nota || '', recordar: !!r.recordar,
        recurrenteId: r.recurrente_id || '' }),
      aBase: m => ({ id: m.id, tipo: m.tipo, concepto: m.concepto, categoria: m.categoria, monto: num(m.monto), fecha: m.fecha,
        estado: m.estado, cuenta: m.cuenta || null, cliente: m.cliente || '', nota: m.nota || '', recordar: !!m.recordar,
        recurrente_id: m.recurrenteId || null })
    }
  };
  // Nombre en la app de cada tabla, y orden para guardar (primero lo que otras tablas referencian).
  const EN_APP = { cuentas: 'cuentas', clientes: 'clientes', recurrentes: 'recurrentes', movimientos: 'movs' };
  const ORDEN_GUARDAR = ['cuentas', 'clientes', 'recurrentes', 'movimientos'];
  const ORDEN_BORRAR = ['movimientos', 'recurrentes', 'clientes', 'cuentas'];

  function fallo(error) {
    if (!error) return;
    const e = new Error(error.message || 'Error de conexión');
    e.code = error.code;
    throw e;
  }

  /* Lee todas las filas de una tabla, de a 1000 (limite de la API). */
  async function leerTabla(tabla) {
    const filas = [];
    for (let desde = 0; ; desde += 1000) {
      const { data, error } = await sb.from(tabla).select('*').order('creado', { ascending: true }).range(desde, desde + 999);
      fallo(error);
      filas.push(...data);
      if (data.length < 1000) break;
    }
    return filas;
  }

  window.Datos = {
    /* ----- sesion ----- */
    async sesionActual() { const { data } = await sb.auth.getSession(); return data.session; },
    alCambiarSesion(fn) { sb.auth.onAuthStateChange((evento, sesion) => fn(evento, sesion)); },
    async entrar(correo, contrasena) {
      const { data, error } = await sb.auth.signInWithPassword({ email: correo.trim(), password: contrasena });
      if (error) {
        const e = new Error(/invalid/i.test(error.message) ? 'El correo o la contraseña no coinciden.' : 'No se pudo entrar: ' + error.message);
        throw e;
      }
      return data.session;
    },
    async salir() { await sb.auth.signOut(); },

    /* ----- carga completa ----- */
    async cargarTodo() {
      const [cuentas, clientes, recurrentes, movimientos, prefs] = await Promise.all([
        leerTabla('cuentas'), leerTabla('clientes'), leerTabla('recurrentes'), leerTabla('movimientos'),
        sb.from('preferencias').select('ocultar').maybeSingle()
      ]);
      fallo(prefs.error);
      return {
        cuentas: cuentas.map(TABLAS.cuentas.aApp),
        clientes: clientes.map(TABLAS.clientes.aApp),
        recurrentes: recurrentes.map(TABLAS.recurrentes.aApp),
        movs: movimientos.map(TABLAS.movimientos.aApp),
        ocultar: !!(prefs.data && prefs.data.ocultar)
      };
    },

    /*
     * Guarda la diferencia entre "previo" (ultimo estado guardado) y "actual".
     * Devuelve sin error si todo quedo guardado; si falla, lanza el error y
     * la app vuelve a intentar mas tarde con el mismo "previo".
     */
    async sincronizar(actual, previo) {
      const cambios = {};
      for (const tabla of ORDEN_GUARDAR) {
        const conv = TABLAS[tabla].aBase;
        const antes = new Map((previo[EN_APP[tabla]] || []).map(x => [x.id, JSON.stringify(conv(x))]));
        const ahora = (actual[EN_APP[tabla]] || []).map(conv);
        const idsAhora = new Set(ahora.map(x => x.id));
        cambios[tabla] = {
          subir: ahora.filter(x => antes.get(x.id) !== JSON.stringify(x)),
          borrar: [...antes.keys()].filter(id => !idsAhora.has(id))
        };
      }
      for (const tabla of ORDEN_GUARDAR) {
        const { subir } = cambios[tabla];
        for (let i = 0; i < subir.length; i += 500) {
          const { error } = await sb.from(tabla).upsert(subir.slice(i, i + 500));
          fallo(error);
        }
      }
      for (const tabla of ORDEN_BORRAR) {
        const { borrar } = cambios[tabla];
        if (borrar.length) { const { error } = await sb.from(tabla).delete().in('id', borrar); fallo(error); }
      }
      if (!!actual.ocultar !== !!previo.ocultar) {
        const { error } = await sb.from('preferencias').upsert({ ocultar: !!actual.ocultar });
        fallo(error);
      }
    }
  };
})();
