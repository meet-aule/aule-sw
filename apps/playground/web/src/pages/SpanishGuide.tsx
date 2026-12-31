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
          <li>Abre <a href="./?lang=es">playground.meetaule.com/session</a> en un celular, una tablet o una computadora.</li>
          <li>Entra con tu cuenta de Google o con el código que te enviamos por correo. No necesitas contraseña.</li>
          <li>Da tu autorización, escribe cómo le gusta que lo llamen y elige su grado.</li>
          <li>Cuéntanos cómo es tu hijo, u omite esas preguntas, y pásale el dispositivo.</li>
        </ol>
      </section>

      <section id="prueba" aria-labelledby="prueba-title">
        {comment("free-access")}
        <h2 id="prueba-title"><span className={styles.guideNumber}>2</span>Acceso gratuito</h2>
        <p>
          <strong>La tutoría es gratis por ahora.</strong> No necesitas tarjeta. Las sesiones no se descuentan
          de ningún plan.
        </p>
        {comment("/access")}
        {comment("paid-access")}
        <h2 id="prueba-title"><span className={styles.guideNumber}>2</span>La prueba gratis</h2>
        <p>
          En la beta abierta puedes empezar sin invitación, <strong>gratis y sin tarjeta</strong>. Qué incluye la
          prueba hoy está en <a href="https://meetaule.com/pricing">meetaule.com/pricing</a>; cuándo empieza y si
          después pide una tarjeta, en los <a href="https://meetaule.com/legal/terms">Términos</a>.
        </p>
        <p>
          Si hay lista de espera, podrás empezar cuando el equipo de Aule le dé acceso a tu familia.
        </p>
        {comment("/access")}
      </section>

      <section id="sesion" aria-labelledby="sesion-title">
        <h2 id="sesion-title"><span className={styles.guideNumber}>3</span>Cómo es una sesión</h2>
        <ul>
          <li>Elige a tu hijo y qué quiere hacer hoy: terminar una tarea, repasar para una evaluación o aprender algo nuevo.</li>
          <li>Permite el micrófono cuando el navegador lo pida. La cámara es opcional: sirve para mostrarle el cuaderno a Aule.</li>
          <li>Tu hijo conversa con Aule por voz. Si aparece «Mantén pulsado para hablar», mantiene la barra pulsada mientras habla. También puede escribir.</li>
          <li>Aule le muestra ejercicios y le da pistas, sin darle la respuesta.</li>
          <li>Para terminar, se despide o toca «Herramientas», «Salir» y «Terminar».</li>
          <li>Después, toca «Ver resúmenes» para leer qué hizo y qué trabajar.</li>
        </ul>
        <p>Ayuda tener un lugar tranquilo, y su cuaderno y un lápiz a la mano. Los audífonos son opcionales.</p>
      </section>

      <section id="plan" aria-labelledby="plan-title">
        <h2 id="plan-title"><span className={styles.guideNumber}>4</span>El plan Aule</h2>
        {comment("web-payments")}
        {comment("free-access")}
        <p>Cuando termine el acceso gratuito, podrás elegir este plan para seguir con la tutoría.</p>
        {comment("/access")}
        <p>
          El precio y lo que incluye el plan están en <a href="https://meetaule.com/pricing">meetaule.com/pricing</a>.
        </p>
        {comment("/web-payments")}
        <p>
          Una sesión que termina antes de los dos minutos no cuenta. Las sesiones son de la familia: si tienes más de
          un hijo, las comparten. Puede haber un máximo de sesiones al día por familia.
        </p>
      </section>

      <section id="seguir" aria-labelledby="seguir-title">
        <h2 id="seguir-title"><span className={styles.guideNumber}>5</span>Dónde consultar tus pagos</h2>
        <p>
          {comment("web-payments")}
          En «Cuenta», abre «Pagos» para ver tus opciones.
          {" "}{comment("free-access")}
          Mientras el acceso sea gratuito, no se inicia ningún cobro. La renovación mensual requiere tu autorización.
          {" "}{comment("/access")}
          {comment("paid-access")}
          Si aparece «Continuar a Mercado Pago», puedes revisar la renovación mensual antes de autorizarla. Con «Pagar
          un mes» pagas uno solo, con Yape, tarjeta o efectivo, y te avisamos por correo antes de que termine.
          {" "}{comment("/access")}
          {comment("/web-payments")}
          Si necesitas ayuda con tu plan, <a href="mailto:support@meetaule.com">escríbenos</a>.
        </p>
      </section>

      <section id="privacidad" aria-labelledby="privacidad-title">
        <h2 id="privacidad-title"><span className={styles.guideNumber}>6</span>Tu privacidad</h2>
        <p>
          Aule usa la voz de tu hijo, y la imagen de su cuaderno si enciende la cámara, para conversar con él y revisar
          sus ejercicios, y no guarda el audio ni el video de la sesión. Qué guardamos y cómo borrarlo está en la{" "}
          <a href="https://meetaule.com/legal/privacy">Política de privacidad</a>.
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
