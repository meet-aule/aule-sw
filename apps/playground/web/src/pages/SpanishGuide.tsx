import styles from "../Playground.module.css";
import { comment } from "./Document.tsx";

export function SpanishGuide() {
  return (
    <>
      <h1>Guía para familias</h1>
      <p className={styles.guideLead}>
        Aule es un tutor con inteligencia artificial que conversa por voz con tu hijo, le ayuda con sus tareas y
        practica matemática con él sin darle la respuesta.
      </p>

      <section id="entrar" aria-labelledby="entrar-title">
        <h2 id="entrar-title"><span className={styles.guideNumber}>1</span>Cómo entrar</h2>
        <ol>
          <li>Abre <a href="./?lang=es">playground.meetaule.com/session</a> en el navegador de un celular, una tablet o una computadora.</li>
          <li>Entra con tu cuenta de Google o con tu correo (te enviamos un código de seis dígitos). No necesitas contraseña. Si la cuenta es nueva, después de comprobar el código te pedimos tu nombre en esa misma pantalla.</li>
          <li>Da tu autorización, escribe cómo le gusta que lo llamen y elige su grado.</li>
          <li>Toca «Empezar su primera sesión». Puedes responder tres preguntas sobre sus clases u omitirlas. Cuando Aule te lo indique, pásale el dispositivo a tu hijo para que confirme su nombre.</li>
        </ol>
        <p>
          Cuando vuelvas en el mismo navegador, la página te recibe con «¡Qué bueno que estés de vuelta!»: entra de la
          misma forma, también desde otro navegador.
        </p>
      </section>

      <section id="prueba" aria-labelledby="prueba-title">
        {comment("free-access")}
        <h2 id="prueba-title"><span className={styles.guideNumber}>2</span>Acceso gratuito</h2>
        <p>
          <strong>La tutoría es gratis por ahora.</strong> No necesitas tarjeta. Las sesiones no se descuentan
          de ningún plan. Puede haber un máximo de sesiones al día por familia.
        </p>
        {comment("/access")}
        {comment("paid-access")}
        <h2 id="prueba-title"><span className={styles.guideNumber}>2</span>La prueba gratis</h2>
        <p>
          En la beta abierta puedes empezar sin invitación. La prueba incluye <strong>4 sesiones gratis</strong>,
          sin tarjeta, que vencen a los 30 días. El plazo empieza con la primera sesión de al menos dos minutos.
          Si tu familia ya tuvo sesiones de dos minutos o más durante el acceso gratuito o con un plan,
          también cuentan para el límite de cuatro.
        </p>
        <p>
          Si hay lista de espera, el plazo empieza cuando el equipo de Aule le da acceso a tu familia.
          En ese caso, los días y las sesiones con un plan no se descuentan de la prueba.
        </p>
        {comment("/access")}
      </section>

      <section id="sesion" aria-labelledby="sesion-title">
        <h2 id="sesion-title"><span className={styles.guideNumber}>3</span>Cómo es una sesión</h2>
        <ul>
          <li>Con tu cuenta abierta, elige a tu hijo y qué quiere hacer hoy: terminar una tarea, repasar para una evaluación o aprender algo nuevo.</li>
          <li>Antes de empezar, el navegador pide permiso para usar el micrófono. Si la barra se mueve cuando tu hijo habla, Aule lo escucha.</li>
          <li>La cámara es opcional y el navegador la pide solo cuando se enciende: sirve para que tu hijo le muestre su cuaderno a Aule.</li>
          <li>Tu hijo conversa con Aule por voz. Si en la pantalla aparece la barra «Mantén pulsado para hablar», la mantiene pulsada mientras habla. También puede escribirle.</li>
          <li>Aule le muestra ejercicios en la pantalla y le da pistas, sin darle la respuesta.</li>
          <li>La sesión termina cuando tu hijo se despide, cuando toca «Herramientas», luego «Salir» y confirma con «Terminar», o cuando se acaba el tiempo.</li>
          <li>Después, toca «Ver resúmenes» junto a tu hijo: puedes leer las últimas sesiones y qué trabajar después, sin abrir su configuración.</li>
        </ul>
        <h3>Lo que tu hijo necesita</h3>
        <ul>
          <li>Un lugar tranquilo, con poco ruido.</li>
          <li>Un celular, una tablet o una computadora con micrófono.</li>
          <li>Audífonos, si quieres: son opcionales.</li>
          <li>Su cuaderno y un lápiz, si quiere resolver en papel.</li>
        </ul>
      </section>

      <section id="plan" aria-labelledby="plan-title">
        <h2 id="plan-title"><span className={styles.guideNumber}>4</span>El plan Aule</h2>
        {comment("web-payments")}
        {comment("free-access")}
        <p>Cuando termine el acceso gratuito, podrás elegir este plan para seguir con la tutoría.</p>
        {comment("/access")}
        <div className={styles.guidePlan}>
          <p className={styles.guidePrice}>S/59 <span>al mes</span></p>
          <p>3 sesiones cada 7 días para tu familia: cada una vuelve a los 7 días de usarla.</p>
        </div>
        {comment("/web-payments")}
        <p>
          Una sesión cuenta cuando el tutor la empieza. Si termina antes de los dos minutos, no cuenta: un toque sin
          querer no te cuesta una sesión. Las sesiones son de la familia: si tienes más de un hijo, las comparten.
        </p>
      </section>

      <section id="seguir" aria-labelledby="seguir-title">
        <h2 id="seguir-title"><span className={styles.guideNumber}>5</span>Dónde consultar tus pagos</h2>
        <p>
          {comment("web-payments")}
          En la barra lateral o en el menú superior del celular, abre «Pagos» para ver tus opciones.
          {" "}{comment("free-access")}
          Mientras el acceso sea gratuito, no se inicia ningún cobro. La renovación mensual requiere tu autorización.
          {" "}{comment("/access")}
          {comment("paid-access")}
          Si aparece «Continuar a Mercado Pago», puedes revisar las condiciones de renovación mensual y decidir si
          quieres continuar. Si prefieres no autorizar la renovación, «Pagar un mes» te deja pagar un solo mes con
          Yape, tarjeta o efectivo, sin cuenta de Mercado Pago; te avisamos por correo antes de que termine y puedes
          pagar otro.
          {" "}{comment("/access")}
          {comment("/web-payments")}
          Si necesitas ayuda con tu plan, <a href="mailto:support@meetaule.com">escríbenos</a>.
        </p>
      </section>

      <section id="privacidad" aria-labelledby="privacidad-title">
        <h2 id="privacidad-title"><span className={styles.guideNumber}>6</span>Tu privacidad</h2>
        <p>
          Aule usa la voz de tu hijo, y la imagen de su cuaderno si enciende la cámara, para conversar con él y revisar
          sus ejercicios, y no guarda el audio ni el video de la sesión. Guardamos tu nombre y tu correo y, de cada
          alumno, lo que tú decidas al configurarlo, y puedes borrar tu cuenta con todo lo guardado cuando quieras: lo
          explicamos en la <a href="https://meetaule.com/legal/privacy">Política de privacidad</a>.
        </p>
      </section>

      <div className={styles.guideFoot}>
        <a href="resources?lang=es">Actividades abiertas de fracciones para quinto de primaria</a>
        <a className="primary" href="./?lang=es">Entrar a Aule</a>
        <p>¿Dudas? Escríbenos a <a href="mailto:support@meetaule.com">support@meetaule.com</a>.</p>
        <p className={styles.guideNote}>
          Esta página no usa cookies de publicidad. Si llegaste por un enlace de invitación, una cookie propia lo
          recuerda hasta que entres a tu cuenta.
        </p>
      </div>
    </>
  );
}
