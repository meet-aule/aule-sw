export const messages = {
  es: {
    invalid: ["Enlace no válido", "Abre el enlace de un correo reciente de Aule."],
    confirm: ["Avisos por correo", "Dejarás de recibir resúmenes de sesión y avisos de atención por correo. Seguirán disponibles en Aule. Tu cuenta, los códigos de acceso y las notificaciones del teléfono seguirán activos."],
    method: ["Método no permitido", ""],
    tooLarge: ["Solicitud demasiado grande", ""],
    unavailable: ["Inténtalo más tarde", ""],
    rejected: ["No se pudo guardar la baja", "Inténtalo de nuevo o abre el enlace de un correo más reciente."],
    done: ["Avisos por correo desactivados", "Tu cuenta sigue activa. Puedes seguir leyendo los avisos en Aule."],
    retry: ["Inténtalo más tarde", "No se pudo guardar tu preferencia."],
  },
  en: {
    invalid: ["Invalid link", "Open the link in a recent Aule email."],
    confirm: ["Email notices", "Stop receiving session summaries and attention notices by email. They will remain in Aule. Your account, sign-in codes and phone notifications will stay active."],
    method: ["Method not allowed", ""],
    tooLarge: ["Request too large", ""],
    unavailable: ["Try again later", ""],
    rejected: ["Could not unsubscribe", "Try again, or open the link in a more recent email."],
    done: ["Email notices turned off", "Your account stays active. You can still read notices in Aule."],
    retry: ["Try again later", "Your preference could not be saved."],
  },
} satisfies Record<"es" | "en", Record<string, [string, string]>>;

export type NoticePage = keyof typeof messages.es;
