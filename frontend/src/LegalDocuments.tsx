import { ChevronDown, FileText, ShieldCheck } from 'lucide-react';

export const LEGAL_DOCUMENTS_VERSION = 'draft-v1';

const termsSections = [
  {
    title: '1. Qué ofrece Llévalo',
    paragraphs: [
      'Llévalo ofrece herramientas digitales para solicitar y coordinar envíos, mandados y viajes en las zonas donde el servicio esté disponible. La disponibilidad puede variar según la zona, el horario y las personas conectadas.',
      'Antes de confirmar una solicitud, revisa los datos, el precio y el método de pago que muestra la aplicación. Si algo no coincide, no confirmes y contacta a soporte.'
    ]
  },
  {
    title: '2. Cuenta y seguridad',
    paragraphs: [
      'Debes proporcionar datos correctos y mantener protegidas tus credenciales. Avísanos si sospechas que otra persona accedió a tu cuenta. Cada persona es responsable de la actividad realizada desde su cuenta, salvo que la ley disponga otra cosa.'
    ]
  },
  {
    title: '3. Clientes y solicitudes',
    paragraphs: [
      'Al solicitar un servicio, indica direcciones, instrucciones y datos de contacto correctos. No solicites traslados o entregas de artículos cuya posesión o transporte esté prohibido por la ley. Mantén una comunicación respetuosa y confirma los detalles con la otra parte cuando sea necesario.'
    ]
  },
  {
    title: '4. Repartidores',
    paragraphs: [
      'La postulación de repartidor requiere revisión y aprobación antes de que la cuenta pueda ofrecer servicios. Quien se postula debe entregar información veraz sobre su identidad y vehículo, y mantener vigentes los permisos que le sean exigibles. La postulación no garantiza aprobación ni asignación de trabajos.'
    ]
  },
  {
    title: '5. Ubicación y seguimiento',
    paragraphs: [
      'Durante la coordinación o ejecución de un servicio, Llévalo puede usar la ubicación del dispositivo para calcular rutas y compartir la posición necesaria con las personas involucradas. Puedes revisar más detalles en la Política de Privacidad.'
    ]
  },
  {
    title: '6. Pagos, cancelaciones y soporte',
    paragraphs: [
      'Los métodos de pago disponibles y cualquier importe aplicable se muestran en la aplicación antes de confirmar. Las solicitudes de revisión de cobros, incidencias o cancelaciones deben dirigirse a soporte con los datos del servicio. Los resultados se revisarán según la información disponible y las normas aplicables.'
    ]
  },
  {
    title: '7. Calificaciones y conducta',
    paragraphs: [
      'Las calificaciones y reseñas deben describir una experiencia real. No publiques amenazas, datos privados, contenido ilegal ni mensajes discriminatorios. Llévalo puede revisar reportes y limitar funciones cuando sea necesario para proteger a las personas o cumplir la ley.'
    ]
  },
  {
    title: '8. Disponibilidad, cambios y derechos',
    paragraphs: [
      'La aplicación puede actualizarse, interrumpirse o dejar de ofrecer una función. Llévalo puede modificar estos términos y mostrará la versión vigente para su aceptación cuando corresponda. Ninguna disposición de este borrador pretende excluir derechos o responsabilidades que no puedan excluirse conforme a la ley.'
    ]
  },
  {
    title: '9. Responsable y contacto',
    paragraphs: [
      'Responsable legal de Llévalo: [PENDIENTE DE CONFIRMAR]. País y jurisdicción aplicables: [PENDIENTE DE CONFIRMAR]. Contacto de soporte y asuntos legales: [PENDIENTE DE CONFIRMAR].'
    ]
  }
];

const privacySections = [
  {
    title: '1. Responsable y estado del documento',
    paragraphs: [
      'Este borrador describe cómo Llévalo puede tratar datos para operar la aplicación. La identidad legal del responsable, el contacto de privacidad y la jurisdicción deben confirmarse antes de publicar una versión definitiva: [PENDIENTE DE CONFIRMAR].'
    ]
  },
  {
    title: '2. Datos que podemos tratar',
    paragraphs: [
      'Según las funciones que uses, podemos tratar nombre, correo, teléfono, cédula, datos del vehículo y placa; direcciones, coordenadas y ubicación; detalles de pedidos, viajes, pagos y comprobantes; mensajes de soporte, calificaciones, fotos que decidas subir, información técnica del dispositivo y el token necesario para entregar notificaciones push.'
    ]
  },
  {
    title: '3. Para qué se usan',
    paragraphs: [
      'Usamos estos datos para crear y proteger cuentas, gestionar postulaciones, coordinar servicios y pagos, mostrar rutas y estados, atender solicitudes de soporte, prevenir fraude o abuso, cumplir obligaciones legales y entender el funcionamiento técnico de la aplicación.',
      'Las notificaciones operativas se usan para informar sobre la cuenta o un servicio. Las promociones push son opcionales, requieren una autorización separada y se pueden desactivar desde el perfil; aceptarlas no es requisito para usar Llévalo.'
    ]
  },
  {
    title: '4. Ubicación y proveedores',
    paragraphs: [
      'La ubicación se utiliza cuando una función de mapa o un servicio activo la necesita. Puede compartirse con el cliente o repartidor involucrado para coordinar el servicio. Funciones de mapas, alojamiento, correo, analítica y notificaciones pueden depender de proveedores tecnológicos que procesan datos para prestar esas funciones y bajo sus propias condiciones.'
    ]
  },
  {
    title: '5. Cuándo se comparten datos',
    paragraphs: [
      'Compartimos únicamente la información necesaria con la otra persona involucrada en un servicio, proveedores que apoyan la operación de la aplicación y autoridades cuando exista una obligación legal válida. No uses la aplicación para publicar datos personales de otras personas sin autorización.'
    ]
  },
  {
    title: '6. Conservación y seguridad',
    paragraphs: [
      'Conservamos los datos durante el tiempo necesario para prestar el servicio, mantener la seguridad, resolver incidencias y cumplir obligaciones aplicables. Los plazos concretos de conservación y eliminación están [PENDIENTES DE CONFIRMAR] con el responsable legal.',
      'Aplicamos medidas de seguridad razonables, pero ningún sistema conectado a Internet puede garantizar riesgo cero. Si detectas acceso no autorizado, contacta a soporte.'
    ]
  },
  {
    title: '7. Tus opciones y solicitudes',
    paragraphs: [
      'Puedes corregir la información de perfil disponible en la aplicación, retirar el consentimiento de promociones push y solicitar información, actualización o eliminación de datos cuando corresponda. La atención de estas solicitudes y las excepciones legales deben confirmarse con el responsable de privacidad: [PENDIENTE DE CONFIRMAR].'
    ]
  },
  {
    title: '8. Cambios y contacto',
    paragraphs: [
      'Publicaremos las actualizaciones de esta política en la aplicación. Responsable: [PENDIENTE DE CONFIRMAR]. Correo de privacidad: [PENDIENTE DE CONFIRMAR]. País y jurisdicción: [PENDIENTE DE CONFIRMAR].'
    ]
  }
];

const documents = [
  { title: 'Términos y Condiciones', icon: FileText, sections: termsSections },
  { title: 'Política de Privacidad', icon: ShieldCheck, sections: privacySections }
];

export function LegalDocuments({ darkMode }: { darkMode: boolean }) {
  const panelClasses = darkMode
    ? 'border-slate-700 bg-slate-950/70 text-slate-200'
    : 'border-slate-200 bg-slate-50 text-slate-700';

  return (
    <section className="space-y-3" aria-label="Documentos legales de Llévalo">
      <div className={`rounded-2xl border p-4 ${darkMode ? 'border-amber-900/70 bg-amber-950/25 text-amber-100' : 'border-amber-200 bg-amber-50 text-amber-950'}`}>
        <p className="text-xs font-black">Borrador pendiente de revisión legal</p>
        <p className="mt-1 text-[11px] leading-relaxed">
          Faltan confirmar el responsable, el contacto de privacidad y la jurisdicción. Completa esos datos y valida este contenido antes de publicarlo como versión definitiva.
        </p>
      </div>
      {documents.map(({ title, icon: Icon, sections }) => (
        <details key={title} className={`group overflow-hidden rounded-2xl border ${panelClasses}`}>
          <summary className="flex cursor-pointer list-none items-center gap-3 p-4 text-sm font-bold">
            <Icon size={17} className="shrink-0 text-[#FF5722]" />
            <span className="flex-1">{title}</span>
            <ChevronDown size={16} className="transition-transform group-open:rotate-180" />
          </summary>
          <div className={`space-y-4 border-t p-4 ${darkMode ? 'border-slate-800' : 'border-slate-200'}`}>
            {sections.map(section => (
              <article key={section.title} className="space-y-1.5">
                <h4 className="text-xs font-black">{section.title}</h4>
                {section.paragraphs.map(paragraph => (
                  <p key={paragraph} className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">{paragraph}</p>
                ))}
              </article>
            ))}
          </div>
        </details>
      ))}
    </section>
  );
}
