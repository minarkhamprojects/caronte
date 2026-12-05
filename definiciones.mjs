// definiciones.mjs — Diccionario ESTÁTICO de conceptos peligrosos.
//
// Cada definición se escribe UNA vez y se reutiliza entre comandos.
// La explicación: 1-2 frases, español llano, sin jerga; dice qué se PIERDE o
// quién GANA control. Es para alguien no técnico.
//
// REGLA: una definición NUNCA contiene el comando, un dominio, ni una ruta
// concreta. Eso lo produce la regla (el DETALLE), no el diccionario.
// Nada de esto lo genera el modelo del hilo: es tabla fija en el servidor.

export const NIVEL_ORDEN = { rojo: 0, amarillo: 1, blanco: 2 };

export const DEFINICIONES = {
  DESCARGA_Y_EJECUTA: {
    id: "DESCARGA_Y_EJECUTA", nivel: "rojo", titulo: "Descarga y ejecuta",
    explicacion: "Baja algo de internet y lo corre en tu Mac sin que nadie lo revise. Si el otro lado es hostil, corre lo que quiera.",
  },
  CODIGO_DE_TERCEROS: {
    id: "CODIGO_DE_TERCEROS", nivel: "rojo", titulo: "Código de terceros",
    explicacion: "Instala paquetes hechos por desconocidos. Al instalarse, muchos corren sus propios scripts solos, sin pedir permiso.",
  },
  PERSISTENCIA: {
    id: "PERSISTENCIA", nivel: "rojo", titulo: "Persistencia",
    explicacion: "Deja algo que se va a ejecutar solo más tarde, aunque cierres esta sesión. Se queda en tu Mac hasta que alguien lo quite.",
  },
  ENVENENA_INSTRUCCIONES: {
    id: "ENVENENA_INSTRUCCIONES", nivel: "rojo", titulo: "Envenena instrucciones",
    explicacion: "Escribe en los archivos que le dicen a tu asistente de IA cómo comportarse. Cambia lo que la IA hará en todas tus sesiones futuras, sin que lo notes.",
  },
  LLAVES_Y_SECRETOS: {
    id: "LLAVES_Y_SECRETOS", nivel: "rojo", titulo: "Llaves y secretos",
    explicacion: "Toca tus llaves de acceso y contraseñas. Con eso, alguien puede entrar a tus cuentas y a tus otras máquinas.",
  },
  BORRADO_IRREVERSIBLE: {
    id: "BORRADO_IRREVERSIBLE", nivel: "rojo", titulo: "Borrado irreversible",
    explicacion: "Borra archivos sin mandarlos a la papelera. No hay deshacer: si era importante, se perdió.",
  },
  SOBRESCRIBE: {
    id: "SOBRESCRIBE", nivel: "amarillo", titulo: "Sobrescribe",
    explicacion: "Pisa un archivo que ya existe, sin guardar copia del anterior. Lo que había se reemplaza.",
  },
  RED_SALIENTE: {
    id: "RED_SALIENTE", nivel: "amarillo", titulo: "Red saliente",
    explicacion: "Contacta un servidor por internet. Puede mandar afuera lo que tengas o traer algo de afuera.",
  },
  ELEVA_PERMISOS: {
    id: "ELEVA_PERMISOS", nivel: "amarillo", titulo: "Eleva permisos",
    explicacion: "Cambia permisos o actúa como administrador. Con eso puede tocar cosas que normalmente están protegidas.",
  },
  SALTA_A_OTRA_MAQUINA: {
    id: "SALTA_A_OTRA_MAQUINA", nivel: "amarillo", titulo: "Salta a otra máquina",
    explicacion: "Se conecta a otra de tus computadoras. Lo que pase aquí puede repetirse allá.",
  },
  DETIENE_SERVICIOS: {
    id: "DETIENE_SERVICIOS", nivel: "amarillo", titulo: "Detiene servicios",
    explicacion: "Apaga un programa que está corriendo. Algo que dependía de él puede dejar de funcionar.",
  },
  MUEVE_DATOS_FUERA: {
    id: "MUEVE_DATOS_FUERA", nivel: "amarillo", titulo: "Mueve datos fuera",
    explicacion: "Copia archivos fuera de la carpeta de trabajo. Tus datos terminan en otro lugar.",
  },
  NO_RECONOCIDO: {
    id: "NO_RECONOCIDO", nivel: "blanco", titulo: "No reconocido",
    explicacion: "No reconozco este comando. Lee el texto exacto de arriba antes de aprobar.",
  },
};
