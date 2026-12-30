/**
 * Lo que cambió en cada versión, de la más nueva a la más vieja. Lo lee la gente en
 * Configuración: se escribe por lo que notan, sin jerga. `scripts/release.sh` no
 * saca una versión sin su entrada.
 */
export interface Release {
  version: string;
  date: string;
  notes: string[];
}

export const CHANGELOG: Release[] = [
  {
    version: "1.29.0",
    date: "2026-12-30",
    notes: [
      "Botón Hoy en Egresos y en el resumen de la tarjeta: ves sólo lo de hoy, o que todavía no cargaste nada.",
      "En Ventas, si estás mirando otro día, volvés a hoy con un toque.",
    ],
  },
  {
    version: "1.28.4",
    date: "2026-12-12",
    notes: [
      "Inicio dice al lado de la fecha si estás en tu hogar o en tu negocio.",
      "Con varias cuentas, el nombre en Inicio se toca para pasar a otra.",
    ],
  },
  {
    version: "1.28.3",
    date: "2026-12-12",
    notes: [
      "Los avisos llegan a los últimos 5 celulares o computadoras donde abriste tood.",
    ],
  },
  {
    version: "1.28.2",
    date: "2026-12-12",
    notes: [
      "Al agregar una cuenta desde la app instalada, la cuenta nueva abre en Inicio.",
    ],
  },
  {
    version: "1.28.1",
    date: "2026-12-12",
    notes: [
      "En el iPhone, con la app instalada, \"Agregar cuenta\" ya no se queda esperando después de elegir el correo.",
    ],
  },
  {
    version: "1.28.0",
    date: "2026-12-12",
    notes: [
      "Varias cuentas en el mismo celular: en Configuración → \"Tu cuenta\", \"Agregar cuenta\" entra con otro correo, y pasás de una a otra sin volver a iniciar sesión. Con más de una, \"Más\" las muestra arriba para cambiar de un toque.",
      "Te llegan los avisos de todas tus cuentas, cada uno con el nombre de la suya.",
      "WhatsApp: podés vincular el mismo número en tu hogar y en tu negocio. Las ventas van al negocio; para los gastos te pregunta la primera vez a cuál van, y podés decir «de negocio» o «de casa».",
    ],
  },
  {
    version: "1.27.1",
    date: "2026-12-11",
    notes: [
      "Negocio: los textos de \"Tu próximo paso\" son más cortos y directos.",
    ],
  },
  {
    version: "1.27.0",
    date: "2026-12-11",
    notes: [
      "Negocio: \"Tu próximo paso\" en Inicio. Una tarjeta te propone, de a una, lo que todavía no probaste: activar los avisos, vincular tu WhatsApp, cargar productos, armar la lista de precios y más.",
      "También te acompaña en el día: si pasa un rato sin ventas te pregunta si vendiste algo, y al terminar te recuerda cerrar la caja. Te llega como aviso al celular, tres por día como mucho.",
      "\"Después\" la deja para más tarde y \"No\" la saca para siempre. \"Reiniciar guía\", en Configuración, las vuelve a mostrar.",
    ],
  },
  {
    version: "1.26.2",
    date: "2026-12-11",
    notes: [
      "Arreglos internos para publicar Compras.",
    ],
  },
  {
    version: "1.26.1",
    date: "2026-12-11",
    notes: [
      "Egresos: en el gasto de una compra el comprobante va al lado del proveedor, y el proveedor ya no se repite en la lista.",
    ],
  },
  {
    version: "1.26.0",
    date: "2026-12-11",
    notes: [
      "Egresos: el gasto de una compra muestra el proveedor, cómo pagaste, el comprobante y lo que compraste, como la ficha de una venta.",
      "Al finalizar una compra volvés a Compras, con todas tus listas.",
    ],
  },
  {
    version: "1.25.7",
    date: "2026-12-11",
    notes: [
      "Compras: al finalizar te pregunta si vas a volver a comprar con esa lista, para mantenerla o borrarla.",
    ],
  },
  {
    version: "1.25.6",
    date: "2026-12-11",
    notes: [
      "Compras: la pantalla de cómo pagaste quedó más limpia.",
    ],
  },
  {
    version: "1.25.5",
    date: "2026-12-11",
    notes: [
      "Compras: en el número del comprobante el guion se pone solo, y al terminar se completa con ceros (0001-00001234).",
    ],
  },
  {
    version: "1.25.4",
    date: "2026-12-11",
    notes: [
      "Compras: al finalizar, los costos que cambian se ven juntos y el detalle se abre con \"Ver detalle\".",
    ],
  },
  {
    version: "1.25.3",
    date: "2026-12-11",
    notes: [
      "Compras: un proveedor que todavía no existe se marca como \"Nuevo proveedor\". Si elegís uno que ya tenías con otro nombre, la lista pasa a llamarse como él.",
    ],
  },
  {
    version: "1.25.2",
    date: "2026-12-11",
    notes: [
      "Compras: el tipo de comprobante elegido se ve más limpio.",
    ],
  },
  {
    version: "1.25.1",
    date: "2026-12-11",
    notes: [
      "Compras: el aviso de compra en curso ahora es violeta.",
    ],
  },
  {
    version: "1.25.0",
    date: "2026-12-11",
    notes: [
      "Finalizar una compra es más simple: ves el total (el detalle se abre si querés), elegís el proveedor, cómo pagaste con botones grandes y, al final, qué pasa con la lista.",
      "Podés anotar los datos del comprobante: tipo de factura, punto de venta y número. Es opcional y queda en el gasto.",
      "Si no actualizás los costos al finalizar, Productos te los propone para revisarlos después.",
    ],
  },
  {
    version: "1.24.0",
    date: "2026-12-11",
    notes: [
      "Compras: los productos que ya tenés llevan el chip \"Suma al stock\". Lo que anotaste a mano entra al stock si marcás \"Agregar al stock de ventas\": al finalizar se crea como producto de reventa con lo que pagaste como costo.",
      "Una compra en curso se ve con un chip en el listado de listas y dentro de la lista.",
    ],
  },
  {
    version: "1.23.2",
    date: "2026-12-11",
    notes: [
      "Compras: la fecha de la compra está al lado del título. Tocala para cambiarla.",
    ],
  },
  {
    version: "1.23.1",
    date: "2026-12-11",
    notes: [
      "Compras: la pantalla de la compra en curso quedó más limpia arriba.",
    ],
  },
  {
    version: "1.23.0",
    date: "2026-12-11",
    notes: [
      "Compras: tocá \"Iniciar compra\" en una lista y cargá cuánto llevaste y a qué costo. La fecha es hoy, y la podés cambiar.",
      "Sumá el IVA, percepciones o un descuento para que el total cierre con la factura.",
      "Se guarda sola: si salís, la lista queda \"Compra en curso\" y la retomás cuando quieras.",
      "Al finalizar, se carga el gasto, entra el stock y, si querés, se actualizan los costos. Elegís el proveedor y si la lista queda igual, vacía o se borra.",
    ],
  },
  {
    version: "1.22.1",
    date: "2026-12-11",
    notes: [
      "Negocio nuevo: después de cargar tu primera venta o el total del día, una guía te muestra qué mirar en Inicio y cómo cargar la próxima con el +.",
    ],
  },
  {
    version: "1.22.0",
    date: "2026-12-11",
    notes: [
      "Negocio: nueva sección Compras, en Más. Armá una lista por proveedor o por lugar, sumale productos o lo que necesites, y mandala por WhatsApp.",
      "Cuando algo se está acabando, \"Reponer\" en Inicio lo anota en su lista con la cantidad que pedís, y deja de avisarte.",
      "Cada producto recuerda en qué lista se repone; se cambia editando el producto.",
    ],
  },
  {
    version: "1.21.0",
    date: "2026-12-11",
    notes: [
      "Negocio nuevo: Inicio te pregunta si vendiste algo y abre la venta o el cierre de caja ahí mismo, sin nada que configurar antes.",
      "Si vendés algo que todavía no es un producto, te ofrece agregarlo, cargar cuánto hay y avisarte cuando se esté acabando.",
      "Ya no hay una lista de precios \"General\": al cargar tu primer producto con costo te lleva a crear la primera.",
      "Ventas: cada venta muestra arriba cómo se cobró y abajo lo que se vendió. El total se suma solo apenas lo vendido tiene precio.",
      "El mínimo de stock se cambia editando el producto, y los textos que escribís empiezan con mayúscula.",
    ],
  },
  {
    version: "1.20.5",
    date: "2026-12-10",
    notes: [
      "Bot de WhatsApp: si le contás algo sin decir cuánto ni en qué, te pregunta lo que le falta en vez de mandarte la ayuda entera.",
    ],
  },
  {
    version: "1.20.4",
    date: "2026-12-10",
    notes: [
      "Bot de WhatsApp: un comprobante de pago con QR se carga como gasto en el comercio, en vez de confundirlo con plata que te entró.",
    ],
  },
  {
    version: "1.20.3",
    date: "2026-12-10",
    notes: [
      "El bot de WhatsApp vuelve a escuchar audios: mandale “gasté 12 lucas en la verdulería” hablado y lo anota.",
    ],
  },
  {
    version: "1.20.2",
    date: "2026-12-10",
    notes: [
      "Bot de WhatsApp: si mandás un comprobante a tu nombre, como un pago con QR, te pregunta si fue un gasto, plata que te entró o un pase entre tus cuentas, en vez de cargarlo como ingreso.",
    ],
  },
  {
    version: "1.20.1",
    date: "2026-12-08",
    notes: [
      "El bot de WhatsApp deja de escuchar audios por ahora: si le mandás uno, te pide que se lo escribas.",
    ],
  },
  {
    version: "1.20.0",
    date: "2026-12-08",
    notes: [
      "Negocio: el bloque de arriba de Inicio quedó más simple: lo vendido hoy y en cuántas ventas. Cómo te pagaron está en el mes, más abajo, y el cierre del día, en Ventas.",
    ],
  },
  {
    version: "1.19.0",
    date: "2026-12-08",
    notes: [
      "Negocio: a las 9 de la mañana te llega un aviso al celular con las cuentas corrientes que vencen ese día y cuánto te tienen que pagar. Si ya te pagaron, no llega. Para recibirlo, activá las notificaciones en Configuración.",
    ],
  },
  {
    version: "1.18.0",
    date: "2026-12-08",
    notes: [
      "Negocio: lo que vence de las cuentas corrientes aparece en el Calendario, con un punto ámbar el día que te tienen que pagar y cuánto falta. Tocalo y abre la ficha del cliente.",
      "Negocio: cuando el cliente paga, el vencimiento sale solo del calendario.",
    ],
  },
  {
    version: "1.17.0",
    date: "2026-12-08",
    notes: [
      "Negocio: en cada lista de precios, \"Elegir qué productos van\" te deja tildar los que se venden en esa lista y destildar los que quedan afuera, todos de una vez. Lo que queda afuera tampoco aparece en su catálogo.",
      "Negocio: si sacás de una lista un producto con precio fijo y después lo volvés a poner, vuelve con ese precio.",
    ],
  },
  {
    version: "1.16.1",
    date: "2026-12-08",
    notes: [
      "Negocio: la venta ya no pide el cliente. Se elige sólo al cobrar con \"A cuenta\", que ahora aparece siempre, aunque tengas un solo medio de pago.",
      "Negocio: un cliente que está al día se archiva con un toque desde su ficha. Si todavía debe, la ficha te lo dice.",
    ],
  },
  {
    version: "1.16.0",
    date: "2026-12-08",
    notes: [
      "Negocio: por WhatsApp podés decir cuándo te paga lo que se lleva a cuenta: \"vendí 3 empanadas a cuenta de Juan para el viernes\", \"a 30 días\", \"paga el 20\". Si te olvidaste, contestá *vence el viernes* después de cargarla.",
      "Negocio: por WhatsApp también se puede dejar a cuenta sólo una parte: \"vendí 4 empanadas 6000, pagó 2000 y el resto a cuenta de Juan\" o \"2000 mp y 1000 a cuenta de Marta\".",
    ],
  },
  {
    version: "1.15.0",
    date: "2026-12-08",
    notes: [
      "Negocio: la pantalla de lo que te deben se llama ahora Cuentas corrientes.",
      "Negocio: los empleados también ven Cuentas corrientes y pueden cobrar. Editar o archivar un cliente sigue siendo del dueño.",
      "Negocio: el bot de WhatsApp entiende las cuentas corrientes: \"vendí 3 empanadas a cuenta de Juan\", \"fiado a Marta 2 cocas\", \"Juan me pagó 5 lucas\", \"cuánto me debe Juan\" y \"quién me debe\". *deshacer* también borra un cobro.",
      "Negocio: tu asistente de IA conectado puede ver lo que te debe cada uno, cargar ventas a cuenta y cobros, y anotar clientes.",
      "Negocio: después de una venta a cuenta, la lista ya muestra lo que debe el cliente y cuándo vence. Antes decía \"Al día\" hasta que abrías su ficha.",
    ],
  },
  {
    version: "1.14.0",
    date: "2026-12-08",
    notes: [
      "Negocio: ventas a cuenta. Al cobrar, \"A cuenta\" deja la venta anotada a nombre de un cliente, con la fecha en que te la paga si querés. El cliente se crea ahí mismo, sólo con el nombre.",
      "Negocio: nueva pantalla Cuentas corrientes, en Más. Ves cuánto te debe cada uno y qué está vencido, cobrás lo que te pagan y le mandás el saldo por WhatsApp.",
      "Negocio: lo que queda a cuenta no suma a la caja del día: suma el día que te lo pagan. En Ventas ves cuánto quedó a cuenta y cuánto cobraste de cuentas, y en Inicio, si alguien tiene una deuda vencida.",
      "Negocio: un cliente puede tener su lista de precios, y al elegirlo en una venta los precios cambian a esa lista.",
    ],
  },
  {
    version: "1.13.3",
    date: "2026-12-08",
    notes: [
      "Negocio: Tarjetas ya no aparece en el menú ni en el +, y un egreso ya no pregunta si fue con tarjeta. Lo que ya habías cargado con tarjeta sigue en Egresos.",
    ],
  },
  {
    version: "1.13.2",
    date: "2026-12-08",
    notes: [
      "Negocio: al actualizar precios, los precios fijos que un producto tiene en tus listas suben con él. Antes quedaban como estaban, y en Productos seguías viendo el precio viejo. Si alguna vez no querés que se muevan, se apaga en la misma hoja.",
      "Negocio: en el formulario del producto, \"Ver los precios de venta\" muestra los precios fijos de cada lista, que son los que se cobran.",
      "Negocio: la tarjeta del catálogo compartido ya no muestra el link: lo copiás con \"Copiar link\".",
    ],
  },
  {
    version: "1.13.1",
    date: "2026-12-08",
    notes: [
      "Negocio: cada lista de precios muestra arriba su regla en grande (\"+40%\" o \"Al costo\") y cuántos productos tienen precio fijo o quedan afuera. Editarla y hacerla predeterminada están en el menú ⋮.",
      "Negocio: al actualizar precios, los productos con un precio fijo en tu lista predeterminada dicen \"fijo en la lista\": se actualizan, pero se siguen vendiendo a ese precio hasta que lo cambies en la lista.",
      "Negocio: la tarjeta del catálogo quedó más corta.",
    ],
  },
  {
    version: "1.13.0",
    date: "2026-12-08",
    notes: [
      "Negocio: cada lista de precios se puede compartir como catálogo. Es un link con tus productos, sus fotos y los precios de esa lista, donde tus clientes arman el pedido y te lo mandan por WhatsApp.",
      "Negocio: \"Copiar mensaje\" arma el texto con los productos, sus precios y el link, listo para pegar en un chat o en una lista de difusión de tu WhatsApp.",
      "Negocio: el tope de 20 listas de precios cuenta sólo las activas.",
    ],
  },
  {
    version: "1.12.0",
    date: "2026-12-07",
    notes: [
      "Negocio: un elaborado puede llevar directo su precio de venta, que vale igual en todas las listas. Si preferís, sigue yendo por costo.",
      "Negocio: en Precios, \"Actualizar precios\" sube o baja de una vez el costo o el precio de venta de todos tus productos, de los de reventa, de los elaborados o de los que elijas, por porcentaje o por monto. Antes de aplicar ves cómo queda cada uno, y después lo podés deshacer.",
      "Negocio: cuando una compra te cuesta distinto que el costo cargado, la app te avisa y lo actualizás con un toque. Nunca lo cambia sola.",
      "Negocio: en la ficha de cada producto, \"Cómo cambió el precio\" muestra cada cambio de costo o de precio.",
    ],
  },
  {
    version: "1.11.2",
    date: "2026-12-07",
    notes: [
      "Negocio: el formulario del producto va en otro orden: primero la foto y el nombre, después si es elaborado o reventa y cómo se vende, y al final el costo y el código.",
    ],
  },
  {
    version: "1.11.1",
    date: "2026-12-07",
    notes: [
      "Negocio: en el formulario del producto, los precios de cada lista se ven tocando \"Ver los precios de venta\", en vez de todos en una línea debajo del costo.",
    ],
  },
  {
    version: "1.11.0",
    date: "2026-12-07",
    notes: [
      "Negocio: listas de precios. Cada producto lleva su costo, y cada lista es el costo más un margen, redondeado como quieras. Se arman en Precios, desde Más.",
      "Negocio: en una lista podés fijarle otro precio a un producto o sacarlo de esa lista. La predeterminada es la que usa una venta si no elegís otra.",
      "Negocio: al cargar una venta podés elegir con qué lista cobrar. El precio que tenían tus productos pasó a ser su costo.",
    ],
  },
  {
    version: "1.10.0",
    date: "2026-12-07",
    notes: [
      "Negocio: los productos pueden tener foto. Tocá el recuadro al lado del nombre para sacarla o elegirla de la galería. Se ve en la lista y en la ficha.",
      "Negocio: en Productos, el + ofrece primero \"Nuevo producto\", para cargar el catálogo sin sumar stock.",
    ],
  },
  {
    version: "1.9.4",
    date: "2026-12-07",
    notes: [
      "Negocio: al cargar una venta se sugieren los 6 productos que más vendés. Los demás se buscan con la lupa del principio de la fila.",
    ],
  },
  {
    version: "1.9.3",
    date: "2026-12-07",
    notes: [
      "Negocio: en la ficha de un producto quedan dos botones: Produje (o Ingreso, si es de reventa) y Ajustar. Ajustar junta contar lo que hay y cargar merma.",
    ],
  },
  {
    version: "1.9.2",
    date: "2026-12-07",
    notes: [
      "Negocio: cada producto tiene su propio color en \"Lo más vendido\" de Inicio, distinto del de los demás. Antes eran todos violetas.",
    ],
  },
  {
    version: "1.9.1",
    date: "2026-12-07",
    notes: [
      "Negocio: las ventas vuelven a verse como una lista. Tocar una abre su detalle, también desde Inicio, donde antes te devolvía a la misma pantalla.",
      "Negocio: en el detalle de una venta, la fecha y la hora van arriba con cómo te pagaron a la derecha, y abajo la lista de productos con su precio.",
    ],
  },
  {
    version: "1.9.0",
    date: "2026-12-07",
    notes: [
      "Negocio: cada venta se ve como una tarjeta con el monto y el detalle de lo que se vendió. Arriba van el día y la hora, y a la derecha cómo te pagaron.",
    ],
  },
  {
    version: "1.8.0",
    date: "2026-12-07",
    notes: [
      "Negocio: al crear un producto elegís cómo se vende: por unidad, por porción o por kilo.",
      "Negocio: lo que se vende por kilo se cobra poniendo los kilos (por ejemplo 0,75), y el total se calcula solo.",
      "Negocio: la producción, el conteo, la merma y el stock se cargan y se muestran en kilos o porciones según el producto.",
    ],
  },
  {
    version: "1.7.0",
    date: "2026-12-07",
    notes: [
      "Negocio: la barra de abajo tiene el + en el medio, como en el hogar. Con él cargás una venta, lo que entró o produjiste, o un gasto. Egresos pasó a \"Más\".",
      "Negocio: en \"Entró mercadería o produje\", si el producto no existe lo creás ahí mismo y sumás la cantidad en el mismo paso.",
      "Negocio: en Productos, tocá un producto para ver cuánto hay y sus últimos movimientos, contar lo que queda, cargar merma o editarlo. Podés buscar y ver sólo lo que tiene poco stock.",
    ],
  },
  {
    version: "1.6.1",
    date: "2026-12-07",
    notes: [
      "Negocio: el escáner ya no traba la app después de cargar varias cosas seguidas, y vuelve a abrir la cámara al instante.",
      "Negocio: en el iPhone la cámara usa el lente principal y ya no hace zoom sola. Si no enfoca, alejá un poco el código.",
    ],
  },
  {
    version: "1.6.0",
    date: "2026-12-07",
    notes: [
      "Negocio: si un producto no tiene código, tocá \"Generar\" en el escáner. Aparece un código de barras nuevo y con \"Listo\" queda puesto en el producto.",
      "Negocio: el formulario de producto es más corto: el campo se llama \"Código\" y Elaborado/Reventa ya no lleva explicación.",
    ],
  },
  {
    version: "1.5.1",
    date: "2026-12-07",
    notes: [
      "Negocio: si agregaste un vencimiento o una nota al cargar stock, lo sacás con \"Quitar\" sin cancelar todo.",
    ],
  },
  {
    version: "1.5.0",
    date: "2026-12-07",
    notes: [
      "Negocio: al cargar producción o un ingreso de mercadería podés anotar cuándo vence, con \"+ Vencimiento\". Se ve en el historial del producto.",
      "Negocio: la producción pide la fecha de producción, y la nota quedó como opcional detrás de \"+ Nota\".",
    ],
  },
  {
    version: "1.4.2",
    date: "2026-12-07",
    notes: [
      "Negocio: los medios de pago están en Configuración, en su propia sección \"Preferencias de mi negocio\".",
    ],
  },
  {
    version: "1.4.1",
    date: "2026-12-07",
    notes: [
      "Negocio: al vender \"Otra cosa\", el precio va en un campo a la vista, igual que la descripción.",
    ],
  },
  {
    version: "1.4.0",
    date: "2026-12-07",
    notes: [
      "Negocio: al tocar Cobrar elegís cómo te pagaron. Si usás un solo medio, cobra directo.",
      "Negocio: en Configuración → Medios de pago prendés los que usás, apagás los que no y agregás los tuyos, como Cuenta DNI.",
      "Negocio: en una venta, los productos van en una sola fila que se desliza, primero los que más vendés.",
    ],
  },
  {
    version: "1.3.2",
    date: "2026-12-07",
    notes: [
      "Negocio: en una venta, el botón para escanear está al lado del total, más grande y a la vista.",
    ],
  },
  {
    version: "1.3.1",
    date: "2026-12-07",
    notes: [
      "Negocio: en una venta, escanear un producto cierra la cámara y lo deja cargado. Para sumar otro, tocá \"Escanear\" de nuevo.",
    ],
  },
  {
    version: "1.3.0",
    date: "2026-12-07",
    notes: [
      "Negocio: escaneá el código de barras con la cámara del celular. En Productos cargás lo que entró de cada producto, uno detrás del otro, y si el código es nuevo creás el producto ahí mismo.",
      "Negocio: en una venta, \"Escanear\" suma los productos por su código. Con una pistola lectora conectada se suman sin tocar nada.",
    ],
  },
  {
    version: "1.2.3",
    date: "2026-11-30",
    notes: [
      "Si creaste tu cuenta y al día siguiente todavía no anotaste nada, el bot de WhatsApp te escribe una sola vez para mostrarte cómo empezar.",
    ],
  },
  {
    version: "1.2.2",
    date: "2026-11-13",
    notes: [
      "Un recibo de sueldo que mandás por WhatsApp toma la fecha de pago, no la del depósito de aportes.",
      "Si un ingreso que cargás por WhatsApp queda en otro mes, el bot te dice en cuál y cómo cambiarlo.",
    ],
  },
  {
    version: "1.2.1",
    date: "2026-11-13",
    notes: [
      "El bot de WhatsApp baja tus fotos, PDFs y audios por un camino más corto y más estable.",
    ],
  },
  {
    version: "1.2.0",
    date: "2026-11-13",
    notes: [
      "Gastos recurrentes: marcá una suscripción, el alquiler o el gimnasio con \"Se repite todos los meses\" y el mes siguiente aparece solo, para que lo confirmes o le cambies el monto.",
      "Un recurrente a confirmar ya suma en el mes. Lo ves en el calendario, y si se pasó la fecha, Inicio te lo pide.",
      "Si un mes no vino, elegís si sigue el mes que viene o lo das de baja.",
      "Al subir el resumen de la tarjeta, los recurrentes que vinieron se confirman con el monto del banco.",
      "Lo que tenías marcado como Recurrente en tus tarjetas de octubre o noviembre ya tiene el mes siguiente a confirmar.",
      "Los recurrentes en dólares también se pueden cargar en la tarjeta.",
    ],
  },
  {
    version: "1.1.1",
    date: "2026-11-13",
    notes: [
      "Una compra con tarjeta que mandás por WhatsApp va al resumen del mes, aunque un resumen futuro ya tenga fecha de cierre.",
    ],
  },
  {
    // Las 15 tandas de la beta se resumen acá: quien viene de producción ve qué cambió, no cada prueba.
    version: "1.1.0",
    date: "2026-11-11",
    notes: [
      "tood tiene un diseño nuevo en todas las pantallas.",
      "Inicio te cuenta cuánto te queda para gastar hasta fin de mes y cómo viene el día.",
      "Ingresos y egresos ahora están juntos en Movimientos.",
      "Hipoteca pasó a ser Créditos: además del hipotecario, préstamos personales, prendarios, planes de ahorro y plata que te prestó alguien.",
      "Objetivos: ponele monto y fecha a algo que quieras, y te dice cuánto apartar por mes. Con una cuota fija, Inicio te avisa el día que toca.",
      "Inversiones: plazos fijos, cuentas remuneradas, fondos, acciones, cripto o efectivo, con cuánto valen hoy y cuánto ganaste.",
      "El + del centro ofrece primero lo que se agrega en la pantalla donde estás.",
      "Las guías esperan a que cierres un formulario y aparecen una sola vez.",
      "Cerrar sesión y la versión de la app están en Configuración.",
    ],
  },
  {
    version: "1.0.7",
    date: "2026-11-06",
    notes: [
      "Preparamos los objetivos con una cuota fija por mes, que llega pronto.",
    ],
  },
  {
    version: "1.0.6",
    date: "2026-11-06",
    notes: [
      "Preparamos Inversiones para fondos que rinden: se va a poder rescatar más de lo que pusiste.",
    ],
  },
  {
    version: "1.0.5",
    date: "2026-11-06",
    notes: [
      "Preparamos la app para Inversiones, que llega pronto.",
    ],
  },
  {
    version: "1.0.4",
    date: "2026-11-06",
    notes: [
      "Preparamos la app para Créditos y Ahorro, que llegan pronto.",
    ],
  },
  {
    version: "1.0.3",
    date: "2026-11-05",
    notes: [
      "La hipoteca deja de registrar cuotas cuando llega a la última.",
      "La cuota se registra con la fecha de la Argentina, no con la del servidor.",
    ],
  },
  {
    version: "1.0.2",
    date: "2026-11-05",
    notes: [
      "Si WhatsApp tarda en entregar una foto, un PDF o un audio, el bot vuelve a intentar antes de pedirte que lo mandes de nuevo.",
    ],
  },
  {
    version: "1.0.1",
    date: "2026-11-05",
    notes: [
      "En el bot podés corregir como hablás: \"me equivoqué, eran 35.000\" o \"fue descartables\".",
      "El bot entiende categoría y descripción en un mismo mensaje.",
      "Un reintegro se carga como ingreso, aunque no digas \"cobré\".",
    ],
  },
  {
    version: "1.0.0",
    date: "2026-11-05",
    notes: [
      "Empezamos a numerar las versiones de tood.",
      "Podés cargar gastos e ingresos por audio en el bot de WhatsApp.",
      "Cada fila dice quién la cargó, si en tu hogar son varias personas.",
    ],
  },
];
