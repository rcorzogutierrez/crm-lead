import { LegalTexts } from './legal-content';

export const legalEs: LegalTexts = {
  privacy: {
    title: 'Política de privacidad',
    summary: [
      'Guardamos solo lo que hace falta para que tu equipo dé seguimiento a sus clientes: tu cuenta y los datos que tu empresa carga en {app}.',
      'No vendemos datos personales, no los compartimos para publicidad y no usamos cookies de publicidad ni de analítica.',
      'Los datos viven en Google Cloud (Firebase), en Estados Unidos. Los avisos por email salen a través de Resend.',
      'Puedes pedir una copia de tus datos, corregirlos o borrarlos escribiendo a {email}.',
    ],
    sections: [
      {
        id: 'who-we-are',
        title: 'Quiénes somos',
        blocks: [
          '{app} es un CRM para equipos pequeños de ventas: registra clientes potenciales (negocios), sus contactos y las próximas acciones de seguimiento. Lo ofrece {operator} (“nosotros”), una corporación de {state} con sede en {city}, Estados Unidos.',
          'Esta política explica qué datos personales trata {app}, para qué, con quién se comparten y qué puedes hacer con ellos. Se aplica a la aplicación web, a sus emails y a los formularios que envían datos a {app}.',
        ],
      },
      {
        id: 'roles',
        title: 'Tu empresa y nosotros',
        blocks: [
          'Cada empresa que usa {app} tiene su propio espacio. Los datos de sus clientes y prospectos (contactos, negocios, historial, facturas) los decide y los carga esa empresa: ella es la responsable de esos datos y nosotros los tratamos por su cuenta, solo para prestarle el servicio. En términos de la ley de California, actuamos como su proveedor de servicios (“service provider”).',
          'De los datos de tu propia cuenta y de las solicitudes de acceso que recibimos en el login, los responsables somos nosotros.',
          'Si eres cliente o prospecto de una empresa que usa {app} y quieres saber qué datos tiene de ti, o que los borre, lo más rápido es pedírselo a esa empresa. También puedes escribirnos y la avisaremos.',
        ],
      },
      {
        id: 'data',
        title: 'Qué datos guardamos',
        blocks: [
          {
            list: [
              [
                'Tu cuenta',
                'nombre, email, foto de perfil (si entras con Google), la empresa o empresas a las que perteneces, tu rol (administrador o vendedor) y si tu acceso está activo. La contraseña la guarda Firebase Authentication cifrada; nosotros nunca la vemos.',
              ],
              [
                'Entradas y salidas',
                'la fecha y hora de tu último inicio y cierre de sesión, y si la sesión se cerró por inactividad. Lo ven los administradores de tu empresa.',
              ],
              [
                'Lo que tu empresa carga',
                'contactos (nombre, empresa, email, teléfono, dirección, notas), negocios con su servicio y precio, el historial de llamadas, mensajes, reuniones y notas, las próximas acciones, el catálogo, los datos de la empresa y las facturas con sus pagos (importe, método y fecha; nunca números de tarjeta ni de cuenta). También los listados de contactos que importa.',
              ],
              [
                'Formularios de los sitios web de tu empresa',
                'si tu empresa conecta su sitio, lo que la persona escribe en el formulario (nombre, email, teléfono, empresa, mensaje y las preguntas propias del formulario), la página desde la que lo envió y las etiquetas de campaña (UTM) de la dirección.',
              ],
              [
                'Solicitudes de acceso',
                'si pides acceso desde el login: nombre, empresa, email, teléfono y mensaje (estos dos, opcionales) y el idioma de la página.',
              ],
              [
                'Registro de borrados',
                'cuando un administrador borra algo, {app} guarda una copia de lo borrado, quién lo hizo y cuándo, para que la empresa pueda revisar o recuperar un error.',
              ],
              [
                'Datos técnicos',
                'Google, que aloja {app}, registra datos técnicos de cada petición (como la dirección IP y el navegador) para operar y proteger el servicio. Nosotros no los usamos para seguirte ni para perfilarte.',
              ],
            ],
          },
          'No pedimos datos sensibles (como números de seguro social, datos de salud o de tarjetas) y te pedimos que no los guardes en {app}.',
        ],
      },
      {
        id: 'use',
        title: 'Para qué los usamos',
        blocks: [
          {
            list: [
              'Darte acceso y mantener tu sesión: confirmar tu email, recuperar la contraseña y cerrar la sesión tras 10 minutos sin actividad.',
              'Que tu empresa trabaje con sus datos: agenda, negocios, reportes, facturas y la entrada de clientes desde sus sitios web.',
              'Enviar los emails del servicio: confirmación de cuenta, enlaces para la contraseña, avisos de un cliente nuevo que entró por la web y avisos de solicitudes de acceso.',
              'Responder a tu solicitud de acceso y dar soporte.',
              'Proteger el servicio: aplicar los permisos de cada rol, frenar el spam y detectar usos indebidos.',
              'Cumplir obligaciones legales.',
            ],
          },
          'No usamos los datos para publicidad, no los vendemos ni los compartimos con terceros para publicidad basada en tu actividad, y no los usamos para fines distintos de los descritos aquí.',
        ],
      },
      {
        id: 'sharing',
        title: 'Con quién se comparten',
        blocks: [
          'Dentro de tu empresa, cada persona ve lo que le permite su rol: los administradores ven todo; un vendedor ve todos los contactos, pero solo sus propios negocios, historial y próximas acciones.',
          'Fuera de tu empresa, solo con quienes nos ayudan a prestar el servicio y en la medida necesaria:',
          {
            list: [
              [
                'Google (Firebase y Google Cloud)',
                'alojamiento, base de datos, inicio de sesión, funciones del servidor y custodia de claves. Los servidores están en Estados Unidos.',
              ],
              ['Resend', 'envío de los avisos por email.'],
              ['Google Sign-In', 'si eliges entrar con Google, Google nos confirma tu nombre, email y foto.'],
            ],
          },
          'Como administradores de la plataforma, podemos acceder a los datos de una empresa para darle soporte, configurarla o resolver un problema. Lo hacemos solo con ese fin.',
          'También podemos revelar datos si la ley lo exige (por ejemplo, ante una orden judicial) o para proteger los derechos y la seguridad de las personas y del servicio. Si el servicio cambiara de dueño, los datos seguirían protegidos por esta política y te avisaríamos.',
        ],
      },
      {
        id: 'google',
        title: 'Datos de tu cuenta de Google',
        blocks: [
          'Si entras con Google, solo recibimos tu nombre, tu email y tu foto de perfil. Los usamos únicamente para identificarte en {app} y mostrar quién hizo cada cosa. No accedemos a tu correo, tus contactos, tu calendario ni tus archivos de Google.',
          'El uso que hacemos de la información recibida de las API de Google cumple la Política de datos de usuario de los servicios de API de Google, incluidos los requisitos de uso limitado. No la transferimos a terceros salvo para prestar el servicio, no la usamos para publicidad y nadie la lee salvo para dar soporte con tu permiso, por seguridad o por obligación legal.',
        ],
      },
      {
        id: 'storage',
        title: 'Almacenamiento en tu navegador',
        blocks: [
          '{app} no usa cookies de publicidad ni de analítica. Guarda en tu navegador solo lo necesario para funcionar: la sesión iniciada (Firebase Authentication), el idioma elegido, la última empresa en la que entraste, la vista de negocios que prefieres y la hora de tu última actividad (para el cierre por inactividad, compartido entre pestañas). Al cerrar sesión o borrar los datos del sitio en tu navegador, desaparecen.',
        ],
      },
      {
        id: 'retention',
        title: 'Cuánto tiempo los guardamos',
        blocks: [
          'Guardamos los datos mientras tu cuenta o la de tu empresa estén activas, porque son el servicio en sí. Lo que un administrador borra desaparece de la aplicación al momento; su copia en el registro de borrados se queda hasta que la empresa pida eliminarla o cierre su cuenta.',
          'Cuando una empresa deja de usar {app} y nos lo pide, borramos sus datos en un plazo de 45 días, salvo lo que la ley nos obligue a conservar. Las solicitudes de acceso que no prosperan se borran a los 12 meses.',
        ],
      },
      {
        id: 'security',
        title: 'Seguridad',
        blocks: [
          'Toda la comunicación va cifrada (HTTPS). Las reglas de la base de datos comprueban en el servidor quién puede leer o cambiar cada dato, cada empresa está separada de las demás y hay que confirmar el email antes de entrar. Las claves de los sitios web se guardan solo como huella cifrada y las claves de los proveedores, en un almacén de secretos.',
          'Ningún sistema es infalible. Si ocurre un incidente que afecte a tus datos, te avisaremos a ti o a tu empresa como exige la ley.',
        ],
      },
      {
        id: 'rights',
        title: 'Tus derechos',
        blocks: [
          'Según dónde vivas (por ejemplo, en California bajo la CCPA, modificada por la CPRA, o en otros estados con leyes de privacidad), tienes derecho a:',
          {
            list: [
              ['Saber y acceder', 'qué datos tenemos de ti, para qué y con quién los compartimos, y recibir una copia en un formato que puedas llevarte.'],
              ['Corregir', 'datos inexactos. Muchos los puedes cambiar tú mismo en la aplicación.'],
              ['Borrar', 'tus datos, salvo los que debamos conservar por ley.'],
              ['No a la venta', 'oponerte a la venta o al uso compartido de tus datos para publicidad. No hacemos ninguna de las dos cosas.'],
              ['Sin discriminación', 'ejercer estos derechos no cambia el servicio que recibes.'],
            ],
          },
          'Para ejercerlos, escribe a {email} desde el email de tu cuenta o el que nos diste. Puede que te pidamos confirmar tu identidad antes de responder, y una persona autorizada puede hacer la solicitud por ti con tu permiso por escrito. Respondemos en un plazo de 45 días. Si tus datos están en el espacio de una empresa, le pasaremos tu solicitud.',
        ],
      },
      {
        id: 'children',
        title: 'Menores',
        blocks: [
          '{app} es una herramienta de trabajo para empresas y no está dirigida a menores de 16 años. No recogemos a sabiendas datos de menores; si crees que ocurrió, escríbenos y los borraremos.',
        ],
      },
      {
        id: 'changes',
        title: 'Cambios en esta política',
        blocks: [
          'Si cambiamos esta política, actualizaremos la fecha de arriba. Si el cambio es importante, lo avisaremos en la aplicación o por email antes de que entre en vigor.',
        ],
      },
      {
        id: 'contact',
        title: 'Contacto',
        blocks: [
          'Para cualquier duda sobre esta política o tus datos, escribe a {operator}: {email}. Las condiciones de uso del servicio están en los {terms}.',
        ],
      },
    ],
  },

  terms: {
    title: 'Términos de uso',
    summary: [
      'Usa {app} para el trabajo legítimo de tu empresa y respeta a las personas cuyos datos guardas.',
      'Los datos que tu empresa carga son suyos; nosotros solo los usamos para prestarle el servicio.',
      'Tu empresa decide cómo contactar a sus clientes y es responsable de cumplir las leyes que lo regulan.',
      'El servicio se ofrece tal cual; hacemos lo posible para que funcione bien y esté disponible.',
    ],
    sections: [
      {
        id: 'acceptance',
        title: 'Aceptación',
        blocks: [
          'Estos términos regulan el uso de {app}, que ofrece {operator} (“nosotros”). Al entrar en {app} o usarlo, aceptas estos términos y la {privacy}. Si usas {app} en nombre de una empresa, la aceptas también en su nombre y confirmas que puedes hacerlo.',
        ],
      },
      {
        id: 'service',
        title: 'El servicio',
        blocks: [
          '{app} es una aplicación web para que equipos de ventas registren clientes potenciales, programen y hagan su seguimiento, preparen facturas y reciban clientes desde los formularios de sus sitios web.',
          'El acceso es por invitación: nosotros damos de alta a cada empresa y su administrador invita a su equipo. Podemos mejorar, cambiar o retirar funciones; si un cambio quita algo importante, lo avisaremos con antelación razonable.',
        ],
      },
      {
        id: 'accounts',
        title: 'Tu cuenta',
        blocks: [
          {
            list: [
              'Cada cuenta es de una sola persona. No compartas tu contraseña ni tu acceso.',
              'Da datos ciertos y usa un email que sea tuyo: hay que confirmarlo para entrar.',
              'Eres responsable de lo que se haga con tu cuenta. Si crees que alguien entró sin permiso, cambia la contraseña y avísanos.',
            ],
          },
        ],
      },
      {
        id: 'companies',
        title: 'Empresas y administradores',
        blocks: [
          'El administrador de cada empresa decide quién entra, con qué rol, y puede quitar el acceso, reasignar el trabajo, archivar y borrar datos. La empresa responde de lo que hacen sus usuarios en {app}.',
          'La empresa es la responsable de los datos de sus clientes y prospectos. En particular, se compromete a:',
          {
            list: [
              'Tener una base legal para guardar esos datos y para contactar a esas personas.',
              'Cumplir las leyes que regulan las llamadas, los mensajes y los emails comerciales (como la TCPA, la CAN-SPAM y las listas de “no llamar”), y respetar a quien pide no ser contactado.',
              'Informar en sus propios sitios web, con su propia política de privacidad, de que los datos de sus formularios llegan a su CRM.',
              'Atender las solicitudes de acceso o borrado de sus clientes y prospectos; nosotros la ayudaremos cuando haga falta.',
            ],
          },
        ],
      },
      {
        id: 'acceptable-use',
        title: 'Uso aceptable',
        blocks: [
          'No está permitido usar {app} para:',
          {
            list: [
              'Nada ilegal, fraudulento o engañoso, ni para acosar a nadie.',
              'Enviar spam o contactar a personas que no dieron su permiso cuando la ley lo exige.',
              'Guardar datos especialmente sensibles: números de seguro social, datos de salud, números completos de tarjetas o cuentas bancarias, ni datos de menores.',
              'Intentar entrar donde no tienes permiso, saltarse las reglas de acceso, probar la seguridad sin autorización o entorpecer el servicio.',
              'Copiar el servicio de forma masiva o automatizada, salvo por las vías que ofrece (como la entrada desde sitios web).',
            ],
          },
          'Si alguien incumple estas reglas, podemos suspender su acceso o el de su empresa. Cuando sea posible, avisaremos antes y daremos la oportunidad de corregirlo.',
        ],
      },
      {
        id: 'your-data',
        title: 'Tus datos',
        blocks: [
          'Los datos que tu empresa carga en {app} son suyos. Nos da permiso para guardarlos, procesarlos y mostrarlos solo en la medida necesaria para prestar el servicio, como explica la {privacy}. Tu empresa puede pedirnos una copia de sus datos en cualquier momento.',
        ],
      },
      {
        id: 'invoices',
        title: 'Facturas',
        blocks: [
          '{app} ayuda a preparar facturas con los datos y el porcentaje de impuesto que configura la empresa. La empresa es la responsable de que sus facturas, precios e impuestos sean correctos y cumplan la ley. {app} no cobra a los clientes ni procesa pagos: solo anota los que la empresa registra.',
        ],
      },
      {
        id: 'fees',
        title: 'Precio',
        blocks: [
          'Si el uso de {app} tiene un costo, se acordará por escrito con cada empresa antes de empezar a cobrarlo.',
        ],
      },
      {
        id: 'ip',
        title: 'Propiedad del servicio',
        blocks: [
          'La aplicación, su diseño, su marca y su código son nuestros o de sus licenciantes. Estos términos te dan derecho a usar {app}, no a quedarte con él. Si nos envías sugerencias, podemos usarlas libremente para mejorar el servicio.',
        ],
      },
      {
        id: 'termination',
        title: 'Suspensión y cierre',
        blocks: [
          'Tu empresa puede dejar de usar {app} cuando quiera y pedirnos el cierre de su cuenta y una copia de sus datos. Nosotros podemos suspender o cerrar una cuenta que incumpla estos términos o, con aviso razonable, dejar de ofrecer el servicio. Tras el cierre, los datos se borran como explica la {privacy}.',
        ],
      },
      {
        id: 'warranty',
        title: 'Sin garantías',
        blocks: [
          'Trabajamos para que {app} funcione bien y esté disponible, pero se ofrece “tal cual” y “según disponibilidad”. En la medida en que la ley lo permita, no garantizamos que funcione sin interrupciones ni errores, ni que sirva para un fin concreto. Te recomendamos no depender de {app} como única copia de información crítica.',
        ],
      },
      {
        id: 'liability',
        title: 'Límite de responsabilidad',
        blocks: [
          'En la medida en que la ley lo permita, no respondemos de daños indirectos, ni de la pérdida de ventas, beneficios o datos derivada del uso de {app}. Nuestra responsabilidad total queda limitada a lo que tu empresa nos haya pagado por el servicio en los 12 meses anteriores o, si no pagó nada, a 100 dólares.',
          'La empresa se compromete a defendernos de las reclamaciones de terceros causadas por los datos que carga o por cómo contacta a sus clientes, en contra de estos términos o de la ley.',
        ],
      },
      {
        id: 'law',
        title: 'Ley aplicable',
        blocks: [
          'Estos términos se rigen por las leyes del estado de {state} y las leyes federales de Estados Unidos. Antes de cualquier reclamación, escríbenos para intentar resolverlo de buena fe. Si no es posible, la resolverán los tribunales competentes de {state}.',
        ],
      },
      {
        id: 'changes',
        title: 'Cambios en estos términos',
        blocks: [
          'Si cambiamos estos términos, actualizaremos la fecha de arriba y avisaremos de los cambios importantes en la aplicación o por email antes de que entren en vigor. Seguir usando {app} después significa aceptarlos.',
        ],
      },
      {
        id: 'contact',
        title: 'Contacto',
        blocks: ['Para cualquier duda sobre estos términos, escribe a {operator}: {email}.'],
      },
    ],
  },
};
